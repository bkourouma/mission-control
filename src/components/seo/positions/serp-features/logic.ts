/** Logique pure de l'écran Éléments SERP (statuts, barres, libellés) — testée dans logic.test.ts. */
import { barPercent } from "@/components/seo/rank/logic";
import type { SerpFeatureKeyword, SerpFeatureRow, SerpFeaturesView } from "@/lib/seo/rank-metrics-types";
import type { SerpFeature } from "@/lib/seo/rank-types";

/** Statut d'un élément pour un mot-clé : occupé par votre site, présent mais occupé par un autre site, absent. */
export type FeatureCellState = "owned" | "other" | "none";

export const FEATURE_CELL_LABELS: Record<FeatureCellState, string> = {
  owned: "Occupé",
  other: "Présent (autre site)",
  none: "—",
};

/** Avertissement honnête : la base ne conserve pas quel site occupe un élément. */
export const OWNER_UNKNOWN_NOTICE = "Le nom du site qui occupe l'élément n'est pas conservé : « occupé par un autre site » signifie seulement que ce n'est pas le vôtre.";

export function featureCellState(features: readonly SerpFeature[], ownFeatures: readonly SerpFeature[], feature: SerpFeature): FeatureCellState {
  if (ownFeatures.includes(feature)) return "owned";
  return features.includes(feature) ? "other" : "none";
}

/** Valeur de tri d'une cellule : occupé > autre site > absent. */
export function featureCellRank(state: FeatureCellState): number {
  return state === "owned" ? 2 : state === "other" ? 1 : 0;
}

export type FeatureStatus = "absent" | "to-conquer" | "partly-owned" | "fully-owned";

/** Situation globale d'un élément : absent partout, à conquérir (aucun occupé par vous), en partie ou entièrement occupé. */
export function featureStatus(row: Pick<SerpFeatureRow, "present" | "owned">): FeatureStatus {
  if (row.present <= 0) return "absent";
  if (row.owned <= 0) return "to-conquer";
  return row.owned >= row.present ? "fully-owned" : "partly-owned";
}

export const FEATURE_STATUS_LABELS: Record<FeatureStatus, string> = {
  absent: "Absent de vos mots-clés",
  "to-conquer": "À conquérir",
  "partly-owned": "En partie occupé par votre site",
  "fully-owned": "Occupé par votre site",
};

export interface FeatureBar {
  /** Largeurs en % du nombre de mots-clés relevés ; ownedWidth ⊂ presentWidth. */
  ownedWidth: number;
  otherWidth: number;
}

/** Barre à deux segments sur la base des mots-clés relevés : occupé par vous, puis présent chez un autre site. */
export function featureBar(row: Pick<SerpFeatureRow, "present" | "owned">, checked: number): FeatureBar {
  if (checked <= 0 || row.present <= 0) return { ownedWidth: 0, otherWidth: 0 };
  const owned = Math.min(row.owned, row.present);
  const other = row.present - owned;
  return { ownedWidth: owned > 0 ? barPercent(owned, checked) : 0, otherWidth: other > 0 ? barPercent(other, checked) : 0 };
}

/** Texte « 23,5 % » ; « — » si non calculable. */
export function pctText(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(pct)} %`;
}

/** Mots-clés d'un élément : occupés par vous d'abord, puis par volume décroissant (inconnu en dernier). */
export function sortFeatureKeywords(list: SerpFeatureKeyword[]): SerpFeatureKeyword[] {
  return [...list].sort((a, b) => Number(b.owned) - Number(a.owned) || (b.volume ?? -1) - (a.volume ?? -1) || a.query.localeCompare(b.query, "fr"));
}

export function keywordCountText(n: number): string {
  return `${n} mot${n > 1 ? "s" : ""}-clé${n > 1 ? "s" : ""}`;
}

/** Les éléments présents sur au moins un mot-clé en premier (par nombre de présences), les absents à la fin. */
export function orderFeatures(rows: SerpFeatureRow[]): SerpFeatureRow[] {
  return [...rows].sort((a, b) => b.present - a.present || a.label.localeCompare(b.label, "fr"));
}

/** Aucun élément présent sur aucun mot-clé relevé. */
export function noFeaturesAtAll(view: Pick<SerpFeaturesView, "features">): boolean {
  return view.features.every((f) => f.present === 0);
}
