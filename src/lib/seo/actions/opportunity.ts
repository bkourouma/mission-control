/**
 * Score d'opportunité d'une idée du plan d'actions SEO. PUR : aucun import de Prisma ni de Node (utilisable côté serveur
 * et navigateur).
 *
 *   score = gain de clics par mois × valeur d'un résultat ÷ effort            (arrondi à 0,1 ; jamais négatif ni NaN)
 *
 * 1. Gain de clics par mois : estimé à partir des chiffres déjà présents dans la justification de l'idée (`rationale`), règle
 *    par règle (voir `estimateGainClicks`). Les chiffres Search Console et GA4 portent sur `periode_jours` jours (28 par
 *    défaut) : ils sont ramenés à 30 jours. La courbe de CTR est celle du site (`SeoCtrCurve`, appareil « all ») quand elle est
 *    lisible, sinon `DEFAULT_CTR_CURVE` (la courbe moyenne du marché de `rank-ctr.ts`, source unique de l'application).
 *    - striking-distance : impressions × (CTR à la position visée − CTR actuel), position visée = 3 par défaut ;
 *    - low-ctr : impressions × (CTR attendu à la position moyenne − CTR actuel) ;
 *    - cannibalization : impressions × (CTR deux positions plus haut − CTR à la position moyenne) ;
 *    - serp-feature-gap : volume cumulé × 2 % (part prudente de clics captée par l'élément) ; volume inconnu : non estimable ;
 *    - tracked-keyword-without-document : volume mensuel × (CTR à la cible − CTR actuel), cible par paliers sur la position arrondie
 *      (`trackedKeywordTargetPosition` : 10 si inconnue ou hors 1 à 10, 3 de 4 à 10, 1 de 2 à 3, aucun gain en 1) ; volume inconnu : non estimable ;
 *    - low-engagement : sessions × la moitié de l'écart entre le taux de conversion du site et celui de la page ;
 *    - règles d'audit technique, liens internes, qualité de contenu et sujets manquants : la justification ne porte aucun
 *      chiffre de trafic, le gain est fixé à 0 (score 0) plutôt qu'inventé ;
 *    - règle inconnue, ou chiffre indispensable absent : gain et score `null` (« non calculé »).
 * 2. Valeur d'un résultat : `valuePerResult` de l'objectif métier actif dont la page correspond à celle de l'idée (le plus
 *    précis l'emporte), sinon la moyenne des objectifs actifs du site qui ont une valeur, sinon 1 (valeur « par défaut »).
 * 3. Effort : petit 1, moyen 2, grand 4 (`EFFORT_BY_RULE`, moyen quand la règle est inconnue). Exception : un mot-clé suivi sans
 *    document (« tracked-keyword-without-document ») demande un effort moyen quand il a une page cible (optimiser une page
 *    existante) et grand sans page (créer un contenu).
 */
import { ctrAt, ctrFromCurve, isValidCurvePoints } from "@/lib/seo/rank-ctr";
import type { IdeaRationale, OpportunityBreakdown, OpportunityEffort } from "@/lib/seo/actions/types";

/** Courbe de CTR par défaut : positions 1 à 20 (indice 0 = position 1), tirée de la courbe de marché de `rank-ctr.ts`. */
export const DEFAULT_CTR_CURVE: readonly number[] = Array.from({ length: 20 }, (_, i) => ctrAt(i + 1));

export const CTR_CURVE_LENGTH = 20;
/** Jours de la fenêtre des chiffres quand la justification n'en indique pas. */
export const DEFAULT_WINDOW_DAYS = 28;
/** Jours d'un mois de référence. */
export const MONTH_DAYS = 30;
/** Position visée par défaut pour une idée de « distance de frappe ». */
export const STRIKING_DEFAULT_TARGET_POSITION = 3;
/** Cannibalisation : nombre de positions gagnées en regroupant les pages. */
export const CANNIBALIZATION_POSITIONS_GAINED = 2;
/** Élément de la page de résultats : part des recherches cumulées qui deviennent des clics. */
export const SERP_FEATURE_CLICK_SHARE = 0.02;
/** Mot-clé suivi sans contenu : position raisonnable visée par une première page (position inconnue ou au-delà de la page 1). */
export const NEW_CONTENT_TARGET_POSITION = 10;
/** Mot-clé suivi déjà dans les 10 premiers résultats : on vise le top 3. */
export const TOP3_TARGET_POSITION = 3;
/** Mot-clé suivi déjà dans le top 3 : on vise la première position. */
export const FIRST_POSITION = 1;

/** Cible d'un mot-clé suivi (position arrondie) : inconnue, < 1 ou ≥ 11 → 10 ; 4 à 10 → 3 ; 2 à 3 → 1 ; 1 → null (aucun gain). */
export function trackedKeywordTargetPosition(position: number | null): number | null {
  if (position === null || !Number.isFinite(position)) return NEW_CONTENT_TARGET_POSITION;
  const p = Math.round(position);
  if (p < FIRST_POSITION || p > NEW_CONTENT_TARGET_POSITION) return NEW_CONTENT_TARGET_POSITION;
  if (p > TOP3_TARGET_POSITION) return TOP3_TARGET_POSITION;
  return p >= 2 ? FIRST_POSITION : null;
}
/** Faible engagement : part de l'écart de conversion avec le site qui peut être rattrapée. */
export const ENGAGEMENT_GAP_SHARE = 0.5;
/** Valeur d'un résultat quand le site n'a aucun objectif métier valorisé. */
export const DEFAULT_VALUE_PER_RESULT = 1;

export const EFFORT_DIVISORS: Record<OpportunityEffort, number> = { small: 1, medium: 2, large: 4 };
export const EFFORT_LABELS: Record<OpportunityEffort, string> = { small: "petit", medium: "moyen", large: "grand" };

/**
 * Effort par règle de calcul (identifiant stable de `IdeaCandidate.rule`).
 *  - petit : modifier une balise ou corriger des liens précis ;
 *  - moyen : enrichir ou départager des pages, maillage interne, contrôle d'audit ;
 *  - grand : créer une page ou viser un élément de la page de résultats.
 */
export const EFFORT_BY_RULE: Readonly<Record<string, OpportunityEffort>> = {
  "low-ctr": "small",
  "broken-internal-links": "small",
  "striking-distance": "medium",
  cannibalization: "medium",
  "low-engagement": "medium",
  "low-content-score": "medium",
  "missing-topics": "medium",
  "audit-issue": "medium",
  "orphan-pages": "medium",
  "weakly-linked": "medium",
  "serp-feature-gap": "large",
  "tracked-keyword-without-document": "large",
};
export const DEFAULT_EFFORT: OpportunityEffort = "medium";

/** Règle dont l'effort dépend de la présence d'une page : avec page, optimiser (moyen) ; sans page, créer (grand). */
const RULE_WITH_PAGE_DEPENDENT_EFFORT = "tracked-keyword-without-document";

export function effortOf(rule: string | null, page: string | null = null): OpportunityEffort {
  if (rule === RULE_WITH_PAGE_DEPENDENT_EFFORT && page !== null && page.trim() !== "") return "medium";
  return rule !== null && Object.prototype.hasOwnProperty.call(EFFORT_BY_RULE, rule) ? EFFORT_BY_RULE[rule] : DEFAULT_EFFORT;
}

/** Règles dont la justification ne porte aucun chiffre de trafic : gain fixé à 0. */
export const NO_TRAFFIC_RULES: readonly string[] = [
  "audit-issue",
  "orphan-pages",
  "weakly-linked",
  "broken-internal-links",
  "low-content-score",
  "missing-topics",
];

// ─────────────────────────────────────────────────────────────
// Entrées
// ─────────────────────────────────────────────────────────────

/** Objectif métier tel que lu en base (champs utiles seulement). */
export interface OpportunityGoal {
  enabled: boolean;
  valuePerResult: number | null;
  currency: string | null;
  pagePath: string | null;
}

/** Ce qui est lu une seule fois par site : objectifs actifs et courbe de CTR (null = courbe par défaut). */
export interface OpportunityContext {
  goals: readonly OpportunityGoal[];
  curve: readonly number[] | null;
}
export const EMPTY_OPPORTUNITY_CONTEXT: OpportunityContext = { goals: [], curve: null };

export interface OpportunityInput {
  /** Règle de calcul de l'idée (« striking-distance »…), null si inconnue. */
  rule: string | null;
  page: string | null;
  rationale: IdeaRationale;
}

/** Règle encodée dans la clé de dédoublonnage `idea:<site>:<règle>:<objet>` ; null pour toute autre clé. */
export function ruleOfDedupKey(dedupKey: string | null | undefined): string | null {
  if (!dedupKey) return null;
  const parts = dedupKey.split(":");
  return parts.length >= 4 && parts[0] === "idea" && parts[2] !== "" ? parts[2] : null;
}

// ─────────────────────────────────────────────────────────────
// Courbe de CTR
// ─────────────────────────────────────────────────────────────

/** Lit `SeoCtrCurve.points` : 20 nombres entre 0 et 1, sinon null (jamais d'exception). */
export function parseCtrCurve(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length < CTR_CURVE_LENGTH) return null;
    // Plus de 20 points : seuls les 20 premiers servent (comportement des Actions, plus tolérant que `isValidCurvePoints`).
    const points: unknown[] = parsed.slice(0, CTR_CURVE_LENGTH);
    return isValidCurvePoints(points) ? points : null;
  } catch {
    return null;
  }
}

/**
 * CTR à une position (arrondie) : courbe du site pour 1 à 20, courbe de marché au-delà, 0 hors bornes.
 *
 * 1 à 20 : lu par `ctrFromCurve` de `rank-ctr.ts` (équivalent). Au-delà de 20, on garde `ctrAt` NON plafonné : `ctrFromCurve`
 * plafonnerait à la valeur du point 20 du site, ce qui changerait les gains des Actions (positions 21 et plus).
 * Une courbe de 20 points ou plus mais invalide (valeur hors de 0 à 1) reste lue telle quelle, comme avant ; elle ne vient pas de
 * `parseCtrCurve`, qui la refuse.
 */
export function ctrAtPosition(curve: readonly number[] | null, position: number): number {
  if (!Number.isFinite(position)) return 0;
  const p = Math.round(position);
  if (p < 1) return 0;
  if (p > CTR_CURVE_LENGTH) return ctrAt(p);
  const c = curve && curve.length >= CTR_CURVE_LENGTH ? curve : DEFAULT_CTR_CURVE;
  const points = c.slice(0, CTR_CURVE_LENGTH);
  return isValidCurvePoints(points) ? ctrFromCurve(points)(p) : c[p - 1];
}

// ─────────────────────────────────────────────────────────────
// Gain de clics
// ─────────────────────────────────────────────────────────────

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Facteur qui ramène des chiffres sur `periode_jours` jours à un mois de 30 jours. */
function monthlyFactor(r: IdeaRationale): number {
  const days = num(r.periode_jours);
  return MONTH_DAYS / (days !== null && days > 0 ? days : DEFAULT_WINDOW_DAYS);
}

/** CTR actuel : clics ÷ impressions, sinon `ctr_pct` ÷ 100. */
function currentCtr(r: IdeaRationale, impressions: number): number {
  const clicks = num(r.clics);
  if (clicks !== null && impressions > 0) return Math.min(1, Math.max(0, clicks / impressions));
  const pct = num(r.ctr_pct);
  return pct !== null ? Math.min(1, Math.max(0, pct / 100)) : 0;
}

/** Gain de clics par mois (≥ 0), 0 quand la règle n'a pas de chiffre de trafic, null quand il est non estimable. */
export function estimateGainClicks(rule: string | null, rationale: IdeaRationale, curve: readonly number[] | null): number | null {
  if (rule === null) return null;
  if (NO_TRAFFIC_RULES.includes(rule)) return 0;
  const r = rationale;
  const impressions = num(r.impressions);
  const position = num(r.position_moyenne);
  let gain: number | null = null;
  switch (rule) {
    case "striking-distance": {
      if (impressions === null) return null;
      const target = num(r.position_visee) ?? STRIKING_DEFAULT_TARGET_POSITION;
      gain = impressions * (ctrAtPosition(curve, target) - currentCtr(r, impressions)) * monthlyFactor(r);
      break;
    }
    case "low-ctr": {
      if (impressions === null) return null;
      const expectedPct = num(r.ctr_attendu_pct);
      const expected = position !== null ? ctrAtPosition(curve, position) : expectedPct !== null ? expectedPct / 100 : null;
      if (expected === null) return null;
      gain = impressions * (expected - currentCtr(r, impressions)) * monthlyFactor(r);
      break;
    }
    case "cannibalization": {
      if (impressions === null || position === null) return null;
      const better = Math.max(1, Math.round(position) - CANNIBALIZATION_POSITIONS_GAINED);
      gain = impressions * (ctrAtPosition(curve, better) - ctrAtPosition(curve, position)) * monthlyFactor(r);
      break;
    }
    case "serp-feature-gap": {
      const volume = num(r.volume_cumule);
      if (volume === null) return null;
      gain = volume * SERP_FEATURE_CLICK_SHARE;
      break;
    }
    case "tracked-keyword-without-document": {
      const volume = num(r.volume_mensuel);
      if (volume === null) return null;
      const now = num(r.position_actuelle);
      const target = trackedKeywordTargetPosition(now);
      gain = target === null ? 0 : volume * (ctrAtPosition(curve, target) - (now === null ? 0 : ctrAtPosition(curve, now)));
      break;
    }
    case "low-engagement": {
      const sessions = num(r.sessions);
      const page = num(r.taux_conversion_page_pct);
      const site = num(r.taux_conversion_site_pct);
      if (sessions === null || page === null || site === null) return null;
      gain = sessions * ((site - page) / 100) * ENGAGEMENT_GAP_SHARE * monthlyFactor(r);
      break;
    }
    default:
      return null;
  }
  return Number.isFinite(gain) && gain > 0 ? gain : 0;
}

// ─────────────────────────────────────────────────────────────
// Valeur d'un résultat
// ─────────────────────────────────────────────────────────────

/** Chemin d'une page pour comparer : sans domaine, sans paramètres ni ancre, en minuscules, sans « / » final (sauf la racine). */
export function normalizePagePath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim();
  if (s === "") return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "");
  s = s.split(/[?#]/)[0] ?? "";
  if (s === "") return "/";
  if (!s.startsWith("/")) s = `/${s}`;
  s = s.toLowerCase();
  return s.length > 1 ? s.replace(/\/+$/, "") || "/" : s;
}

/** Vrai si le chemin de l'objectif est la page, ou un de ses dossiers parents (la racine ne couvre que la racine). */
function goalCoversPage(goalPath: string, pagePath: string): boolean {
  return goalPath === pagePath || (goalPath !== "/" && pagePath.startsWith(`${goalPath}/`));
}

function usable(g: OpportunityGoal): g is OpportunityGoal & { valuePerResult: number } {
  return g.enabled && typeof g.valuePerResult === "number" && Number.isFinite(g.valuePerResult) && g.valuePerResult > 0;
}

function sameCurrency(goals: readonly OpportunityGoal[]): string | null {
  const set = new Set(goals.map((g) => g.currency?.trim() || null));
  return set.size === 1 ? ([...set][0] ?? null) : null;
}

/** Valeur d'un résultat pour une page : objectif de la page, sinon moyenne des objectifs actifs valorisés, sinon 1. */
export function resolveValuePerResult(
  page: string | null,
  goals: readonly OpportunityGoal[],
): { value: number; source: "goal" | "default"; currency: string | null } {
  const valued = goals.filter(usable);
  const pagePath = normalizePagePath(page);
  if (pagePath !== null) {
    let best: { g: (typeof valued)[number]; len: number } | null = null;
    for (const g of valued) {
      const gp = normalizePagePath(g.pagePath);
      if (gp !== null && goalCoversPage(gp, pagePath) && (best === null || gp.length > best.len)) best = { g, len: gp.length };
    }
    if (best) return { value: best.g.valuePerResult, source: "goal", currency: best.g.currency?.trim() || null };
  }
  if (valued.length > 0) {
    const mean = valued.reduce((s, g) => s + g.valuePerResult, 0) / valued.length;
    return { value: mean, source: "goal", currency: sameCurrency(valued) };
  }
  return { value: DEFAULT_VALUE_PER_RESULT, source: "default", currency: null };
}

// ─────────────────────────────────────────────────────────────
// Score
// ─────────────────────────────────────────────────────────────

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Score d'opportunité et sa décomposition. `score` est null quand le gain n'est pas estimable. */
export function computeOpportunity(input: OpportunityInput, ctx: OpportunityContext = EMPTY_OPPORTUNITY_CONTEXT): OpportunityBreakdown {
  const effort = effortOf(input.rule, input.page);
  const effortDivisor = EFFORT_DIVISORS[effort];
  const value = resolveValuePerResult(input.page, ctx.goals);
  const rawGain = estimateGainClicks(input.rule, input.rationale, ctx.curve);
  // Un gain réel positif que l'arrondi ramènerait à 0 reste tel quel : la carte ne doit pas dire « atteint déjà ».
  const gainClicks = rawGain === null ? null : rawGain > 0 && round1(rawGain) === 0 ? rawGain : round1(rawGain);
  const raw = rawGain === null ? null : (rawGain * value.value) / effortDivisor;
  const score = raw === null || !Number.isFinite(raw) ? null : round1(Math.max(0, raw));
  return {
    score,
    gainClicks,
    valuePerResult: value.value,
    valueSource: value.source,
    currency: value.currency,
    effort,
    effortDivisor,
  };
}
