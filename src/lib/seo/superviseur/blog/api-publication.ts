import { z } from "zod";
import { prisma } from "@/lib/db";
import { aiComplete } from "@/lib/seo/ai/client";
import type { AiCompleteOptions, AiCompleteResult } from "@/lib/seo/ai/types";
import { AiError } from "@/lib/seo/ai/errors";
import { isAutopilotCycleEnabled } from "../../autopilote/config";
import { loadEffectivePolicy } from "../../autopilote/politique";
import { getValidatedBusinessFacts } from "../../operations/connaissances";
import { isSupervisorEnabled } from "../config";
import { upsertRecommendation } from "../store";
import { findBlogProfile } from "./site-profiles";
import { isBlogDueForSite, listKeywordTopics } from "./planner";
import type { PlannedBlogTopic, SiteBlogProfile } from "./types";

/**
 * Publication automatique d'un article par l'API du site (sites dont les articles vivent dans une base, ex. Alliance Consultants).
 * Un passage : site « dû » (48 h) → sujet → rédaction par l'IA → contrôle → envoi → recommandation « faite » pour la cadence.
 * Rien n'est écrit ni envoyé sans jeton dans l'environnement ; l'envoi est précédé d'une vérification peu coûteuse de l'accès.
 */

export const ARTICLE_USAGE = "article" as const;
const MIN_WORDS = 550;

export const generatedArticleSchema = z.object({
  title: z.string().trim().min(10).max(120),
  excerpt: z.string().trim().min(60).max(200),
  seoTitle: z.string().trim().min(10).max(60),
  seoDescription: z.string().trim().min(50).max(160),
  bodyHtml: z.string().min(200).max(60_000),
  faq: z
    .array(z.object({ question: z.string().trim().min(10).max(200), answer: z.string().trim().min(10).max(1500) }))
    .min(2)
    .max(6),
  tags: z.array(z.string().trim().min(2).max(60)).min(2).max(5),
});
export type GeneratedArticle = z.infer<typeof generatedArticleSchema>;

export interface ApiPublishTarget {
  /** URL complète du point d'entrée (https, domaine du profil approuvé). */
  url: string;
  token: string;
}

/** Cible d'envoi du site, ou null : pas de mode API, pas de jeton ou jeton trop court. Le domaine vient du site, jamais du jeton ni de la base du contenu. */
export function resolveApiTarget(
  profile: Pick<SiteBlogProfile, "apiPublish">,
  domain: string,
  env: NodeJS.ProcessEnv = process.env,
): ApiPublishTarget | null {
  if (!profile.apiPublish) return null;
  const token = (env[profile.apiPublish.tokenEnv] ?? "").trim();
  if (token.length < 32) return null;
  const host = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return null;
  return { url: `https://${host}${profile.apiPublish.path}`, token };
}

const plain = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Problèmes qui empêchent la publication (liste vide : l'article peut partir). */
export function articleProblems(article: GeneratedArticle, domain: string, forbidden: string[]): string[] {
  const problems: string[] = [];
  const text = plain(article.bodyHtml);
  const words = text.split(" ").filter(Boolean).length;
  if (words < MIN_WORDS) problems.push(`Texte trop court (${words} mots, ${MIN_WORDS} au minimum).`);
  if ((article.bodyHtml.match(/<h2[\s>]/gi) ?? []).length < 3) problems.push("Moins de trois intertitres H2.");
  if (/<\s*(script|iframe|object|embed|form|style)\b|\son[a-z]+\s*=|javascript:/i.test(article.bodyHtml)) problems.push("Balise ou attribut interdit dans le HTML.");
  const own = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/:].*$/, "");
  for (const m of article.bodyHtml.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const href = m[1];
    if (/^(\/|#|mailto:)/.test(href)) continue;
    try {
      if (new URL(href).hostname.replace(/^www\./, "") !== own) problems.push(`Lien externe refusé : ${href}`);
    } catch {
      problems.push(`Lien invalide : ${href}`);
    }
  }
  if (/\[[^\]]{0,40}\]|lorem ipsum|TODO|à compléter|XXX/i.test(text)) problems.push("Texte de remplissage ou crochet laissé dans l'article.");
  const hay = `${article.title} ${article.excerpt} ${text} ${article.faq.map((f) => `${f.question} ${f.answer}`).join(" ")}`.toLocaleLowerCase();
  for (const f of forbidden) if (f.trim().length > 3 && hay.includes(f.trim().toLocaleLowerCase())) problems.push(`Affirmation métier interdite : « ${f.trim().slice(0, 80)} ».`);
  return problems;
}

export function buildArticleRequest(profile: SiteBlogProfile, topic: PlannedBlogTopic, factsBlock: string, domain: string) {
  const system = [
    {
      stable: true,
      text: [
        `Tu es le rédacteur du blog de ${profile.name} (${domain}). Public : ${profile.targetAudience}.`,
        `Thème du site : ${profile.theme}.`,
        "Écris en français clair, concret, sans jargon, pour un blog professionnel. Aucun contenu médical, juridique ou financier présenté comme un conseil personnalisé.",
        "RÈGLES STRICTES : n'utilise que les faits validés fournis ; n'invente aucun chiffre, pourcentage, délai, prix, client, témoignage, étude de cas, récompense ni partenaire ; ne nomme aucun concurrent ; ne promets aucun résultat garanti ; n'affirme jamais ce qui figure dans les faits « FORBIDDEN ».",
        `Format du corps (bodyHtml) : HTML simple uniquement (h2, h3, p, ul, ol, li, strong, em, blockquote, a). Pas de h1, pas de style, pas de script. Au moins 4 intertitres h2, au moins ${MIN_WORDS + 150} mots. Liens : seulement des chemins du site (commençant par /), par exemple /contact. Termine par une courte conclusion et une invitation à contacter ${profile.name} (lien /contact).`,
        "La FAQ est fournie à part (champ faq) : ne la répète pas dans le corps. Réponses de FAQ en texte brut.",
      ].join("\n"),
    },
    { stable: true, text: `FAITS MÉTIER VALIDÉS (JSON ; les éléments de kind FORBIDDEN sont des affirmations interdites) :\n${factsBlock}` },
  ];
  const user = [
    `Rédige l'article suivant.`,
    `Titre de travail : ${topic.title}`,
    `Mot-clé cible : ${topic.targetKeyword}`,
    `Slug : ${topic.slug}`,
    `Méta-description indicative : ${topic.metaDescription}`,
    ``,
    `Plan à suivre :`,
    topic.bodyOutline,
    ``,
    `Questions de FAQ suggérées (reformule et complète, 3 à 5 questions) :`,
    ...topic.suggestedFaq.map((f, i) => `${i + 1}. ${f.question}`),
    ``,
    `Contraintes SEO : title 10–120 caractères contenant le mot-clé ; seoTitle ≤ 60 caractères ; seoDescription 50–160 caractères ; excerpt 60–200 caractères ; 2 à 5 tags.`,
  ].join("\n");
  return { system, user };
}

export interface ApiPublishDeps {
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  complete?: <T>(options: AiCompleteOptions<T>) => Promise<AiCompleteResult<T>>;
  listSites?: () => Promise<{ id: string; name: string; domain: string }[]>;
  isDue?: typeof isBlogDueForSite;
  topics?: typeof listKeywordTopics;
  facts?: (siteId: string, now: Date) => Promise<{ kind: string; statement: string }[]>;
  allowed?: (siteId: string) => Promise<boolean>;
  record?: (site: { id: string; name: string }, topic: PlannedBlogTopic, url: string, article: GeneratedArticle, now: Date) => Promise<void>;
  log?: (message: string) => void;
}

export type ApiPublishOutcome =
  | { site: string; status: "published"; url: string; slug: string; costUsd: number }
  | { site: string; status: "skipped" | "failed"; reason: string };

async function defaultListSites() {
  return prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true, domain: true } });
}

async function defaultAllowed(siteId: string): Promise<boolean> {
  if (!isSupervisorEnabled() || !isAutopilotCycleEnabled()) return false;
  try {
    const policy = await loadEffectivePolicy(siteId);
    return !policy.paused;
  } catch {
    return false;
  }
}

async function defaultRecord(site: { id: string; name: string }, topic: PlannedBlogTopic, url: string, article: GeneratedArticle, now: Date) {
  const { recommendation } = await upsertRecommendation(
    {
      siteId: site.id,
      source: "SUPERVISOR",
      key: `blog:api:${topic.slug}`,
      sourceRef: `blog-api-${topic.slug}`,
      title: `Blog : ${topic.title}`,
      detail: `Article publié automatiquement par l'API du site : ${url}\nTitre publié : ${article.title}\nMot-clé cible : ${topic.targetKeyword}`,
      rationale: topic.rationale,
      pageUrl: url,
      priority: "MEDIUM",
      effort: "MEDIUM",
      kind: "EXTERNAL_AUTO",
    },
    now,
  );
  // Fait : l'article est déjà en ligne, la recommandation n'a plus rien à exécuter et sert de repère à la cadence de 48 h.
  await prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { status: "DONE", decidedAt: now } });
}

async function call(f: typeof fetch, url: string, token: string, init: { method: "GET" | "POST"; body?: unknown }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    return await f(url, {
      method: init.method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
      redirect: "error",
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Un site : retourne le résultat, jamais d'exception (le passage continue avec les autres sites). */
export async function publishApiBlogForSite(
  site: { id: string; name: string; domain: string },
  deps: ApiPublishDeps = {},
): Promise<ApiPublishOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  const profile = findBlogProfile(site.domain, site.name);
  const skip = (reason: string): ApiPublishOutcome => ({ site: site.name, status: "skipped", reason });
  const fail = (reason: string): ApiPublishOutcome => ({ site: site.name, status: "failed", reason });
  if (!profile || profile.publishMode !== "ADMIN_DB" || !profile.apiPublish) return skip("Site hors du mode « publication par API ».");
  const target = resolveApiTarget(profile, site.domain, deps.env);
  if (!target) return skip(`Jeton ${profile.apiPublish.tokenEnv} absent ou trop court dans l'environnement du serveur.`);
  if (!(await (deps.allowed ?? defaultAllowed)(site.id))) return skip("Autopilote suspendu (coupe-circuit, pause du site ou superviseur arrêté).");
  if (!(await (deps.isDue ?? isBlogDueForSite)(site.id, now))) return skip("Dernier article de moins de 48 h.");

  const f = deps.fetch ?? fetch;
  // 1. Accès vérifié AVANT toute dépense d'IA.
  try {
    const probe = await call(f, target.url, target.token, { method: "GET" });
    if (!probe.ok) return fail(`Accès refusé ou indisponible (HTTP ${probe.status}) : vérifier le jeton des deux côtés.`);
  } catch (err) {
    return fail(`Site injoignable : ${(err as Error).message}`);
  }

  // 2. Faits métier validés : sans eux, rien n'est écrit.
  const facts = await (deps.facts ?? ((id: string, at: Date) => getValidatedBusinessFacts(id, at)))(site.id, now);
  const usable = facts.filter((x) => x.kind !== "FORBIDDEN");
  if (!usable.length) return skip("Aucun fait métier validé : rien n'est écrit.");
  const forbidden = facts.filter((x) => x.kind === "FORBIDDEN").map((x) => x.statement);
  const factsBlock = JSON.stringify(facts.map((x) => ({ kind: x.kind, statement: x.statement })));

  // 3. Sujet inédit.
  const [topic] = await (deps.topics ?? listKeywordTopics)(site.id, profile, 1);
  if (!topic) return skip("Aucun sujet inédit disponible.");

  // 4. Rédaction, une retentative si le contrôle échoue.
  const complete = deps.complete ?? aiComplete;
  const request = buildArticleRequest(profile, topic, factsBlock, site.domain);
  let costUsd = 0;
  let article: GeneratedArticle | null = null;
  let problems: string[] = [];
  for (let attempt = 0; attempt < 2 && !article; attempt += 1) {
    try {
      const result = await complete({
        usage: ARTICLE_USAGE,
        system: request.system,
        user: attempt === 0 ? request.user : `${request.user}\n\nLa version précédente a été refusée pour : ${problems.join(" ; ")}. Corrige ces points.`,
        effort: "medium",
        maxOutputTokens: 9000,
        schemaName: "blog_article",
        schema: generatedArticleSchema,
        siteId: site.id,
      });
      costUsd += result.usage.costUsd;
      problems = articleProblems(result.data, site.domain, forbidden);
      if (!problems.length) article = result.data;
    } catch (err) {
      if (err instanceof AiError) return fail(`IA : ${err.message}`);
      return fail(`Rédaction impossible : ${(err as Error).message}`);
    }
  }
  if (!article) return fail(`Article refusé par le contrôle : ${problems.join(" ; ")}`);

  // 5. Envoi (le serveur renvoie le même article si le slug existe déjà : une reprise ne crée pas de doublon).
  let url: string;
  try {
    const res = await call(f, target.url, target.token, {
      method: "POST",
      body: { ...article, slug: topic.slug, status: "PUBLISHED", coverUrl: null, coverAlt: null },
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; slug?: string; url?: string; error?: string };
    if (!res.ok || json.ok === false) return fail(`Le site a refusé l'article (HTTP ${res.status}${json.error ? `, ${json.error}` : ""}).`);
    url = json.url ?? `https://${site.domain.replace(/^https?:\/\//, "").replace(/[/:].*$/, "")}/blog/${json.slug ?? topic.slug}`;
  } catch (err) {
    return fail(`Envoi impossible : ${(err as Error).message}`);
  }

  // 6. Trace pour la cadence et la rotation des sujets.
  try {
    await (deps.record ?? defaultRecord)(site, topic, url, article, now);
  } catch (err) {
    deps.log?.(`⚠ article publié (${url}) mais non enregistré : ${(err as Error).message}`);
  }
  return { site: site.name, status: "published", url, slug: topic.slug, costUsd };
}

/** Passage complet : chaque site en mode API, l'un après l'autre. */
export async function publishDueApiBlogs(deps: ApiPublishDeps = {}): Promise<ApiPublishOutcome[]> {
  const sites = await (deps.listSites ?? defaultListSites)();
  const out: ApiPublishOutcome[] = [];
  for (const site of sites) {
    const profile = findBlogProfile(site.domain, site.name);
    if (!profile?.apiPublish) continue;
    out.push(await publishApiBlogForSite(site, deps));
  }
  return out;
}
