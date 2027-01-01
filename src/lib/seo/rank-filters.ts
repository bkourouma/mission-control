/**
 * Filtres combinés (ET / OU) du tableau « Vue d'ensemble » des positions. PUR : aucun import de React ni de Node,
 * utilisable côté navigateur et en test.
 *
 * Règles de lecture :
 * - une règle vide (aucune borne, aucune valeur choisie) est ignorée : elle ne filtre rien et ne compte pas ;
 * - une valeur inconnue (volume, difficulté, CPC, position, variation = null) ne satisfait AUCUNE règle numérique ;
 * - à l'intérieur d'une règle, plusieurs valeurs choisies se combinent en « OU » (ex. deux intentions : l'une OU l'autre) ;
 * - entre les règles, `combinator` décide : « and » = toutes, « or » = au moins une.
 */
import {
  KEYWORD_INTENT_LABELS,
  SERP_FEATURE_LABELS,
  type KeywordIntent,
  type SerpFeature,
} from "@/lib/seo/rank-types";
import type { MoveKind, OverviewRow } from "@/lib/seo/rank-metrics-types";

export type RankFilterCombinator = "and" | "or";

/** Variation d'un mot-clé : les six mouvements du contrat (`MoveKind`). */
export const VARIATION_KINDS: readonly MoveKind[] = ["up", "down", "same", "entered", "left", "new"];

export const VARIATION_LABELS: Record<MoveKind, string> = {
  up: "monte",
  down: "descend",
  same: "stable",
  entered: "entré dans le top 100",
  left: "sorti du top 100",
  new: "nouveau",
};

/** État d'un élément de la page de résultats pour un mot-clé. */
export type SerpFilterState = "present" | "owned" | "absent";

export const SERP_FILTER_LABELS: Record<SerpFilterState, string> = {
  present: "présent",
  owned: "occupé par votre site",
  absent: "absent",
};

export type RankFilterRule =
  | { id: string; type: "volume"; min: number | null; max: number | null }
  | {
      id: string;
      type: "position";
      min: number | null;
      max: number | null;
      /** Inclut les mots-clés relevés mais non classés dans le top 100. */
      unranked: boolean;
      /** Inclut les mots-clés jamais relevés. */
      unchecked: boolean;
    }
  | {
      id: string;
      type: "variation";
      /** Mouvements retenus (l'un OU l'autre). */
      kinds: MoveKind[];
      /** Plage de places gagnées (positif = monte) ; bornes facultatives. */
      minPlaces: number | null;
      maxPlaces: number | null;
    }
  | { id: string; type: "intent"; intents: KeywordIntent[] }
  | { id: string; type: "difficulty"; min: number | null; max: number | null }
  | { id: string; type: "cpc"; min: number | null; max: number | null }
  | { id: string; type: "serp"; feature: SerpFeature | null; state: SerpFilterState }
  | { id: string; type: "tags"; tags: string[] };

export type RankFilterType = RankFilterRule["type"];

export interface RankFilterSet {
  combinator: RankFilterCombinator;
  rules: RankFilterRule[];
}

export const RANK_FILTER_TYPE_LABELS: Record<RankFilterType, string> = {
  volume: "Volume",
  position: "Position",
  variation: "Variation",
  intent: "Intention",
  difficulty: "Difficulté",
  cpc: "CPC",
  serp: "Élément SERP",
  tags: "Étiquettes",
};

export const RANK_FILTER_TYPES = Object.keys(RANK_FILTER_TYPE_LABELS) as RankFilterType[];

export const EMPTY_FILTERS: RankFilterSet = { combinator: "and", rules: [] };

/** Nouvelle règle vide du type demandé (ignorée tant qu'elle n'est pas renseignée). */
export function newRule(type: RankFilterType, id: string): RankFilterRule {
  switch (type) {
    case "volume":
    case "difficulty":
    case "cpc":
      return { id, type, min: null, max: null };
    case "position":
      return { id, type, min: null, max: null, unranked: false, unchecked: false };
    case "variation":
      return { id, type, kinds: [], minPlaces: null, maxPlaces: null };
    case "intent":
      return { id, type, intents: [] };
    case "serp":
      return { id, type, feature: null, state: "present" };
    case "tags":
      return { id, type, tags: [] };
  }
}

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Bornes ordonnées (si min > max, on les échange plutôt que de ne rien afficher). */
function bounds(min: number | null, max: number | null): [number | null, number | null] {
  const lo = isNum(min) ? min : null;
  const hi = isNum(max) ? max : null;
  return lo !== null && hi !== null && lo > hi ? [hi, lo] : [lo, hi];
}

function inRange(value: number | null | undefined, min: number | null, max: number | null): boolean {
  if (!isNum(value)) return false;
  const [lo, hi] = bounds(min, max);
  return (lo === null || value >= lo) && (hi === null || value <= hi);
}

/** Une règle sans critère renseigné : elle est ignorée. */
export function isRuleEmpty(rule: RankFilterRule): boolean {
  switch (rule.type) {
    case "volume":
    case "difficulty":
    case "cpc":
      return !isNum(rule.min) && !isNum(rule.max);
    case "position":
      return !isNum(rule.min) && !isNum(rule.max) && !rule.unranked && !rule.unchecked;
    case "variation":
      return rule.kinds.length === 0 && !isNum(rule.minPlaces) && !isNum(rule.maxPlaces);
    case "intent":
      return rule.intents.length === 0;
    case "serp":
      return rule.feature === null;
    case "tags":
      return rule.tags.length === 0;
  }
}

/** Règles réellement actives (non vides). */
export function activeRules(filters: RankFilterSet): RankFilterRule[] {
  return filters.rules.filter((r) => !isRuleEmpty(r));
}

/** Une ligne satisfait-elle une règle (non vide) ? */
export function matchesRule(row: OverviewRow, rule: RankFilterRule): boolean {
  switch (rule.type) {
    case "volume":
      return inRange(row.volume, rule.min, rule.max);
    case "difficulty":
      return inRange(row.difficulty, rule.min, rule.max);
    case "cpc":
      return inRange(row.cpc, rule.min, rule.max);
    case "position": {
      if (rule.unchecked && !row.checked) return true;
      if (rule.unranked && row.checked && row.position === null && !row.positionNote) return true;
      if (isNum(rule.min) || isNum(rule.max)) return row.checked && inRange(row.position, rule.min, rule.max);
      return false;
    }
    case "variation": {
      if (row.kind !== null && rule.kinds.includes(row.kind)) return true;
      if (isNum(rule.minPlaces) || isNum(rule.maxPlaces)) return inRange(row.places, rule.minPlaces, rule.maxPlaces);
      return false;
    }
    case "intent":
      return row.intent !== null && rule.intents.includes(row.intent);
    case "serp": {
      const feature = rule.feature;
      if (feature === null) return true;
      if (rule.state === "owned") return row.ownFeatures.includes(feature);
      if (rule.state === "present") return row.features.includes(feature);
      // « absent » n'a de sens que si le mot-clé a été relevé.
      return row.checked && !row.features.includes(feature);
    }
    case "tags": {
      const wanted = rule.tags.map((t) => t.toLowerCase());
      return row.tags.some((t) => wanted.includes(t.toLowerCase()));
    }
  }
}

/** Applique les filtres : sans règle active, toutes les lignes sont gardées (ordre conservé). */
export function applyRankFilters(rows: readonly OverviewRow[], filters: RankFilterSet): OverviewRow[] {
  const rules = activeRules(filters);
  if (rules.length === 0) return [...rows];
  return rows.filter((row) => (filters.combinator === "or" ? rules.some((r) => matchesRule(row, r)) : rules.every((r) => matchesRule(row, r))));
}

// ─────────────────────────────────────────────────────────────
// Libellés
// ─────────────────────────────────────────────────────────────

const NF = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const CPC = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: number) => NF.format(n).replace("-", "−");
const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n));

function rangeText(min: number | null, max: number | null, fmt: (n: number) => string = num): string {
  const [lo, hi] = bounds(min, max);
  if (lo !== null && hi !== null) return lo === hi ? `égal à ${fmt(lo)}` : `de ${fmt(lo)} à ${fmt(hi)}`;
  if (lo !== null) return `au moins ${fmt(lo)}`;
  if (hi !== null) return `au plus ${fmt(hi)}`;
  return "";
}

/** Libellé français lisible d'une règle, pour les pastilles (« Volume : au moins 100 »). */
export function describeRule(rule: RankFilterRule): string {
  const name = RANK_FILTER_TYPE_LABELS[rule.type];
  switch (rule.type) {
    case "volume":
    case "difficulty":
      return isRuleEmpty(rule) ? `${name} : (à renseigner)` : `${name} : ${rangeText(rule.min, rule.max)}`;
    case "cpc":
      return isRuleEmpty(rule) ? `${name} : (à renseigner)` : `${name} : ${rangeText(rule.min, rule.max, (n) => `${CPC.format(n)} $`)}`;
    case "position": {
      const parts: string[] = [];
      if (isNum(rule.min) || isNum(rule.max)) parts.push(rangeText(rule.min, rule.max));
      if (rule.unranked) parts.push("Hors top 100");
      if (rule.unchecked) parts.push("pas encore relevé");
      return parts.length === 0 ? `${name} : (à renseigner)` : `${name} : ${parts.join(" ou ")}`;
    }
    case "variation": {
      const parts: string[] = rule.kinds.map((k) => VARIATION_LABELS[k]);
      if (isNum(rule.minPlaces) || isNum(rule.maxPlaces)) parts.push(`${rangeText(rule.minPlaces, rule.maxPlaces, signed)} places`);
      return parts.length === 0 ? `${name} : (à renseigner)` : `${name} : ${parts.join(" ou ")}`;
    }
    case "intent":
      return rule.intents.length === 0 ? `${name} : (à renseigner)` : `${name} : ${rule.intents.map((i) => KEYWORD_INTENT_LABELS[i]).join(" ou ")}`;
    case "serp":
      return rule.feature === null ? `${name} : (à choisir)` : `${SERP_FEATURE_LABELS[rule.feature]} : ${SERP_FILTER_LABELS[rule.state]}`;
    case "tags":
      return rule.tags.length === 0 ? `${name} : (à renseigner)` : `${name} : ${rule.tags.join(" ou ")}`;
  }
}
