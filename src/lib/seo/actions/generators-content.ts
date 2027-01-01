/**
 * Générateurs d'idées « expérience utilisateur (GA4) » et « contenu / sémantique (rédaction) » du plan d'actions.
 * Aucun appel payant, aucun appel IA : seulement ce qui est déjà en base et des calculs locaux purs.
 *
 * ── Règle « low-engagement » (type ux, source ga4) ───────────────────────────────────────────────────────────────
 * HYPOTHÈSE : GA4 n'importe que les sessions organiques et les conversions par page d'arrivée et par jour
 * (`Ga4DailyPage`) ; il n'y a ni taux de rebond ni durée d'engagement. L'« engagement faible » se mesure donc par le
 * taux de conversion (conversions / sessions). Fenêtre : les 28 derniers jours complets (la veille est le dernier jour).
 *  - page à FORT trafic : au moins `UX_MIN_SESSIONS` (100) sessions sur la fenêtre ET parmi les 20 % de pages les plus
 *    visitées du site (`UX_TOP_SHARE`, au moins une page) ;
 *  - taux de la page strictement inférieur à la moitié du taux du site (`UX_RATE_RATIO`) ;
 *  - le taux du site (toutes pages, même fenêtre) doit être > 0 : sans aucune conversion, le signal n'existe pas.
 *  Priorité : haute si la page pèse au moins 10 % des sessions du site, moyenne dès 4 %, sinon basse.
 *  Le chemin GA4 (« /tarifs ») est gardé tel quel. Sans ligne GA4 sur la fenêtre : aucune idée.
 *  Portée du site : pour un site limité à un sous-dossier ou à une URL (`Site.scope`), seules les pages d'arrivée de la
 *  portée sont lues (même règle que le suivi du trafic : `matchesLandingPath`). Les pages ET les totaux du site (sessions,
 *  conversions, part des sessions, top 20 %, taux du site) sont calculés sur cette seule portée. Site sans restriction :
 *  toute la propriété GA4, comme avant.
 *
 * ── Règles de rédaction (documents `SeoWritingDocument` du site) ─────────────────────────────────────────────────
 * Documents pris en compte : rattachés au site, hors statut GENERATING (génération IA en cours, contenu incomplet) ; il
 * n'existe pas de statut « archivé ». Au plus `WRITING_MAX_DOCUMENTS` (50), les plus récemment modifiés. Un document
 * est lié à une page (`sourceUrl`) ou à un mot-clé (`keyword`) : un document sans mot-clé ni page est ignoré.
 * La note vient de `getContentScorer()` (calcul local pur). Précautions :
 *  - contenu vide (0 mot) : document ignoré (rien à noter) ;
 *  - brief vide ou illisible (ni sujets ni termes) : la note serait toujours 0 sans rien dire du texte, document ignoré ;
 *  - contenu tronqué à `WRITING_MAX_CONTENT_CHARS` caractères avant le calcul (borne le temps de calcul) ;
 *  - un calcul qui lève une exception ignore ce seul document.
 *
 *  « low-content-score » (type content) : note de contenu < `CONTENT_SCORE_THRESHOLD` (60) sur 100.
 *    Priorité : haute si < 30, moyenne si < 45, sinon basse.
 *  « missing-topics » (type semantic) : un document ayant au moins `MISSING_TOPICS_MIN` (3) sujets du brief non couverts.
 *    Priorité : moyenne dès 6 sujets manquants, sinon basse.
 *  « tracked-keyword-without-document » (type content) : mot-clé SUIVI (TRACKED) du site sans aucun document de
 *    rédaction du site pour le même mot-clé (minuscules, espaces normalisés ; tous les documents du site comptent, pas
 *    seulement les 50 derniers). Priorité : haute si volume mensuel >= 1000 ou étiquette prioritaire du site (`SeoSiteAlertSettings.priorityTag`, « prioritaire » par défaut ; casse et espaces libres) ;
 *    moyenne si volume >= 200 ou page cible vide ; sinon basse. Volume : `SeoKeywordMetric` pour (mot-clé, lieu, langue)
 *    résolus comme pour la collecte des positions ; position : dernier relevé du site (bureau, sinon mobile).
 *    Titre : « Optimiser la page <page> pour « <mot-clé> » » quand le mot-clé a une page cible, « Créer un contenu pour
 *    « <mot-clé> » » sinon. La règle et le sujet (donc la clé de dédoublonnage) ne changent pas. Deux exceptions (lot 6) :
 *     - requête de MARQUE (nom du site ou domaine, voir `brand.ts`) : jamais « Créer un contenu ». Position 3 ou mieux : aucune idée ;
 *       sinon (ou position inconnue) « Optimiser la page d'accueil pour « <requête> » », priorité au moins moyenne ;
 *     - sans page cible, si une page connue du site correspond (voir `page-match.ts` : page classée d'après les relevés, ou page
 *       du dernier audit dont l'adresse, le titre ou le H1 contient tous les mots du mot-clé) : « Optimiser la page existante
 *       <page> pour « <mot-clé> » ». Correspondance douteuse : « Créer un contenu pour « <mot-clé> » (page proche : <page>) ».
 *
 * Chaque règle est plafonnée à `MAX_CANDIDATES_PER_RULE` candidates (`capCandidates`).
 */
import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import { countWordsInHtml, parseStoredBrief, type ContentBrief, type ContentScores } from "@/lib/seo/writing/types";
import { getContentScorer, type ScoreContentFn } from "@/lib/seo/writing/scoring-port";
import { normalizeKeyword } from "@/lib/seo/keywords-research/types";
import { parseTags } from "@/lib/seo/rank-types";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { preferredRowByQuery } from "@/lib/seo/keyword-place-key";
import { shiftDays, todayIso } from "@/lib/seo/period";
import {
  capCandidates,
  cleanRationale,
  cleanTitle,
  type IdeaCandidate,
  type IdeaGenerator,
} from "@/lib/seo/actions/idea-candidate";
import type { IdeaPriority } from "@/lib/seo/actions/types";
import { DEFAULT_PRIORITY_TAG } from "@/lib/seo/alerts/types";
import { matchesLandingPath, type PageScopeRule } from "@/lib/seo/scope-filter";
import { isBrandQuery } from "@/lib/seo/actions/brand";
import { matchExistingPage, pageLabel, type KnownPage } from "@/lib/seo/actions/page-match";

// ─────────────────────────────────────────────────────────────
// Constantes
// ─────────────────────────────────────────────────────────────

/** Nombre de jours complets de la fenêtre GA4. */
export const UX_WINDOW_DAYS = 28;
/** Sessions organiques minimales d'une page pour être jugée à fort trafic. */
export const UX_MIN_SESSIONS = 100;
/** Part des pages (les plus visitées) considérée comme « à fort trafic ». */
export const UX_TOP_SHARE = 0.2;
/** Le taux de la page doit être strictement inférieur à ce rapport du taux du site. */
export const UX_RATE_RATIO = 0.5;
/** Part des sessions du site à partir de laquelle la priorité est haute, puis moyenne. */
export const UX_HIGH_SHARE = 0.1;
export const UX_MEDIUM_SHARE = 0.04;

/** Note de contenu (sur 100) en dessous de laquelle un document est à enrichir. */
export const CONTENT_SCORE_THRESHOLD = 60;
export const CONTENT_SCORE_HIGH_BELOW = 30;
export const CONTENT_SCORE_MEDIUM_BELOW = 45;
/** Nombre minimal de sujets manquants pour proposer une idée sémantique, et seuil de la priorité moyenne. */
export const MISSING_TOPICS_MIN = 3;
export const MISSING_TOPICS_MEDIUM = 6;
/** Sujets manquants listés dans la justification. */
export const MISSING_TOPICS_LISTED = 5;
/** Documents de rédaction examinés (les plus récemment modifiés). */
export const WRITING_MAX_DOCUMENTS = 50;
/** Longueur maximale du contenu HTML transmis au calcul de la note, en caractères. */
export const WRITING_MAX_CONTENT_CHARS = 60_000;

export const KEYWORD_VOLUME_HIGH = 1000;
export const KEYWORD_VOLUME_MEDIUM = 200;

export const RULE_LOW_ENGAGEMENT = "low-engagement";
export const RULE_LOW_CONTENT_SCORE = "low-content-score";
export const RULE_MISSING_TOPICS = "missing-topics";
export const RULE_TRACKED_KEYWORD_NO_DOC = "tracked-keyword-without-document";

// ─────────────────────────────────────────────────────────────
// Règle 1 : engagement faible (GA4) — fonction pure
// ─────────────────────────────────────────────────────────────

/** Total d'une page d'arrivée sur la fenêtre. */
export interface Ga4PageTotal {
  landingPage: string;
  sessions: number;
  conversions: number;
}

const pct = (x: number) => x * 100;

function uxPriority(share: number): IdeaPriority {
  if (share >= UX_HIGH_SHARE) return "high";
  if (share >= UX_MEDIUM_SHARE) return "medium";
  return "low";
}

export function lowEngagementIdeas(pages: readonly Ga4PageTotal[]): IdeaCandidate[] {
  const valid = pages.filter((p) => p.landingPage && Number.isFinite(p.sessions) && p.sessions > 0 && Number.isFinite(p.conversions) && p.conversions >= 0);
  const totalSessions = valid.reduce((s, p) => s + p.sessions, 0);
  const totalConversions = valid.reduce((s, p) => s + p.conversions, 0);
  if (totalSessions <= 0 || totalConversions <= 0) return [];
  const siteRate = totalConversions / totalSessions;

  const ranked = [...valid].sort((a, b) => b.sessions - a.sessions || (a.landingPage < b.landingPage ? -1 : a.landingPage > b.landingPage ? 1 : 0));
  const topCount = Math.max(1, Math.ceil(ranked.length * UX_TOP_SHARE));

  const out: IdeaCandidate[] = [];
  for (const p of ranked.slice(0, topCount)) {
    if (p.sessions < UX_MIN_SESSIONS) continue;
    const pageRate = p.conversions / p.sessions;
    if (!(pageRate < siteRate * UX_RATE_RATIO)) continue;
    const share = p.sessions / totalSessions;
    out.push({
      type: "ux",
      source: "ga4",
      rule: RULE_LOW_ENGAGEMENT,
      subject: p.landingPage,
      page: p.landingPage,
      keyword: null,
      title: cleanTitle(`Améliorer le parcours et l'appel à l'action de la page ${p.landingPage}`),
      rationale: cleanRationale({
        sessions: p.sessions,
        conversions: p.conversions,
        taux_conversion_page_pct: pct(pageRate),
        taux_conversion_site_pct: pct(siteRate),
        part_sessions_site_pct: pct(share),
        periode_jours: UX_WINDOW_DAYS,
      }),
      priority: uxPriority(share),
    });
  }
  return capCandidates(out);
}

// ─────────────────────────────────────────────────────────────
// Règles 2 et 3 : notes de contenu et sujets manquants — fonctions pures
// ─────────────────────────────────────────────────────────────

/** Document de rédaction tel que les règles le lisent (brief déjà relu). */
export interface WritingDocInput {
  id: string;
  title: string;
  keyword: string;
  sourceUrl: string | null;
  content: string;
  brief: ContentBrief;
  siteDomain: string;
}

export interface ScoredDocument {
  doc: WritingDocInput;
  scores: ContentScores;
  wordCount: number;
  truncated: boolean;
}

/**
 * Note chaque document. Ignore (sans lever) les documents sans mot-clé ni page, au contenu vide, au brief vide ou dont le
 * calcul échoue. `scorer` absent : calcul réel local.
 */
export function scoreDocuments(docs: readonly WritingDocInput[], scorer: ScoreContentFn | null = getContentScorer()): ScoredDocument[] {
  if (!scorer) return [];
  const out: ScoredDocument[] = [];
  for (const doc of docs.slice(0, WRITING_MAX_DOCUMENTS)) {
    if (!doc.keyword.trim() && !doc.sourceUrl) continue;
    if (!doc.brief || (doc.brief.topics.length === 0 && doc.brief.terms.length === 0)) continue;
    const truncated = doc.content.length > WRITING_MAX_CONTENT_CHARS;
    const html = truncated ? doc.content.slice(0, WRITING_MAX_CONTENT_CHARS) : doc.content;
    try {
      const wordCount = countWordsInHtml(html);
      if (wordCount === 0) continue;
      const scores = scorer({ html, brief: doc.brief, keyword: doc.keyword, title: doc.title, siteDomain: doc.siteDomain });
      if (!scores || !Number.isFinite(scores.content?.score)) continue;
      out.push({ doc, scores, wordCount, truncated });
    } catch {
      // Un document dont le calcul échoue est ignoré : les autres restent évalués.
    }
  }
  return out;
}

const docLabel = (d: WritingDocInput) => d.title.trim() || d.keyword.trim() || "sans titre";

function contentPriority(score: number): IdeaPriority {
  if (score < CONTENT_SCORE_HIGH_BELOW) return "high";
  if (score < CONTENT_SCORE_MEDIUM_BELOW) return "medium";
  return "low";
}

export function lowContentScoreIdeas(scored: readonly ScoredDocument[]): IdeaCandidate[] {
  const out: IdeaCandidate[] = [];
  for (const s of scored) {
    const note = s.scores.content.score;
    if (!(note < CONTENT_SCORE_THRESHOLD)) continue;
    out.push({
      type: "content",
      source: "writing",
      rule: RULE_LOW_CONTENT_SCORE,
      subject: s.doc.id,
      page: s.doc.sourceUrl,
      keyword: s.doc.keyword.trim() || null,
      title: cleanTitle(`Enrichir le document « ${docLabel(s.doc)} » (note de contenu ${Math.round(note)}/100)`),
      rationale: cleanRationale({
        note_contenu: note,
        seuil_note: CONTENT_SCORE_THRESHOLD,
        mot_cle: s.doc.keyword,
        nombre_mots: s.wordCount,
        contenu_tronque: s.truncated,
      }),
      priority: contentPriority(note),
    });
  }
  // Les plus faibles notes d'abord, au sein d'une priorité.
  out.sort((a, b) => Number(a.rationale.note_contenu) - Number(b.rationale.note_contenu));
  return capCandidates(out);
}

export function missingTopicsIdeas(scored: readonly ScoredDocument[]): IdeaCandidate[] {
  const out: { c: IdeaCandidate; missing: number }[] = [];
  for (const s of scored) {
    const perTopic = s.scores.content.perTopic ?? [];
    const labelOf = new Map(perTopic.map((t) => [t.topicId, t.label]));
    const missing = (s.scores.topics?.missingTopicIds ?? []).map((id) => labelOf.get(id) ?? id);
    if (missing.length < MISSING_TOPICS_MIN) continue;
    const coverage = perTopic.length > 0 ? pct((perTopic.length - missing.length) / perTopic.length) : null;
    const c: IdeaCandidate = {
      type: "semantic",
      source: "writing",
      rule: RULE_MISSING_TOPICS,
      subject: s.doc.id,
      page: s.doc.sourceUrl,
      keyword: s.doc.keyword.trim() || null,
      title: cleanTitle(`Couvrir ${missing.length} sujets manquants dans le document « ${docLabel(s.doc)} »`),
      rationale: cleanRationale({
        sujets_manquants: missing.length,
        sujets: missing.slice(0, MISSING_TOPICS_LISTED).join(", "),
        couverture_pct: coverage,
        mot_cle: s.doc.keyword,
      }),
      priority: missing.length >= MISSING_TOPICS_MEDIUM ? "medium" : "low",
    };
    out.push({ c, missing: missing.length });
  }
  // Les documents qui ont le plus de sujets manquants d'abord, au sein d'une priorité.
  out.sort((a, b) => b.missing - a.missing);
  return capCandidates(out.map((e) => e.c));
}

// ─────────────────────────────────────────────────────────────
// Règle 4 : mot-clé suivi sans document — fonction pure
// ─────────────────────────────────────────────────────────────

export interface TrackedKeywordInput {
  query: string;
  /** Page cible ; vide = page à créer. */
  page: string | null;
  tags: readonly string[];
  /** Volume mensuel connu, sinon null. */
  volume: number | null;
  /** Position actuelle au dernier relevé, sinon null. */
  position: number | null;
  /** Page du site classée par Google pour ce mot-clé d'après le dernier relevé, sinon null ou absente. */
  rankedPage?: string | null;
}

/** Ce que la règle sait du site : sa marque et les pages déjà connues (dernier audit). Absent : comportement d'origine. */
export interface KeywordIdeaContext {
  site?: { name?: string | null; domain?: string | null };
  /** Pages du dernier audit (les pages classées viennent de chaque mot-clé, `rankedPage`). */
  pages?: readonly KnownPage[];
}

/** Au-delà de cette position, une requête de marque est « mal classée » (position inconnue comprise) : l'accueil est à travailler. */
export const BRAND_WELL_RANKED_POSITION = 3;

/** Étiquette de comparaison : espaces superflus retirés, casse ignorée. */
function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

function keywordPriority(k: TrackedKeywordInput, priorityTag: string): IdeaPriority {
  const wanted = normalizeTag(priorityTag) || normalizeTag(DEFAULT_PRIORITY_TAG);
  const hasTag = k.tags.some((t) => normalizeTag(t) === wanted);
  if (hasTag || (k.volume ?? 0) >= KEYWORD_VOLUME_HIGH) return "high";
  if ((k.volume ?? 0) >= KEYWORD_VOLUME_MEDIUM || !k.page?.trim()) return "medium";
  return "low";
}

/**
 * `documentKeywords` : mots-clés de TOUS les documents du site (toute casse).
 * `priorityTag` : étiquette qui rend un mot-clé prioritaire (réglage du site), « prioritaire » par défaut.
 */
export function trackedKeywordWithoutDocumentIdeas(
  keywords: readonly TrackedKeywordInput[],
  documentKeywords: readonly string[],
  priorityTag: string = DEFAULT_PRIORITY_TAG,
  context: KeywordIdeaContext = {},
): IdeaCandidate[] {
  const covered = new Set(documentKeywords.map(normalizeKeyword).filter(Boolean));
  const seen = new Set<string>();
  const out: { c: IdeaCandidate; volume: number }[] = [];
  const domain = context.site?.domain ?? null;
  for (const k of keywords) {
    const query = normalizeKeyword(k.query);
    if (!query || covered.has(query) || seen.has(query)) continue;
    seen.add(query);
    let page = k.page?.trim() || null;
    let title: string;
    let pageCible: string = page ?? "à créer";
    const extra: Record<string, string> = {};

    if (context.site && isBrandQuery(query, context.site)) {
      // Requête de marque : jamais de contenu à créer. Bien classée : rien à faire ; sinon on travaille la page d'accueil.
      if (k.position !== null && k.position <= BRAND_WELL_RANKED_POSITION) continue;
      page = "/";
      pageCible = "page d'accueil";
      title = `Optimiser la page d'accueil pour « ${query} »`;
      extra.requete_de_marque = "oui";
    } else if (page) {
      title = `Optimiser la page ${page} pour « ${query} »`;
    } else {
      const known: KnownPage[] = [...(context.pages ?? [])];
      if (k.rankedPage && k.position !== null) known.push({ url: k.rankedPage, source: "ranked" });
      const match = matchExistingPage(query, known);
      if (match?.level === "sure") {
        page = match.page.url;
        pageCible = pageLabel(page, domain);
        title = `Optimiser la page existante ${pageCible} pour « ${query} »`;
        extra.page_existante = pageCible;
      } else if (match) {
        // Doute : on garde « Créer un contenu » mais on cite la page proche.
        const near = pageLabel(match.page.url, domain);
        title = `Créer un contenu pour « ${query} » (page proche : ${near})`;
        extra.page_proche = near;
      } else {
        title = `Créer un contenu pour « ${query} »`;
      }
    }

    const c: IdeaCandidate = {
      type: "content",
      source: "writing",
      rule: RULE_TRACKED_KEYWORD_NO_DOC,
      subject: query,
      page,
      keyword: query,
      title: cleanTitle(title),
      rationale: cleanRationale({
        mot_cle: query,
        page_cible: pageCible,
        volume_mensuel: k.volume,
        position_actuelle: k.position,
        ...extra,
      }),
      priority: keywordPriority({ ...k, page }, priorityTag),
    };
    // Une requête de marque mal classée n'est jamais « basse » : c'est le nom même du site.
    if (extra.requete_de_marque && c.priority === "low") c.priority = "medium";
    out.push({ c, volume: k.volume ?? -1 });
  }
  out.sort((a, b) => b.volume - a.volume);
  return capCandidates(out.map((e) => e.c));
}

// ─────────────────────────────────────────────────────────────
// Chargeurs Prisma
// ─────────────────────────────────────────────────────────────

/** Importé à l'exécution : les fonctions pures ci-dessus restent utilisables sans base. */
async function getPrisma() {
  return (await import("@/lib/db")).prisma;
}

/** Garde les pages d'arrivée de la portée du site ; `rule` null = site sans restriction, tout est gardé. */
export function filterGa4PagesByScope(pages: readonly Ga4PageTotal[], rule: PageScopeRule | null): Ga4PageTotal[] {
  return rule ? pages.filter((p) => matchesLandingPath(p.landingPage, rule)) : [...pages];
}

/** Totaux par page d'arrivée sur les 28 derniers jours complets (la veille est le dernier jour), limités à la portée du site. */
export async function loadGa4PageTotals(siteId: string, now: Date): Promise<Ga4PageTotal[]> {
  const prisma = await getPrisma();
  const { loadPageScopeRule } = await import("@/lib/seo/scope-filter");
  const rule = await loadPageScopeRule(siteId);
  const to = shiftDays(todayIso(now), -1);
  const from = shiftDays(to, -(UX_WINDOW_DAYS - 1));
  const rows = await prisma.ga4DailyPage.groupBy({
    by: ["landingPage"],
    where: { siteId, date: { gte: from, lte: to } },
    _sum: { sessions: true, conversions: true },
  });
  return filterGa4PagesByScope(
    rows.map((r) => ({ landingPage: r.landingPage, sessions: r._sum.sessions ?? 0, conversions: r._sum.conversions ?? 0 })),
    rule,
  );
}

export async function loadWritingDocuments(siteId: string): Promise<WritingDocInput[]> {
  const prisma = await getPrisma();
  const rows = await prisma.seoWritingDocument.findMany({
    where: { siteId, status: { not: "GENERATING" } },
    orderBy: { updatedAt: "desc" },
    take: WRITING_MAX_DOCUMENTS,
    select: { id: true, title: true, keyword: true, sourceUrl: true, content: true, brief: true, siteDomain: true },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    keyword: r.keyword,
    sourceUrl: r.sourceUrl,
    content: r.content,
    brief: parseStoredBrief(r.brief, r.keyword),
    siteDomain: r.siteDomain,
  }));
}

/** Pages du dernier audit terminé (indexables, réponse 200), 2000 au plus ; liste vide sans audit ou si la lecture échoue. */
export const AUDIT_PAGES_MAX = 2000;
export async function loadAuditKnownPages(siteId: string): Promise<KnownPage[]> {
  try {
    const prisma = await getPrisma();
    const audit = await prisma.siteAudit.findFirst({
      where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    if (!audit) return [];
    const rows = await prisma.auditPage.findMany({
      where: { auditId: audit.id, statusCode: 200, indexable: true },
      orderBy: { id: "asc" },
      take: AUDIT_PAGES_MAX,
      select: { url: true, title: true, h1: true },
    });
    return rows.map((r) => ({ url: r.url, title: r.title, h1: r.h1, source: "audit" as const }));
  } catch {
    return [];
  }
}

/** Ancienneté maximale, avant la dernière semaine relevée du site, du relevé mesuré repris pour un mot-clé. */
export const RANK_LOOKBACK_DAYS = 35;

export async function loadTrackedKeywords(
  siteId: string,
): Promise<{ keywords: TrackedKeywordInput[]; documentKeywords: string[]; priorityTag: string; site: { name: string; domain: string } | null; pages: KnownPage[] }> {
  const prisma = await getPrisma();
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { country: true, language: true, name: true, domain: true } });
  if (!site) return { keywords: [], documentKeywords: [], priorityTag: DEFAULT_PRIORITY_TAG, site: null, pages: [] };
  const brandSite = { name: site.name, domain: site.domain };
  const [settings, allRows, docs, lastWeek] = await Promise.all([
    prisma.seoSiteAlertSettings.findUnique({ where: { siteId }, select: { priorityTag: true } }),
    prisma.seoKeyword.findMany({ where: { seoSiteId: siteId, status: "TRACKED" }, orderBy: { query: "asc" } }),
    prisma.seoWritingDocument.findMany({ where: { siteId }, select: { keyword: true } }),
    prisma.seoRankCheck.findFirst({ where: { siteId, ...READABLE_CHECK }, orderBy: { weekStart: "desc" }, select: { weekStart: true } }),
  ]);
  const priorityTag = settings?.priorityTag?.trim() ? settings.priorityTag : DEFAULT_PRIORITY_TAG;
  const documentKeywords = docs.map((d) => d.keyword);
  // Un contenu par requête : une requête suivie dans plusieurs lieux ne compte qu'une fois, avec la ligne du lieu du site
  // (à défaut la plus ancienne). Choix déterministe : jamais deux idées pour la même requête.
  const rows = [...preferredRowByQuery(allRows, locationCodeForCountry(site.country) ?? null).values()].sort((a, b) => (a.query < b.query ? -1 : a.query > b.query ? 1 : 0));
  if (rows.length === 0) return { keywords: [], documentKeywords, priorityTag, site: brandSite, pages: [] };
  const pages = await loadAuditKnownPages(siteId);

  const places = new Map(rows.map((k) => [k.id, resolveKeywordPlace(k, site)]));
  const metrics = await prisma.seoKeywordMetric.findMany({
    where: { query: { in: [...new Set(rows.map((k) => k.query))] } },
    select: { query: true, locationCode: true, languageCode: true, volume: true },
  });
  const volumeByKey = new Map(metrics.map((m) => [`${m.query}|${m.locationCode}|${m.languageCode}`, m.volume]));

  const ids = rows.map((k) => k.id);
  const [checks, attempted] = await Promise.all([
    lastWeek
      ? prisma.seoRankCheck.findMany({
          where: { siteId, weekStart: { gte: shiftDays(lastWeek.weekStart, -RANK_LOOKBACK_DAYS) }, keywordId: { in: ids }, ...READABLE_CHECK },
          select: { keywordId: true, weekStart: true, device: true, locationCode: true, position: true, url: true, status: true, depthRead: true },
        })
      : [],
    prisma.seoRankCheck.groupBy({ by: ["keywordId"], where: { siteId, keywordId: { in: ids } } }),
  ]);
  // Par mot-clé : la semaine la plus récente qui porte un relevé MESURÉ.
  const measured = checks.filter((c) => measureCheck(c) !== "unknown");
  const latestWeek = new Map<string, string>();
  for (const c of measured) if (c.weekStart > (latestWeek.get(c.keywordId) ?? "")) latestWeek.set(c.keywordId, c.weekStart);
  // Relevé au moins une fois mais jamais mesuré récemment : on ne sait rien, donc aucune idée (ce n'est pas une absence).
  // Un mot-clé jamais relevé garde le traitement habituel.
  const unmeasured = new Set(attempted.map((c) => c.keywordId).filter((id) => !latestWeek.has(id)));
  const positionOf = (keywordId: string, locationCode: number | undefined): { position: number | null; url: string | null } => {
    const list = measured.filter((c) => c.keywordId === keywordId && c.weekStart === latestWeek.get(keywordId));
    for (const device of ["desktop", "mobile"]) {
      const ofDevice = list.filter((c) => c.device === device);
      const hit = ofDevice.find((c) => c.locationCode === locationCode) ?? ofDevice[0];
      if (hit) return { position: hit.position, url: hit.url };
    }
    return { position: null, url: null };
  };

  const keywords = rows.filter((k) => !unmeasured.has(k.id)).map((k): TrackedKeywordInput => {
    const place = places.get(k.id) ?? null;
    const ranked = positionOf(k.id, place?.locationCode);
    return {
      query: k.query,
      page: k.page,
      tags: parseTags(k.tags),
      volume: place ? (volumeByKey.get(`${k.query}|${place.locationCode}|${place.languageCode}`) ?? null) : null,
      position: ranked.position,
      rankedPage: ranked.position !== null ? ranked.url : null,
    };
  });
  return { keywords, documentKeywords, priorityTag, site: brandSite, pages };
}

// ─────────────────────────────────────────────────────────────
// Générateurs
// ─────────────────────────────────────────────────────────────

export const generateUxIdeas: IdeaGenerator = async (siteId, now) => {
  const totals = await loadGa4PageTotals(siteId, now);
  return lowEngagementIdeas(totals);
};

export const generateWritingIdeas: IdeaGenerator = async (siteId) => {
  const [docs, tracked] = await Promise.all([loadWritingDocuments(siteId), loadTrackedKeywords(siteId)]);
  const scored = scoreDocuments(docs);
  return [
    ...lowContentScoreIdeas(scored),
    ...missingTopicsIdeas(scored),
    ...trackedKeywordWithoutDocumentIdeas(tracked.keywords, tracked.documentKeywords, tracked.priorityTag, {
      site: tracked.site ?? undefined,
      pages: tracked.pages,
    }),
  ];
};
