/**
 * Générateurs d'idées « Search Console, positions et éléments de la page de résultats » du plan d'actions (F9).
 * Aucun appel payant ni service externe : seulement ce qui est déjà en base. Chaque règle a une fonction PURE (entrées simples,
 * sans Prisma) et un chargeur ; `generateSearchIdeas` enchaîne les chargeurs et concatène les quatre règles.
 *
 * Fenêtre Search Console : les 28 derniers jours COMPLETS, soit du jour `aujourd'hui - GSC_LAG_DAYS - 27` au jour
 * `aujourd'hui - GSC_LAG_DAYS` (Google publie ses chiffres avec un décalage), reculée jusqu'au dernier jour réellement importé
 * quand Google a 1 à 3 jours de retard de plus (`gscWindow`, toujours 28 jours, aucun jour non livré lu comme un zéro). Chaque règle donne au plus
 * `MAX_CANDIDATES_PER_RULE` candidates, les plus importantes d'abord.
 *
 * ── Règle « striking-distance » (type stratégie, source Search Console) ─────────────────────────────────────────────
 *  - requêtes dont la position moyenne est comprise entre 4 et 20 (bornes incluses) avec au moins 50 impressions ;
 *  - gain estimé = impressions × (CTR attendu en position 3 − CTR actuel), jamais négatif ; le CTR attendu vient de
 *    `ctrAt` (rank-ctr.ts, source unique) ;
 *  - priorité haute si impressions >= 500 ET position <= 10, ou gain >= 100 clics ; moyenne si impressions >= 150 ou
 *    gain >= 30 clics ; sinon basse ; triées par gain décroissant (puis impressions, puis requête) ;
 *  - objet de l'idée = la requête ; page = la page qui reçoit le plus d'impressions pour cette requête (null si inconnue).
 *
 * ── Règle « low-ctr » (type stratégie, source Search Console) ───────────────────────────────────────────────────────
 *  - travaille par REQUÊTE (et non par page) : la position d'une requête est celle qui détermine le CTR attendu ;
 *  - retenue si position <= 20, au moins 200 impressions et CTR réel inférieur à 50 % du CTR attendu pour la position
 *    arrondie (`ctrAt`) ;
 *  - clics manquants = impressions × CTR attendu − clics ; priorité haute à partir de 50 clics manquants, moyenne à partir
 *    de 15, sinon basse ; triées par clics manquants décroissants.
 *
 * ── Règle « cannibalization » (type stratégie, source Search Console, repli sur les relevés de positions) ────────────
 *  - lit la table fine `GscRow` (date, requête, page) sur la même fenêtre, agrégée en SQL par requête et page ;
 *  - une page est « significative » pour une requête si elle a au moins 10 impressions et au moins 20 % des impressions
 *    de la requête ; la requête est retenue avec au moins 2 pages significatives et 100 impressions au total ;
 *  - priorité haute si impressions >= 1000 et si les deux pages principales ont chacune une part >= 30 % ; moyenne si
 *    impressions >= 300 ; sinon basse ; triées par impressions décroissantes ;
 *  - portée du site : pour un site restreint à un sous-dossier ou à une URL (`Site.scope`), seules les lignes dont la page est
 *    dans la portée sont lues. Le filtre est celui des autres lectures Search Console : `resolveScopeRule` (gsc-queries.ts) donne
 *    la règle, `gscPageScopeSql` (scope-filter.ts) la traduit en SQL, appliqué à la lecture externe ET au sous-ensemble des
 *    requêtes retenues (le décompte des pages et des impressions ne voit donc que la portée). `cannibalizationGscIdeas`
 *    accepte aussi la règle pour filtrer en mémoire (`matchesGscPage`), mêmes comparaisons. Sans restriction : aucun filtre ;
 *  - volume lu plafonné : les 500 requêtes les plus vues de la fenêtre (dans la portée) seulement ;
 *  - repli SANS ligne `GscRow` pour le site : mots-clés suivis dont plusieurs adresses du site se sont classées
 *    (`buildCannibalizationView`), source « ranks ». Les relevés ne donnent ni impressions ni parts : la priorité est
 *    moyenne à partir de 300 recherches mensuelles, sinon basse, jamais haute. Le choix « GscRow présente ou non » se fait
 *    sur toute la table du site (hors portée comprise) : un site dont les lignes sont toutes hors portée ne bascule pas sur
 *    le repli. Les relevés de positions ne sont pas filtrés par la portée.
 *
 * ── Portée et règles « striking-distance » / « low-ctr » ────────────────────────────────────────────────────────────
 *  - elles lisent les agrégats par requête via `getGscDimension`, qui applique déjà la portée du site (portée restreinte :
 *    lecture de GscRow filtrée, car GscQueryDay ne porte pas de page). La page principale d'une requête (`loadMainPages`)
 *    est lue dans GscRow avec la même règle de portée (`resolveScopeRule`, lue une seule fois, puis `gscPageScopeSql`) : c'est
 *    la page la plus vue DANS la portée, ou aucune si toutes les pages de la requête sont hors portée.
 *
 * ── Règle « serp-feature-gap » (type éléments de la page de résultats, source pages de résultats) ──────────────────
 *  - mots-clés SUIVIS du site, dernier relevé de chacun (appareil et lieu confondus), relevés de plus de 45 jours avant
 *    `now` ignorés ; mots-clés sans relevé ignorés ;
 *  - les éléments de `SERP_GAP_EXCLUDED_FEATURES` (encart IA, panneau de connaissances, carte locale) sont ignorés : le site ne
 *    peut pas les « détenir », ce n'est pas une action possible ;
 *  - un élément (`SERP_FEATURES`) est « manquant » sur un mot-clé s'il est présent sur la page de résultats sans être
 *    occupé par le site ; une candidate par élément manquant sur au moins 2 mots-clés ;
 *  - priorité haute si >= 10 mots-clés ou volume cumulé >= 2000, moyenne si >= 4 mots-clés, sinon basse ; triées par
 *    nombre de mots-clés puis volume cumulé décroissants ;
 *  - rationale : élément, nombre de mots-clés, 3 exemples au plus, volume cumulé (null si aucun volume connu).
 */
import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import {
  capCandidates,
  cleanRationale,
  cleanTitle,
  MAX_CANDIDATES_PER_RULE,
  type IdeaCandidate,
  type IdeaGenerator,
} from "@/lib/seo/actions/idea-candidate";
import { Prisma } from "@/generated/prisma/client";
import { shiftWindowsToDataEnd } from "@/lib/seo/data-end";
import { getGscBounds, getGscDimension, resolveScopeRule } from "@/lib/seo/gsc-queries";
import { GSC_LAG_DAYS, resolvePeriod, shiftDays, todayIso } from "@/lib/seo/period";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { buildCannibalizationView } from "@/lib/seo/rank-metrics";
import type { CannibalizationView } from "@/lib/seo/rank-metrics-types";
import { loadRankContext, loadRankDataset } from "@/lib/seo/rank-queries";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { preferredRowByQuery } from "@/lib/seo/keyword-place-key";
import { parseSerpFeatures, SERP_FEATURES, SERP_FEATURE_LABELS, type SerpFeature } from "@/lib/seo/rank-types";
import { gscPageScopeSql, matchesGscPage, type PageScopeRule } from "@/lib/seo/scope-filter";
import type { DateRange, IsoDate } from "@/lib/seo/types";

// ─────────────────────────────────────────────────────────────
// Seuils (une constante par seuil)
// ─────────────────────────────────────────────────────────────

/** Longueur de la fenêtre Search Console (jours complets). */
export const GSC_WINDOW_DAYS = 28;
/** Nombre maximal de requêtes lues dans les agrégats Search Console. */
export const GSC_QUERY_READ_LIMIT = 5000;

/** Distance de frappe : position moyenne minimale et maximale (incluses). */
export const STRIKING_MIN_POSITION = 4;
export const STRIKING_MAX_POSITION = 20;
export const STRIKING_MIN_IMPRESSIONS = 50;
/** Position visée pour estimer le gain de clics. */
export const STRIKING_TARGET_POSITION = 3;
export const STRIKING_HIGH_IMPRESSIONS = 500;
export const STRIKING_HIGH_MAX_POSITION = 10;
export const STRIKING_HIGH_GAIN = 100;
export const STRIKING_MEDIUM_IMPRESSIONS = 150;
export const STRIKING_MEDIUM_GAIN = 30;

/** CTR faible : part maximale (exclue) du CTR attendu, impressions minimales et position maximale. */
export const LOW_CTR_RATIO = 0.5;
export const LOW_CTR_MIN_IMPRESSIONS = 200;
export const LOW_CTR_MAX_POSITION = 20;
export const LOW_CTR_HIGH_MISSING_CLICKS = 50;
export const LOW_CTR_MEDIUM_MISSING_CLICKS = 15;

/** Cannibalisation (Search Console). */
export const CANNIBAL_MIN_PAGE_IMPRESSIONS = 10;
export const CANNIBAL_MIN_PAGE_SHARE = 0.2;
export const CANNIBAL_MIN_PAGES = 2;
export const CANNIBAL_MIN_QUERY_IMPRESSIONS = 100;
export const CANNIBAL_HIGH_IMPRESSIONS = 1000;
export const CANNIBAL_HIGH_PAGE_SHARE = 0.3;
export const CANNIBAL_MEDIUM_IMPRESSIONS = 300;
/** Nombre de requêtes les plus vues lues dans GscRow (plafond de volume). */
export const CANNIBAL_QUERY_READ_LIMIT = 500;
/** Cannibalisation (repli sur les relevés) : recherches mensuelles à partir desquelles la priorité est moyenne. */
export const CANNIBAL_RANKS_MEDIUM_VOLUME = 300;
/** Nombre maximal de pages détaillées dans la justification. */
export const CANNIBAL_MAX_LISTED_PAGES = 3;

/** Éléments de la page de résultats. */
export const SERP_GAP_MIN_KEYWORDS = 2;
export const SERP_GAP_HIGH_KEYWORDS = 10;
export const SERP_GAP_HIGH_VOLUME = 2000;
export const SERP_GAP_MEDIUM_KEYWORDS = 4;
export const SERP_GAP_MAX_EXAMPLES = 3;
/**
 * Éléments de la page de résultats que le site ne peut pas « détenir » (encart IA, panneau de connaissances, carte locale) :
 * jamais proposés par la règle « serp-feature-gap ».
 */
export const SERP_GAP_EXCLUDED_FEATURES: readonly SerpFeature[] = ["ai_overview", "knowledge_graph", "local_pack"];
/** Un relevé plus ancien que ce nombre de jours avant `now` n'est plus pris en compte. */
export const SERP_GAP_MAX_AGE_DAYS = 45;

// ─────────────────────────────────────────────────────────────
// Types d'entrée des fonctions pures
// ─────────────────────────────────────────────────────────────

/** Une requête Search Console agrégée sur la fenêtre. `ctr` est une fraction 0..1. */
export interface QueryStat {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** Une ligne (requête, page) de la table fine, agrégée sur la fenêtre. `positionSum` = Σ position × impressions. */
export interface QueryPageStat {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  positionSum: number;
}

/** Dernier relevé d'un mot-clé suivi. */
export interface SerpKeywordCheck {
  query: string;
  /** Lundi de la semaine du relevé (AAAA-MM-JJ). */
  weekStart: string;
  features: readonly SerpFeature[];
  ownFeatures: readonly SerpFeature[];
  volume: number | null;
}

/** Page principale d'une requête (celle qui reçoit le plus d'impressions), par requête. */
export type MainPages = ReadonlyMap<string, string>;

// ─────────────────────────────────────────────────────────────
// Outils
// ─────────────────────────────────────────────────────────────

const num1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1).replace(".", ",");
const safeCtr = (clicks: number, impressions: number): number => (impressions > 0 ? clicks / impressions : 0);
const pageOf = (pages: MainPages | undefined, query: string): string | null => pages?.get(query) ?? null;

// ─────────────────────────────────────────────────────────────
// Règle 1 : distance de frappe
// ─────────────────────────────────────────────────────────────

/** Clics gagnés si la requête passait en position 3 (jamais négatif). */
export function strikingGain(impressions: number, ctr: number): number {
  return Math.max(0, impressions * (ctrAt(STRIKING_TARGET_POSITION) - ctr));
}

export function strikingPriority(impressions: number, position: number, gain: number): IdeaCandidate["priority"] {
  if ((impressions >= STRIKING_HIGH_IMPRESSIONS && position <= STRIKING_HIGH_MAX_POSITION) || gain >= STRIKING_HIGH_GAIN) return "high";
  if (impressions >= STRIKING_MEDIUM_IMPRESSIONS || gain >= STRIKING_MEDIUM_GAIN) return "medium";
  return "low";
}

/** Requêtes en position 4 à 20 avec assez d'impressions, triées par gain estimé décroissant. */
export function strikingDistanceIdeas(stats: readonly QueryStat[], pages?: MainPages): IdeaCandidate[] {
  const rows = stats
    .filter(
      (s) =>
        s.query.trim() !== "" &&
        s.impressions >= STRIKING_MIN_IMPRESSIONS &&
        s.position >= STRIKING_MIN_POSITION &&
        s.position <= STRIKING_MAX_POSITION,
    )
    .map((s) => {
      const ctr = safeCtr(s.clicks, s.impressions);
      return { s, ctr, gain: strikingGain(s.impressions, ctr) };
    })
    .sort((a, b) => b.gain - a.gain || b.s.impressions - a.s.impressions || a.s.query.localeCompare(b.s.query, "fr"));
  const out = rows.map(({ s, ctr, gain }): IdeaCandidate => ({
    type: "strategy",
    source: "gsc",
    rule: "striking-distance",
    subject: s.query,
    page: pageOf(pages, s.query),
    keyword: s.query,
    title: cleanTitle(`Faire monter « ${s.query} » vers le top 3 (position moyenne ${num1(s.position)})`),
    rationale: cleanRationale({
      position_moyenne: s.position,
      impressions: s.impressions,
      clics: s.clicks,
      ctr_pct: ctr * 100,
      gain_clics_estime: gain,
      position_visee: STRIKING_TARGET_POSITION,
      periode_jours: GSC_WINDOW_DAYS,
    }),
    priority: strikingPriority(s.impressions, s.position, gain),
  }));
  return capCandidates(out, MAX_CANDIDATES_PER_RULE);
}

// ─────────────────────────────────────────────────────────────
// Règle 2 : CTR faible
// ─────────────────────────────────────────────────────────────

export function lowCtrPriority(missingClicks: number): IdeaCandidate["priority"] {
  if (missingClicks >= LOW_CTR_HIGH_MISSING_CLICKS) return "high";
  if (missingClicks >= LOW_CTR_MEDIUM_MISSING_CLICKS) return "medium";
  return "low";
}

/** Requêtes dont le CTR est sous 50 % du CTR attendu pour leur position, triées par clics manquants décroissants. */
export function lowCtrIdeas(stats: readonly QueryStat[], pages?: MainPages): IdeaCandidate[] {
  const rows = stats
    .filter((s) => s.query.trim() !== "" && s.impressions >= LOW_CTR_MIN_IMPRESSIONS && s.position <= LOW_CTR_MAX_POSITION)
    .map((s) => {
      const ctr = safeCtr(s.clicks, s.impressions);
      const expected = ctrAt(s.position);
      return { s, ctr, expected, missing: s.impressions * expected - s.clicks };
    })
    .filter((r) => r.expected > 0 && r.ctr < LOW_CTR_RATIO * r.expected && r.missing > 0)
    .sort((a, b) => b.missing - a.missing || b.s.impressions - a.s.impressions || a.s.query.localeCompare(b.s.query, "fr"));
  const out = rows.map(({ s, ctr, expected, missing }): IdeaCandidate => ({
    type: "strategy",
    source: "gsc",
    rule: "low-ctr",
    subject: s.query,
    page: pageOf(pages, s.query),
    keyword: s.query,
    title: cleanTitle(`Améliorer le titre et la description de la page qui répond à « ${s.query} »`),
    rationale: cleanRationale({
      position_moyenne: s.position,
      impressions: s.impressions,
      clics: s.clicks,
      ctr_pct: ctr * 100,
      ctr_attendu_pct: expected * 100,
      ratio_pct: (ctr / expected) * 100,
      clics_manquants: missing,
      periode_jours: GSC_WINDOW_DAYS,
    }),
    priority: lowCtrPriority(missing),
  }));
  return capCandidates(out, MAX_CANDIDATES_PER_RULE);
}

// ─────────────────────────────────────────────────────────────
// Règle 3 : cannibalisation
// ─────────────────────────────────────────────────────────────

/**
 * Cannibalisation depuis la table fine (requête × page), triée par impressions décroissantes. `scope` : règle de portée du site
 * (null = propriété entière) ; les pages hors portée sont ignorées.
 */
export function cannibalizationGscIdeas(rows: readonly QueryPageStat[], scope: PageScopeRule | null = null): IdeaCandidate[] {
  const byQuery = new Map<string, QueryPageStat[]>();
  for (const r of rows) {
    if (r.query.trim() === "" || r.page.trim() === "" || r.impressions <= 0) continue;
    if (scope && !matchesGscPage(r.page, scope)) continue; // page hors portée : ne compte ni dans les parts ni dans le total
    const list = byQuery.get(r.query);
    if (list) list.push(r);
    else byQuery.set(r.query, [r]);
  }
  const found: { query: string; total: number; shares: { page: string; share: number; impressions: number }[]; position: number; high: boolean }[] = [];
  for (const [query, list] of byQuery) {
    const total = list.reduce((a, r) => a + r.impressions, 0);
    if (total < CANNIBAL_MIN_QUERY_IMPRESSIONS) continue;
    const significant = list
      .map((r) => ({ page: r.page, impressions: r.impressions, share: r.impressions / total }))
      .filter((p) => p.impressions >= CANNIBAL_MIN_PAGE_IMPRESSIONS && p.share >= CANNIBAL_MIN_PAGE_SHARE)
      .sort((a, b) => b.impressions - a.impressions || a.page.localeCompare(b.page));
    if (significant.length < CANNIBAL_MIN_PAGES) continue;
    const positionSum = list.reduce((a, r) => a + r.positionSum, 0);
    found.push({
      query,
      total,
      shares: significant,
      position: positionSum / total,
      high: total >= CANNIBAL_HIGH_IMPRESSIONS && significant[0].share >= CANNIBAL_HIGH_PAGE_SHARE && significant[1].share >= CANNIBAL_HIGH_PAGE_SHARE,
    });
  }
  found.sort((a, b) => b.total - a.total || a.query.localeCompare(b.query, "fr"));
  const out = found.map((f): IdeaCandidate => {
    const listed = f.shares.slice(0, CANNIBAL_MAX_LISTED_PAGES);
    const rationale: Record<string, string | number | null> = {
      pages: f.shares.length,
      impressions: f.total,
      position_moyenne: f.position,
    };
    listed.forEach((p, i) => {
      rationale[`page_${i + 1}`] = `${p.page} (${Math.round(p.share * 100)} % des impressions)`;
    });
    rationale.periode_jours = GSC_WINDOW_DAYS;
    return {
      type: "strategy",
      source: "gsc",
      rule: "cannibalization",
      subject: f.query,
      page: listed[0].page,
      keyword: f.query,
      title: cleanTitle(`Départager les ${f.shares.length} pages qui se disputent « ${f.query} »`),
      rationale: cleanRationale(rationale),
      priority: f.high ? "high" : f.total >= CANNIBAL_MEDIUM_IMPRESSIONS ? "medium" : "low",
    };
  });
  return capCandidates(out, MAX_CANDIDATES_PER_RULE);
}

/** Repli sans Search Console fin : mots-clés suivis dont plusieurs adresses du site se sont classées. */
export function cannibalizationRanksIdeas(view: CannibalizationView): IdeaCandidate[] {
  const out = view.cannibalized
    .filter((k) => k.urls.length >= CANNIBAL_MIN_PAGES)
    .map((k): IdeaCandidate => {
      const rationale: Record<string, string | number | null> = {
        pages: k.urls.length,
        recherches_mensuelles: k.volume,
        position_actuelle: k.position,
      };
      k.urls.slice(0, CANNIBAL_MAX_LISTED_PAGES).forEach((u, i) => {
        rationale[`page_${i + 1}`] = `${u.url} (meilleure position ${u.bestPosition})`;
      });
      const current = k.urls.find((u) => u.current) ?? k.urls[0];
      return {
        type: "strategy",
        source: "ranks",
        rule: "cannibalization",
        subject: k.query,
        page: k.targetPage ?? current.url,
        keyword: k.query,
        title: cleanTitle(`Départager les ${k.urls.length} pages qui se classent sur « ${k.query} »`),
        rationale: cleanRationale(rationale),
        priority: (k.volume ?? 0) >= CANNIBAL_RANKS_MEDIUM_VOLUME ? "medium" : "low",
      };
    });
  return capCandidates(out, MAX_CANDIDATES_PER_RULE);
}

// ─────────────────────────────────────────────────────────────
// Règle 4 : éléments de la page de résultats manquants
// ─────────────────────────────────────────────────────────────

export function serpGapPriority(keywords: number, volume: number): IdeaCandidate["priority"] {
  if (keywords >= SERP_GAP_HIGH_KEYWORDS || volume >= SERP_GAP_HIGH_VOLUME) return "high";
  if (keywords >= SERP_GAP_MEDIUM_KEYWORDS) return "medium";
  return "low";
}

/** Éléments présents sur la page de résultats mais jamais occupés par le site, regroupés par élément. */
export function serpFeatureGapIdeas(checks: readonly SerpKeywordCheck[], now: Date): IdeaCandidate[] {
  const oldest = shiftDays(todayIso(now), -SERP_GAP_MAX_AGE_DAYS);
  const fresh = checks.filter((c) => c.weekStart >= oldest);
  const found: { feature: SerpFeature; keywords: SerpKeywordCheck[]; volume: number; knownVolume: boolean }[] = [];
  for (const feature of SERP_FEATURES) {
    if (SERP_GAP_EXCLUDED_FEATURES.includes(feature)) continue;
    const missing = fresh.filter((c) => c.features.includes(feature) && !c.ownFeatures.includes(feature));
    if (missing.length < SERP_GAP_MIN_KEYWORDS) continue;
    const volumes = missing.map((c) => c.volume).filter((v): v is number => v !== null && Number.isFinite(v));
    found.push({
      feature,
      keywords: [...missing].sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1) || a.query.localeCompare(b.query, "fr")),
      volume: volumes.reduce((a, v) => a + v, 0),
      knownVolume: volumes.length > 0,
    });
  }
  found.sort((a, b) => b.keywords.length - a.keywords.length || b.volume - a.volume);
  const out = found.map((f): IdeaCandidate => {
    const label = SERP_FEATURE_LABELS[f.feature];
    const examples = f.keywords.slice(0, SERP_GAP_MAX_EXAMPLES).map((k) => k.query);
    return {
      type: "serp_features",
      source: "serp",
      rule: "serp-feature-gap",
      subject: f.feature,
      page: null,
      keyword: null,
      title: cleanTitle(`Viser l'élément « ${label} » sur ${f.keywords.length} mots-clés suivis où votre site ne l'occupe pas`),
      rationale: cleanRationale({
        element: label,
        mots_cles: f.keywords.length,
        exemples: examples.join(", "),
        volume_cumule: f.knownVolume ? f.volume : null,
      }),
      priority: serpGapPriority(f.keywords.length, f.volume),
    };
  });
  return capCandidates(out, MAX_CANDIDATES_PER_RULE);
}

// ─────────────────────────────────────────────────────────────
// Chargeurs (Prisma)
// ─────────────────────────────────────────────────────────────

/**
 * Fenêtre des 28 derniers jours complets (fin théorique = aujourd'hui − GSC_LAG_DAYS). `latest` (facultatif) : dernier jour
 * réellement importé (GscDay « tous appareils »). Google livre avec 2 à 3 jours de retard : si `latest` précède la fin théorique de
 * 1 à `DATA_END_STALE_DAYS` jours, la fenêtre recule d'autant (toujours 28 jours, aucun jour non livré lu comme un zéro). Sans
 * `latest`, avec des données à jour, ou avec des données arrêtées depuis plus longtemps : fenêtre théorique, inchangée.
 */
export function gscWindow(now: Date, latest?: IsoDate | null): DateRange {
  const nominal = resolvePeriod({ key: "28d", compare: false, today: todayIso(now), lagDays: GSC_LAG_DAYS }).current;
  return shiftWindowsToDataEnd(nominal, null, latest).current;
}

async function loadQueryStats(siteId: string, window: DateRange): Promise<QueryStat[]> {
  const period = resolvePeriod({ key: "28d", compare: false, today: window.to }); // exactement `window` (28 jours finissant à window.to)
  const res = await getGscDimension(siteId, period, "query", { limit: GSC_QUERY_READ_LIMIT });
  return res.rows.map((r) => ({ query: r.key, clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}

/**
 * Page qui reçoit le plus d'impressions pour chacune des requêtes données (table fine ; vide si le site n'en a pas).
 * `rule` : portée du site (chargée une fois par l'appelant) ; seules les pages dans la portée sont considérées.
 */
async function loadMainPages(siteId: string, window: DateRange, queries: readonly string[], rule: PageScopeRule | null): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (queries.length === 0) return out;
  const scopeSql = rule ? Prisma.sql` AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty;
  const groups = await prisma.$queryRaw<{ query: string; page: string; impressions: bigint | number | null }[]>`
    SELECT "query" AS query, "page" AS page, SUM("impressions") AS impressions
    FROM "GscRow"
    WHERE "siteId" = ${siteId} AND "date" >= ${window.from} AND "date" <= ${window.to}${scopeSql}
      AND "query" IN (${Prisma.join([...queries])})
    GROUP BY "query", "page"`;
  const best = new Map<string, number>();
  for (const g of groups) {
    const imp = Number(g.impressions ?? 0);
    const prev = best.get(g.query);
    if (prev === undefined || imp > prev || (imp === prev && g.page < (out.get(g.query) ?? ""))) {
      best.set(g.query, imp);
      out.set(g.query, g.page);
    }
  }
  return out;
}

/** Distance de frappe et CTR faible : une seule lecture des requêtes, puis une lecture des pages principales. */
async function loadQueryIdeas(siteId: string, window: DateRange): Promise<IdeaCandidate[]> {
  const stats = await loadQueryStats(siteId, window);
  if (stats.length === 0) return [];
  const rule = await resolveScopeRule(siteId, undefined); // une seule lecture de la portée
  const first = [...strikingDistanceIdeas(stats), ...lowCtrIdeas(stats)];
  const pages = await loadMainPages(
    siteId,
    window,
    first.map((c) => c.subject),
    rule,
  );
  return [...strikingDistanceIdeas(stats, pages), ...lowCtrIdeas(stats, pages)];
}

interface QueryPageRow {
  query: string;
  page: string;
  clicks: bigint | number | null;
  impressions: bigint | number | null;
  pw: number | null;
}

async function loadCannibalizationIdeas(siteId: string, now: Date, w: DateRange): Promise<IdeaCandidate[]> {
  const any = await prisma.gscRow.findFirst({ where: { siteId, date: { gte: w.from, lte: w.to } }, select: { id: true } });
  if (any) {
    const rule = await resolveScopeRule(siteId, undefined);
    const scopeSql = rule ? Prisma.sql` AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty;
    const rows = await prisma.$queryRaw<QueryPageRow[]>`
      SELECT "query" AS query, "page" AS page, SUM("clicks") AS clicks, SUM("impressions") AS impressions,
        SUM("position" * "impressions") AS pw
      FROM "GscRow"
      WHERE "siteId" = ${siteId} AND "date" >= ${w.from} AND "date" <= ${w.to}${scopeSql}
        AND "query" IN (
          SELECT "query" FROM "GscRow"
          WHERE "siteId" = ${siteId} AND "date" >= ${w.from} AND "date" <= ${w.to}${scopeSql}
          GROUP BY "query"
          HAVING COUNT(DISTINCT "page") >= ${CANNIBAL_MIN_PAGES} AND SUM("impressions") >= ${CANNIBAL_MIN_QUERY_IMPRESSIONS}
          ORDER BY SUM("impressions") DESC, "query" ASC
          LIMIT ${CANNIBAL_QUERY_READ_LIMIT}
        )
      GROUP BY "query", "page"`;
    return cannibalizationGscIdeas(
      rows.map((r) => ({
        query: r.query,
        page: r.page,
        clicks: Number(r.clicks ?? 0),
        impressions: Number(r.impressions ?? 0),
        positionSum: Number(r.pw ?? 0),
      })),
      rule,
    );
  }
  // Repli : relevés de positions (réglages par défaut des écrans Positions).
  const ctx = await loadRankContext(siteId, {}, now);
  if (!ctx || ctx.empty === "no-keywords" || ctx.latestWeekAny === null) return [];
  return cannibalizationRanksIdeas(buildCannibalizationView(await loadRankDataset(ctx)));
}

async function loadSerpFeatureGapIdeas(siteId: string, now: Date): Promise<IdeaCandidate[]> {
  const oldest = shiftDays(todayIso(now), -SERP_GAP_MAX_AGE_DAYS);
  const [site, keywordRows] = await Promise.all([
    prisma.site.findUnique({ where: { id: siteId }, select: { country: true } }),
    prisma.seoKeyword.findMany({
      where: { seoSiteId: siteId, status: "TRACKED" },
      select: { id: true, query: true, status: true, locationCode: true, createdAt: true },
    }),
  ]);
  // Une idée par requête : une requête suivie dans plusieurs lieux est lue au lieu du site (à défaut la ligne la plus ancienne).
  const keywords = [...preferredRowByQuery(keywordRows, site ? (locationCodeForCountry(site.country) ?? null) : null).values()];
  if (keywords.length === 0) return [];
  const byId = new Map(keywords.map((k) => [k.id, k.query]));
  const rows = await prisma.seoRankCheck.findMany({
    where: { siteId, weekStart: { gte: oldest }, ...READABLE_CHECK },
    select: { id: true, keywordId: true, weekStart: true, checkedAt: true, features: true, ownFeatures: true, locationCode: true, languageCode: true },
    orderBy: [{ weekStart: "desc" }, { checkedAt: "desc" }, { id: "desc" }],
  });
  // Dernier relevé de chaque mot-clé suivi (premier rencontré dans l'ordre décroissant).
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (byId.has(r.keywordId) && !latest.has(r.keywordId)) latest.set(r.keywordId, r);
  if (latest.size === 0) return [];
  const metrics = await prisma.seoKeywordMetric.findMany({
    where: { query: { in: [...new Set([...latest.keys()].map((id) => byId.get(id) as string))] } },
    select: { query: true, locationCode: true, languageCode: true, volume: true },
  });
  const volumeOf = new Map(metrics.map((m) => [`${m.query}\u0000${m.locationCode}\u0000${m.languageCode}`, m.volume]));
  const checks: SerpKeywordCheck[] = [...latest.values()].map((r) => {
    const query = byId.get(r.keywordId) as string;
    return {
      query,
      weekStart: r.weekStart,
      features: parseSerpFeatures(r.features),
      ownFeatures: parseSerpFeatures(r.ownFeatures),
      volume: volumeOf.get(`${query}\u0000${r.locationCode}\u0000${r.languageCode}`) ?? null,
    };
  });
  return serpFeatureGapIdeas(checks, now);
}

/**
 * Générateur du volet « Search Console, positions, page de résultats » pour un site. Un site sans donnée donne []. Une vraie
 * erreur (base illisible) n'est pas avalée : l'orchestrateur conserve alors les idées existantes du volet.
 */
export const generateSearchIdeas: IdeaGenerator = async (siteId, now) => {
  // Une seule fenêtre pour les trois lectures Search Console, finissant au dernier jour livré par Google (voir `gscWindow`).
  const window = gscWindow(now, (await getGscBounds(siteId)).latest);
  const queryIdeas = await loadQueryIdeas(siteId, window);
  const cannibalization = await loadCannibalizationIdeas(siteId, now, window);
  const serp = await loadSerpFeatureGapIdeas(siteId, now);
  return [...queryIdeas, ...cannibalization, ...serp];
};
