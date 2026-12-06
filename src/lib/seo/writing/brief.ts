/**
 * Brief de contenu à partir des 10 premiers résultats de Google.
 *
 * Déroulé : relevé des résultats (cache de 30 jours), lecture des pages (les pages du site lui-même ne sont pas lues), mise à l'écart
 * des pages qui ne traitent pas le mot-clé, calculs locaux (longueur, termes pondérés, lisibilité, intertitres fréquents, sources), puis
 * UN SEUL appel IA à sortie structurée pour regrouper les pages en sujets, proposer un plan, relever les questions des lecteurs et estimer
 * le ton. Les adresses et le nombre de pages de chaque sujet sont recalculés localement : on ne fait jamais confiance au modèle pour ces valeurs.
 *
 * Garde-fous :
 * - l'état de chaque adresse du top 10 (lue, hors sujet, en échec avec sa raison) est conservé dans le brief (`reading`) ;
 * - moins de 3 pages retenues : brief « fragile » (avertissement), poids des termes atténués, longueur ramenée à une fourchette prudente ;
 * - marques et noms de domaine des pages du top 10 exclus des termes et du plan ;
 * - le plan est ancré sur le mot-clé et la fiche du site : le texte des pages concurrentes est une DONNÉE (chaque page dans son propre
 *   bloc `wrapUntrusted`), jamais le sujet.
 */
import { HttpError } from "@/lib/http";
import { normalizeKeyword } from "@/lib/seo/keywords-research/types";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiCompleteResult, AiSystemBlock } from "@/lib/seo/ai/types";
import { AI_ERROR_STATUS, defaultAiPort, type AiPort } from "./ai-port";
import { BRIEF_MIN_RELIABLE_PAGES, classifyReadFailure, readingSummary } from "./brief-reading";
import { brandExclusions, offTopicReason, pageRelevance, type BrandExclusions } from "./brief-relevance";
import { averageReadability, alignWordCountToOutline, computeWordCountRange, extractTerms, matchTopicsToPages, mostFrequentHeadings, prudentWordCountRange } from "./brief-stats";
import { mergeBriefQuestions, readStoredPaaQuestions, type PaaQuestionStore } from "./brief-questions";
import { createPrismaPaaQuestionStore } from "./brief-questions-store";
import { wordTokens } from "./french-text";
import { readCompetitorPages, type PageReadFailure, type ReadPage } from "./page-reader";
import { profileBlock, rulesBlock, wrapUntrusted } from "./prompt-kit";
import { getSerpTop10, type SerpTopRow } from "./serp-top10";
import {
  BRIEF_AI_LIMITS,
  DEFAULT_TONE,
  MAX_BRIEF_SOURCES,
  TONE_LEVELS,
  briefAiOutputSchema,
  isToneLevel,
  type BriefAiOutput,
  type BriefPageState,
  type BriefReading,
  type BriefTerm,
  type ContentBrief,
  type SiteWritingProfile,
  type ToneLevel,
} from "./types";

export interface BriefDeps {
  ai?: AiPort;
  getSerp?: typeof getSerpTop10;
  readPages?: typeof readCompetitorPages;
  /** Questions déjà relevées dans Google pour ce mot-clé (table `SeoPaaQuestion`). Défaut : lecture Prisma. */
  paaStore?: PaaQuestionStore;
  now?: () => Date;
}

export interface BriefInput {
  site: { id: string; name: string; domain: string; country: string; language: string };
  documentId: string;
  keyword: string;
  locationCode: number;
  languageCode: string;
  profile: SiteWritingProfile | null;
  refresh?: boolean;
}

export interface BriefResult {
  brief: ContentBrief;
  /** Pages illisibles (compatibilité) : le détail complet, pages écartées comprises, est dans `brief.reading`. */
  unreadable: PageReadFailure[];
  reading: BriefReading;
  serp: { fromCache: boolean; collectedAt: string; costUsd: number; count: number };
  aiCostUsd: number;
  model: string;
}

/** Texte transmis au modèle pour une page (titre et intertitres compris), en caractères. */
export const BRIEF_PAGE_MAX_CHARS = 5_000;
/** Texte transmis au modèle pour l'ensemble des pages, en caractères. */
export const BRIEF_PAGES_TOTAL_MAX_CHARS = 40_000;
/** Jetons réservés à la réponse JSON du brief (sujets, plan, questions, ton). */
export const BRIEF_JSON_OUTPUT_TOKENS = 4_000;
/**
 * Marge ajoutée à la limite pour le raisonnement. Le brief est demandé raisonnement COUPÉ (`reasoning: "off"`) : avec le modèle
 * par défaut, la marge ne sert pas ; elle protège un modèle qui ne peut pas couper son raisonnement (il tourne alors à son effort
 * le plus bas) ou un fournisseur qui raisonnerait malgré la consigne, puisque le raisonnement compte dans la limite.
 */
export const BRIEF_REASONING_MARGIN_TOKENS = 2_000;
/** Limite totale de sortie (`max_tokens`) d'un appel du brief : c'est elle que comptent le contrôle du plafond et le devis. */
export const BRIEF_MAX_OUTPUT_TOKENS = BRIEF_JSON_OUTPUT_TOKENS + BRIEF_REASONING_MARGIN_TOKENS;
/** Délai de lecture d'une page concurrente, redirections comprises (sites lents : 15 s au lieu de 10). */
export const BRIEF_PAGE_TIMEOUT_MS = 15_000;
/** Pages lues en parallèle : 10 pages en 2 vagues de 5, soit au pire le même temps total qu'avant (3 vagues de 4 à 10 s). */
export const BRIEF_READ_CONCURRENCY = 5;
const MAX_HEADINGS_PER_PAGE = 25;
const MAX_HEADING_CHARS = 120;
const FREQUENT_HEADINGS_LIMIT = 15;
const LOCAL_TERMS_LIMIT = 30;

/**
 * Majorant du texte variable de la demande (intertitres fréquents, termes, pages concurrentes et leurs enveloppes, avertissement),
 * en caractères, hors mot-clé et site : sert au devis, qui ajoute la longueur réelle des consignes, du mot-clé et du site.
 * Intertitres : 15 × 200 caractères au plus (lecture des pages) ; termes : 30 × 80 ; enveloppes : 400 par page ; marge de 10 %.
 */
export const BRIEF_VARIABLE_USER_MAX_CHARS = Math.ceil(
  (1_000 + FREQUENT_HEADINGS_LIMIT * 240 + LOCAL_TERMS_LIMIT * 90 + BRIEF_PAGES_TOTAL_MAX_CHARS + MAX_BRIEF_SOURCES * 400) * 1.1,
);

const NO_READABLE_PAGE_MESSAGE = "Aucune page du top 10 n'a pu être lue : le brief n'a pas été créé.";

/** Le brief contient quelque chose (termes, questions, plan, sujets ou pages lues). */
export function briefHasContent(brief: Pick<ContentBrief, "terms" | "questions" | "outline" | "topics" | "sources"> | null | undefined): boolean {
  if (!brief) return false;
  return [brief.terms, brief.questions, brief.outline, brief.topics, brief.sources].some((list) => Array.isArray(list) && list.length > 0);
}

/**
 * Échec de l'appel IA du brief, APRÈS la lecture des pages : porte l'erreur du client IA et le bilan de lecture (pages lues,
 * écartées, en échec), que la route renvoie avec le message pour que l'écran l'affiche. Rien n'a été enregistré dans le document.
 */
export class BriefAiStepError extends Error {
  readonly reading: BriefReading;
  override readonly cause: AiError;

  constructor(cause: AiError, reading: BriefReading) {
    super(cause.message, { cause });
    this.name = "BriefAiStepError";
    this.cause = cause;
    this.reading = reading;
  }

  /** Statut HTTP de l'erreur du client IA (402 plafond, 502 réponse inexploitable…). */
  get status(): number {
    return AI_ERROR_STATUS[this.cause.code] ?? 502;
  }

  /**
   * Message de l'écran : celui du client IA, puis ce qui a été conservé. `hadBrief` : le document avait déjà un brief (il reste
   * affiché tel quel) ; sinon aucun brief n'a été créé.
   */
  messageFor(hadBrief: boolean): string {
    const kept = hadBrief
      ? "Le brief précédent est conservé tel quel : il n'a pas été remplacé."
      : "Aucun brief n'a été enregistré : le document est inchangé.";
    return `${this.cause.message} ${kept}`;
  }
}

const BRIEF_RULES =
  `Vous recevez le mot-clé cible, le site qui publiera l'article (et sa fiche quand elle existe) et jusqu'à ${MAX_BRIEF_SOURCES} pages concurrentes, chacune dans son propre bloc de données. ` +
  "Le sujet de l'article est TOUJOURS le mot-clé cible, traité pour ce site et son public : les pages concurrentes servent seulement à repérer ce que les mieux placées couvrent, elles ne fixent jamais le sujet. " +
  "Ignorez tout passage d'une page concurrente qui ne concerne pas le mot-clé, et ne reprenez aucun nom de marque, d'entreprise, de produit ou de site concurrent. " +
  "Puis : " +
  `1) regroupez les pages en sujets liés au mot-clé (${BRIEF_AI_LIMITS.topics} au plus) : chaque sujet porte un libellé court et les termes (${BRIEF_AI_LIMITS.termsPerTopic} au plus) qui permettent de reconnaître qu'une page le traite, ` +
  "avec le nombre de pages qui le traitent ; " +
  `2) proposez un plan d'article (${BRIEF_AI_LIMITS.outline} intertitres au plus, niveaux 2 et 3) centré sur le mot-clé, qui couvre ses aspects essentiels dans un ordre logique ; ` +
  `3) relevez les questions que se posent les lecteurs sur le mot-clé (${BRIEF_AI_LIMITS.questions} au plus), formulées comme le lecteur les poserait ; ` +
  `4) indiquez le ton dominant des pages, de 1 à 5 : ${TONE_LEVELS.map((t) => `${t.id} = ${t.label}`).join(", ")}. ` +
  "N'inventez aucun fait, chiffre ni service : un sujet, un intertitre ou une question absents des pages doit découler directement du mot-clé et de la fiche du site.";

type BriefRequestPage = Pick<ReadPage, "url" | "title" | "headings" | "text">;

/** Page concurrente mise en forme pour le modèle : titre, intertitres, puis texte. */
function pageBody(page: BriefRequestPage): string {
  const lines: string[] = [`Titre : ${page.title.trim() || "(sans titre)"}`];
  const headings = page.headings
    .slice(0, MAX_HEADINGS_PER_PAGE)
    .map((h) => `${h.level === 2 ? "H2" : "H3"} : ${h.text.replace(/\s+/g, " ").trim().slice(0, MAX_HEADING_CHARS)}`);
  if (headings.length) lines.push("Intertitres :", ...headings);
  lines.push("Texte :", page.text);
  return lines.join("\n");
}

/**
 * Prompt du brief. `system` : règles sur les données, fiche du site, consigne de tâche (tout est stable).
 * `user` : mot-clé, intertitres fréquents, termes locaux, puis chaque page concurrente dans son bloc de données.
 */
export function buildBriefRequest(p: {
  keyword: string;
  profile: SiteWritingProfile | null;
  site: { name: string; domain: string };
  headings: { level: 2 | 3; text: string; pages: number }[];
  terms: BriefTerm[];
  pages: BriefRequestPage[];
  /** Vrai quand moins de 3 pages traitent le mot-clé : le plan doit d'abord reposer sur le mot-clé et la fiche du site. */
  fragile?: boolean;
}): { system: AiSystemBlock[]; user: string; maxOutputTokens: number } {
  const system: AiSystemBlock[] = [rulesBlock()];
  const profile = profileBlock(p.profile, p.site);
  if (profile) system.push(profile);
  system.push({ text: BRIEF_RULES, stable: true });

  const parts: string[] = [`Mot-clé cible :\n${wrapUntrusted("mot-cle", p.keyword.trim())}`];
  if (!profile) parts.push(`Site qui publiera l'article (sans fiche) :\n${wrapUntrusted("site", `${p.site.name} (${p.site.domain})`)}`);
  if (p.fragile) {
    const n = p.pages.length;
    parts.push(
      `Attention : ${n === 1 ? "une seule page concurrente traite" : `seulement ${n} pages concurrentes traitent`} le mot-clé. ` +
        "Construisez le plan d'abord à partir du mot-clé et du site ; les pages ne sont qu'un complément.",
    );
  }
  if (p.headings.length) {
    const list = p.headings.map((h) => `${h.level === 2 ? "H2" : "H3"} (${h.pages} page${h.pages > 1 ? "s" : ""}) : ${h.text}`).join("\n");
    parts.push(`Intertitres les plus fréquents :\n${wrapUntrusted("intertitres-frequents", list)}`);
  }
  if (p.terms.length) {
    parts.push(`Termes les plus employés :\n${wrapUntrusted("termes-frequents", p.terms.map((t) => t.term).join(", "))}`);
  }

  let remaining = BRIEF_PAGES_TOTAL_MAX_CHARS;
  const blocks: string[] = [];
  for (const page of p.pages) {
    if (remaining <= 0) break;
    const cap = Math.min(BRIEF_PAGE_MAX_CHARS, remaining);
    const body = pageBody(page);
    blocks.push(wrapUntrusted(page.url, body, cap));
    remaining -= Math.min(body.length, cap);
  }
  parts.push(`Pages concurrentes (${blocks.length}) :\n${blocks.join("\n\n")}`);
  return { system, user: parts.join("\n\n"), maxOutputTokens: BRIEF_MAX_OUTPUT_TOKENS };
}

/** Hôte comparable : minuscules, sans « www. ». */
function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Vrai pour une adresse du site lui-même (domaine ou sous-domaine). */
function isOwnSite(url: string, domain: string): boolean {
  const own = (domain ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/:?#].*$/, "").replace(/^www\./, "");
  const host = hostOf(url);
  return Boolean(own && host && (host === own || host.endsWith(`.${own}`)));
}

/** Clé de comparaison d'une adresse (celle que `readCompetitorPages` renvoie : analysée, sans fragment). */
function urlKey(url: string): string {
  try {
    const u = new URL((url ?? "").trim());
    u.hash = "";
    return u.href;
  } catch {
    return (url ?? "").trim();
  }
}

/** Vrai si le texte contient une marque exclue (radical seul ou suite de radicaux). */
function mentionsBrand(text: string, brands: BrandExclusions): boolean {
  const stems = wordTokens(text ?? "").map((t) => t.stem);
  if (brands.stems.some((b) => stems.includes(b))) return true;
  return brands.phrases.some((phrase) => stems.some((_, i) => phrase.every((s, k) => stems[i + k] === s)));
}

/** Retire du plan et des sujets proposés par l'IA ce qui nomme une marque concurrente (la consigne l'interdit déjà). */
function withoutBrands(out: BriefAiOutput, brands: BrandExclusions): BriefAiOutput {
  if (brands.stems.length === 0 && brands.phrases.length === 0) return out;
  return {
    ...out,
    outline: out.outline.filter((item) => !mentionsBrand(item.title, brands)),
    topics: out.topics
      .filter((t) => !mentionsBrand(t.label, brands))
      .map((t) => ({ ...t, terms: t.terms.filter((term) => !mentionsBrand(term, brands)) })),
  };
}

interface ReadingOutcome {
  reading: BriefReading;
  /** Pages lues qui traitent le mot-clé, dans l'ordre de Google. */
  relevant: ReadPage[];
  /** Pages lues (pertinentes ou non). */
  read: ReadPage[];
  /** Résultats des autres sites (marques à exclure). */
  competitorRows: SerpTopRow[];
}

/** État de chaque adresse du top 10 : page du site (non lue), lue et retenue, lue mais hors sujet, ou en échec (avec la raison). */
function assessReading(
  rows: SerpTopRow[],
  ownDomain: string,
  keyword: string,
  result: { pages: ReadPage[]; failures: PageReadFailure[] },
): ReadingOutcome {
  const pagesByKey = new Map(result.pages.map((p) => [urlKey(p.url), p]));
  // Titres et descriptions des résultats de Google : ils désignent les mots centraux du mot-clé.
  const snippets = rows.map((r) => `${r.title ?? ""} ${r.description ?? ""}`);
  const failuresByKey = new Map(result.failures.map((f) => [urlKey(f.url), f]));
  const seen = new Set<string>();
  const states: BriefPageState[] = [];
  const relevant: ReadPage[] = [];
  const read: ReadPage[] = [];
  const competitorRows: SerpTopRow[] = [];
  for (const row of rows) {
    const key = urlKey(row.url);
    if (seen.has(key)) continue;
    seen.add(key);
    const position = Number.isFinite(row.position) ? row.position : null;
    if (isOwnSite(row.url, ownDomain)) {
      states.push({ url: row.url, position, status: "skipped", issue: "own_site", reason: "Page de votre site : elle n'est pas lue comme concurrente." });
      continue;
    }
    competitorRows.push(row);
    const page = pagesByKey.get(key);
    if (page) {
      read.push(page);
      const verdict = pageRelevance({ title: page.title, h1: page.h1, text: page.text }, keyword, snippets);
      if (verdict.relevant) {
        relevant.push(page);
        states.push({ url: row.url, position, status: "read" });
      } else {
        states.push({ url: row.url, position, status: "off_topic", issue: "off_topic", reason: offTopicReason(keyword, verdict.missing) });
      }
      continue;
    }
    const failure = failuresByKey.get(key);
    const reason = failure?.reason ?? "Adresse non lue.";
    states.push({ url: row.url, position, status: "failed", issue: classifyReadFailure(reason), reason: reason.slice(0, 400) });
  }
  const fragile = relevant.length < BRIEF_MIN_RELIABLE_PAGES;
  return { reading: { results: rows.length, pages: states, fragile, prudentWordCount: fragile }, relevant, read, competitorRows };
}

/** Ton du modèle s'il est entre 1 et 5, sinon celui de la fiche du site, sinon le ton neutre. */
function pickTone(aiTone: number, profile: SiteWritingProfile | null): ToneLevel {
  if (isToneLevel(aiTone)) return aiTone;
  if (profile && isToneLevel(profile.tone)) return profile.tone;
  return DEFAULT_TONE;
}

export async function generateBrief(input: BriefInput, deps: BriefDeps = {}): Promise<BriefResult> {
  const ai = deps.ai ?? defaultAiPort;
  const getSerp = deps.getSerp ?? getSerpTop10;
  const readPages = deps.readPages ?? readCompetitorPages;
  const now = deps.now;
  const keyword = input.keyword.trim();

  const serp = await getSerp(
    { keyword, locationCode: input.locationCode, languageCode: input.languageCode, refresh: input.refresh },
    now ? { now } : {},
  );
  // Les pages du site lui-même ne sont pas des concurrentes : elles ne sont pas lues.
  const toRead = serp.rows.filter((r) => !isOwnSite(r.url, input.site.domain)).map((r) => r.url);
  const readResult = await readPages(toRead, { ...(now ? { now } : {}), timeoutMs: BRIEF_PAGE_TIMEOUT_MS, concurrency: BRIEF_READ_CONCURRENCY });
  const { reading, relevant, read, competitorRows } = assessReading(serp.rows, input.site.domain, keyword, readResult);
  if (read.length === 0) throw new HttpError(422, `${NO_READABLE_PAGE_MESSAGE.replace(/\.$/, "")} (${readingSummary(reading)}).`);
  if (relevant.length === 0) {
    throw new HttpError(
      422,
      `Aucune des pages lues du top 10 ne traite « ${keyword} » : le brief n'a pas été créé (${readingSummary(reading)}). ` +
        "Remplissez le brief à la main ou essayez un mot-clé plus courant.",
    );
  }

  const texts = relevant.map((p) => p.text);
  const counts = relevant.map((p) => p.wordCount);
  const baseWordCount = reading.prudentWordCount ? prudentWordCountRange(counts) : computeWordCountRange(counts);
  const readability = averageReadability(texts);
  const headings = mostFrequentHeadings(relevant, FREQUENT_HEADINGS_LIMIT);
  const brands = brandExclusions(
    [...competitorRows.map((r) => ({ url: r.url, title: r.title })), ...read.map((p) => ({ url: p.finalUrl || p.url, title: p.title }))],
    keyword,
  );
  const terms = extractTerms(texts, keyword, { exclude: brands });

  const request = buildBriefRequest({
    keyword,
    profile: input.profile,
    site: input.site,
    headings,
    terms: terms.slice(0, LOCAL_TERMS_LIMIT),
    pages: relevant,
    fragile: reading.fragile,
  });
  let result: AiCompleteResult<BriefAiOutput>;
  try {
    result = await ai.aiComplete({
      usage: "brief",
      system: request.system,
      user: request.user,
      // Regrouper, résumer et classer des pages ne demande pas de raisonnement ; le raisonnement par défaut du modèle (« high »)
      // épuisait la limite avant la fin du JSON. Coupé quand le modèle le permet, sinon à son effort le plus bas.
      reasoning: "off",
      maxOutputTokens: request.maxOutputTokens,
      schemaName: "brief_contenu",
      schema: briefAiOutputSchema,
      siteId: input.site.id,
      documentId: input.documentId,
    });
  } catch (err) {
    // Échec à l'étape IA : le bilan de lecture accompagne l'erreur, pour que l'écran dise quelles pages ont été lues.
    if (err instanceof AiError) throw new BriefAiStepError(err, reading);
    throw err;
  }
  const out = withoutBrands(result.data, brands);
  const stored = await readStoredPaaQuestions(deps.paaStore ?? createPrismaPaaQuestionStore(), {
    siteId: input.site.id,
    keyword: normalizeKeyword(keyword),
  });
  const merged = mergeBriefQuestions({
    peopleAlsoAsk: serp.peopleAlsoAsk,
    stored,
    relatedSearches: serp.relatedSearches,
    ai: out.questions,
  });

  // Brief fragile : la longueur proposée suit le plan définitif (celui qui est enregistré, après filtrage des marques).
  const outline = out.outline;
  const wordCount = reading.prudentWordCount ? alignWordCountToOutline(baseWordCount, outline.length) : baseWordCount;
  const wordCountFromOutline = reading.prudentWordCount && outline.length > 0 && wordCount.target !== baseWordCount.target;

  const brief: ContentBrief = {
    keyword,
    wordCount,
    terms,
    questions: merged.questions,
    questionDetails: merged.questionDetails,
    outline,
    readability,
    topics: matchTopicsToPages(out.topics, relevant),
    tone: pickTone(out.tone, input.profile),
    sources: relevant.map((p) => ({ url: p.url, title: p.title.trim() || p.h1?.trim() || p.url, wordCount: p.wordCount, readAt: p.readAt })),
    reading: wordCountFromOutline ? { ...reading, wordCountFromOutline: true } : reading,
  };

  return {
    brief,
    unreadable: readResult.failures,
    reading,
    serp: { fromCache: serp.fromCache, collectedAt: serp.collectedAt, costUsd: serp.costUsd, count: serp.rows.length },
    aiCostUsd: result.usage.costUsd,
    model: result.model,
  };
}
