/** Logique pure de l'écran Pages (états cible / classée, filtres, résumés) — testée dans logic.test.ts. */
import type { PageKeyword, TargetRow, TargetState } from "@/lib/seo/rank-metrics-types";

export const TARGET_STATE_ORDER: readonly TargetState[] = ["match", "mismatch", "no-target", "unranked"];

export const TARGET_STATE_LABELS: Record<TargetState, string> = {
  match: "Bonne page classée",
  mismatch: "Autre page classée",
  "no-target": "Sans page cible",
  unranked: "Hors top 100",
};

/** Explication courte, lue en infobulle et par les lecteurs d'écran. */
export const TARGET_STATE_HELP: Record<TargetState, string> = {
  match: "La page classée dans Google est bien la page cible prévue pour ce mot-clé.",
  mismatch: "Google classe une autre page de votre site que celle prévue pour ce mot-clé.",
  "no-target": "Le mot-clé est classé, mais aucune page cible n'a été prévue pour lui.",
  unranked: "Le mot-clé n'est pas dans les 100 premiers résultats (ou n'a pas encore été relevé) : rien à comparer.",
};

export const TARGET_STATE_TONE: Record<TargetState, "good" | "bad" | "neutral"> = {
  match: "good",
  mismatch: "bad",
  "no-target": "neutral",
  unranked: "neutral",
};

/** Symbole qui double la couleur (jamais la couleur seule). */
export const TARGET_STATE_SYMBOL: Record<TargetState, string> = { match: "✓", mismatch: "≠", "no-target": "?", unranked: "–" };

export type TargetFilter = TargetState | "all";

/** Filtre par état ; « all » garde tout. */
export function filterTargets(rows: TargetRow[], filter: TargetFilter): TargetRow[] {
  return filter === "all" ? rows : rows.filter((r) => r.state === filter);
}

export interface FilterOption {
  value: TargetFilter;
  label: string;
  count: number;
}

/** Boutons de filtre : « Tous » puis chaque état avec son compteur (compteurs absents = 0). */
export function filterOptions(states: Record<TargetState, number>): FilterOption[] {
  const total = TARGET_STATE_ORDER.reduce((sum, s) => sum + (states[s] ?? 0), 0);
  return [{ value: "all", label: "Tous", count: total }, ...TARGET_STATE_ORDER.map((s) => ({ value: s as TargetFilter, label: TARGET_STATE_LABELS[s], count: states[s] ?? 0 }))];
}

/** Mots-clés d'une page triés : meilleure position d'abord, puis volume décroissant (volume inconnu en dernier). */
export function sortPageKeywords(keywords: PageKeyword[]): PageKeyword[] {
  return [...keywords].sort((a, b) => a.position - b.position || (b.volume ?? -1) - (a.volume ?? -1) || a.query.localeCompare(b.query, "fr"));
}

/** « 1 mot-clé » / « 12 mots-clés ». */
export function keywordCountLabel(n: number): string {
  return `${n} mot${n > 1 ? "s" : ""}-clé${n > 1 ? "s" : ""}`;
}
