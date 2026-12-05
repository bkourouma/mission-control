/**
 * Bilan « Ce qui a marché » : effet mesuré des actions appliquées (logique pure, sans Prisma ni Node, utilisable côté client).
 *
 * Entrée : les lignes `SeoOutcome` d'une recommandation (horizon 0 = référence avant action, puis 7, 28 et 56 jours),
 * dont `assessment` est le JSON produit par `assessOutcome` (effets.ts, non modifié ici).
 *
 * RÈGLE DE VERDICT (prudente, par action) :
 *  1. On retient l'horizon le plus long dont la mesure est exploitable (état BENEFIT, NO_OBSERVED_EFFECT ou DEGRADATION).
 *     Une mesure « données insuffisantes », illisible ou pas encore faite n'est jamais exploitable.
 *  2. Aucun horizon exploitable, ou seulement J+7 → « Trop tôt pour le dire » (une semaine ne suffit jamais à conclure).
 *  3. J+28 ou J+56 exploitable :
 *     - BENEFIT : « Effet positif probable » si la variation des clics dépasse d'au moins 10 points celle de la série témoin
 *       (les autres pages du site) ; sans série témoin, l'amélioration mesurée suffit ; si la série témoin existe mais que la
 *       variation des clics est inconnue ou trop proche d'elle, « Neutre » ;
 *     - DEGRADATION : « Effet négatif probable » si la variation des clics est inférieure d'au moins 10 points à celle de la
 *       série témoin (sans série témoin, la dégradation mesurée suffit) ; sinon « Neutre » ;
 *     - NO_OBSERVED_EFFECT : « Neutre ».
 * Une comparaison avant / après ne prouve jamais à elle seule la cause du changement : le libellé dit « probable ».
 */

export const BILAN_HORIZONS = [7, 28, 56] as const;
export type BilanHorizon = (typeof BILAN_HORIZONS)[number];

/** Écart minimal (en fraction : 0,10 = 10 points) entre l'action et la série témoin pour conclure. */
export const CONTROL_MARGIN = 0.1;

export type Verdict = "POSITIVE" | "NEUTRAL" | "NEGATIVE" | "TOO_EARLY";

export const VERDICT_LABELS: Record<Verdict, string> = {
  POSITIVE: "Effet positif probable",
  NEUTRAL: "Neutre",
  NEGATIVE: "Effet négatif probable",
  TOO_EARLY: "Trop tôt pour le dire",
};

export const KIND_LABELS: Record<string, string> = {
  CODE: "Correction du site",
  WORDPRESS_DRAFT: "Brouillon WordPress",
  EXTERNAL_MANUAL: "Action externe manuelle",
  EXTERNAL_AUTO: "Action externe automatique",
};

export const kindLabel = (kind: string): string => KIND_LABELS[kind] ?? kind;

/** Ligne SeoOutcome telle que lue en base (dates déjà en texte ISO). */
export interface OutcomeRowInput {
  horizonDays: number;
  state: string;
  dueAt: string | null;
  measuredAt: string | null;
  appliedAt?: string | null;
  assessment: string | null;
}

export interface ActionOutcomesInput {
  recommendationId: string;
  title: string;
  kind: string;
  pageUrl: string | null;
  outcomes: OutcomeRowInput[];
}

export type HorizonStatus = "WAITING" | "MEASURED" | "INSUFFICIENT";

export interface HorizonResult {
  horizonDays: BilanHorizon;
  status: HorizonStatus;
  /** État brut de la mesure (BENEFIT, NO_OBSERVED_EFFECT, DEGRADATION, INSUFFICIENT_DATA), null si pas encore mesurée. */
  assessmentState: string | null;
  /** Date prévue de la mesure (ISO) tant qu'elle n'est pas faite. */
  dueAt: string | null;
  measuredAt: string | null;
  clicksBefore: number | null;
  clicksAfter: number | null;
  impressionsBefore: number | null;
  impressionsAfter: number | null;
  positionBefore: number | null;
  positionAfter: number | null;
  /** Fractions (0,12 = +12 %). */
  clickChange: number | null;
  controlClickChange: number | null;
}

export interface ActionBilan {
  recommendationId: string;
  title: string;
  kind: string;
  kindLabel: string;
  pageUrl: string | null;
  appliedAt: string | null;
  verdict: Verdict;
  verdictLabel: string;
  /** Horizon qui fonde le verdict (null si « trop tôt »). */
  verdictHorizon: BilanHorizon | null;
  /** Variation des clics à l'horizon du verdict. */
  verdictClickChange: number | null;
  horizons: HorizonResult[];
}

export interface KindSummary {
  kind: string;
  kindLabel: string;
  actions: number;
  positive: number;
  neutral: number;
  negative: number;
  tooEarly: number;
  /** Médiane des variations de clics mesurées (à l'horizon du verdict) ; null si aucune. */
  medianClickChange: number | null;
}

export interface EffectsBilan {
  actions: ActionBilan[];
  summary: KindSummary[];
}

const MEASURED_STATES = new Set(["BENEFIT", "NO_OBSERVED_EFFECT", "DEGRADATION"]);
const ALL_STATES = new Set([...MEASURED_STATES, "INSUFFICIENT_DATA"]);

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** JSON.parse protégé : illisible ou non objet = objet vide. */
export function safeParseObject(text: string | null | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function emptyHorizon(horizonDays: BilanHorizon): HorizonResult {
  return {
    horizonDays,
    status: "WAITING",
    assessmentState: null,
    dueAt: null,
    measuredAt: null,
    clicksBefore: null,
    clicksAfter: null,
    impressionsBefore: null,
    impressionsAfter: null,
    positionBefore: null,
    positionAfter: null,
    clickChange: null,
    controlClickChange: null,
  };
}

/** Résultat d'un horizon à partir de sa ligne (absente = attendue, sans date). */
export function horizonResult(horizonDays: BilanHorizon, row: OutcomeRowInput | undefined): HorizonResult {
  const result = emptyHorizon(horizonDays);
  if (!row) return result;
  result.dueAt = row.dueAt;
  result.measuredAt = row.measuredAt;
  const assessment = safeParseObject(row.assessment);
  const fromAssessment = typeof assessment.state === "string" ? assessment.state : null;
  const state = fromAssessment && ALL_STATES.has(fromAssessment) ? fromAssessment : null;
  if (!state) {
    // Mesure déclarée faite mais JSON illisible ou sans état : traitée comme vide (données insuffisantes), jamais comme un effet.
    if (row.measuredAt || ALL_STATES.has(row.state)) {
      result.status = "INSUFFICIENT";
      result.assessmentState = "INSUFFICIENT_DATA";
    }
    return result;
  }
  const baseline = obj(assessment.baseline);
  const observed = obj(assessment.observed);
  result.clicksBefore = num(baseline.clicks);
  result.clicksAfter = num(observed.clicks);
  result.impressionsBefore = num(baseline.impressions);
  result.impressionsAfter = num(observed.impressions);
  result.positionBefore = num(baseline.position);
  result.positionAfter = num(observed.position);
  result.clickChange = num(assessment.clickChange);
  result.controlClickChange = num(assessment.controlClickChange);
  result.status = state === "INSUFFICIENT_DATA" ? "INSUFFICIENT" : "MEASURED";
  result.assessmentState = state;
  return result;
}

/** Verdict prudent à partir des trois horizons (voir la règle en tête de fichier). */
export function decideVerdict(horizons: HorizonResult[]): {
  verdict: Verdict;
  horizon: BilanHorizon | null;
  clickChange: number | null;
} {
  const usable = horizons.filter((h) => h.status === "MEASURED").sort((a, b) => b.horizonDays - a.horizonDays);
  const chosen = usable[0];
  if (!chosen || chosen.horizonDays < 28) return { verdict: "TOO_EARLY", horizon: null, clickChange: null };
  const state = chosen.assessmentState;
  const { clickChange, controlClickChange } = chosen;
  const base = { horizon: chosen.horizonDays, clickChange };
  if (state === "BENEFIT") {
    if (controlClickChange === null) return { verdict: "POSITIVE", ...base };
    return {
      verdict: clickChange !== null && clickChange - controlClickChange >= CONTROL_MARGIN - 1e-9 ? "POSITIVE" : "NEUTRAL",
      ...base,
    };
  }
  if (state === "DEGRADATION") {
    if (controlClickChange === null) return { verdict: "NEGATIVE", ...base };
    return {
      verdict: clickChange !== null && controlClickChange - clickChange >= CONTROL_MARGIN - 1e-9 ? "NEGATIVE" : "NEUTRAL",
      ...base,
    };
  }
  return { verdict: "NEUTRAL", ...base };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Bilan d'une action. Une recommandation sans aucune ligne d'horizon (7, 28, 56) n'a pas été appliquée : null. */
export function buildActionBilan(input: ActionOutcomesInput): ActionBilan | null {
  const byHorizon = new Map(input.outcomes.map((row) => [row.horizonDays, row]));
  if (!BILAN_HORIZONS.some((h) => byHorizon.has(h))) return null;
  const horizons = BILAN_HORIZONS.map((h) => horizonResult(h, byHorizon.get(h)));
  const decision = decideVerdict(horizons);
  const appliedAt =
    input.outcomes.map((row) => row.appliedAt).find((value): value is string => Boolean(value)) ?? null;
  return {
    recommendationId: input.recommendationId,
    title: input.title,
    kind: input.kind,
    kindLabel: kindLabel(input.kind),
    pageUrl: input.pageUrl,
    appliedAt,
    verdict: decision.verdict,
    verdictLabel: VERDICT_LABELS[decision.verdict],
    verdictHorizon: decision.horizon,
    verdictClickChange: decision.clickChange,
    horizons,
  };
}

/** Synthèse par type d'action, triée par nombre d'actions décroissant. */
export function summarizeByKind(actions: ActionBilan[]): KindSummary[] {
  const groups = new Map<string, ActionBilan[]>();
  for (const action of actions) groups.set(action.kind, [...(groups.get(action.kind) ?? []), action]);
  return [...groups.entries()]
    .map(([kind, list]) => ({
      kind,
      kindLabel: kindLabel(kind),
      actions: list.length,
      positive: list.filter((a) => a.verdict === "POSITIVE").length,
      neutral: list.filter((a) => a.verdict === "NEUTRAL").length,
      negative: list.filter((a) => a.verdict === "NEGATIVE").length,
      tooEarly: list.filter((a) => a.verdict === "TOO_EARLY").length,
      medianClickChange: median(
        list.map((a) => a.verdictClickChange).filter((v): v is number => v !== null),
      ),
    }))
    .sort((a, b) => b.actions - a.actions || a.kindLabel.localeCompare(b.kindLabel, "fr"));
}

export function buildEffectsBilan(inputs: ActionOutcomesInput[]): EffectsBilan {
  const actions = inputs.map(buildActionBilan).filter((a): a is ActionBilan => a !== null);
  return { actions, summary: summarizeByKind(actions) };
}
