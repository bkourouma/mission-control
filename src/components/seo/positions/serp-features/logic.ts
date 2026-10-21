/** Logique pure de l'écran Éléments SERP (statuts, barres, libellés) — testée dans logic.test.ts. */
import { barPercent } from "@/components/seo/rank/logic";
import { hostMatchesDomain } from "@/lib/dataforseo/domain";
import type { SerpFeatureKeyword, SerpFeatureRow, SerpFeaturesView, SerpMatrixRow } from "@/lib/seo/rank-metrics-types";
import type { SerpFeature } from "@/lib/seo/rank-types";

/** Statut d'un élément pour un mot-clé : occupé par votre site, présent mais occupé par un autre site, absent. */
export type FeatureCellState = "owned" | "other" | "none";

export const FEATURE_CELL_LABELS: Record<FeatureCellState, string> = {
  owned: "Occupé",
  other: "Présent (autre site)",
  none: "—",
};

/**
 * Avertissement honnête, affiché seulement si au moins un relevé affiché n'a pas ses occupants (voir `view.holdersMissing`) :
 * les relevés d'avant l'enregistrement des occupants ne disent pas qui occupe l'élément.
 */
export const OWNER_UNKNOWN_NOTICE =
  "Pour les relevés antérieurs à l'enregistrement des occupants, le nom du site qui occupe l'élément n'est pas conservé : « occupé par un autre site » signifie seulement que ce n'est pas le vôtre.";

/** Faut-il afficher l'avertissement ci-dessus ? */
export function showOwnerNotice(view: Pick<SerpFeaturesView, "holdersMissing">): boolean {
  return view.holdersMissing;
}

/** Libellé d'un occupant non identifié par le fournisseur (relevé récent). */
export const HOLDER_UNIDENTIFIED_LABEL = "occupant non identifié";
/** Libellé quand l'occupant n'a jamais été enregistré (relevé ancien). */
export const HOLDER_UNKNOWN_LABEL = "occupé par un autre site";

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

/** Ce domaine est-il un concurrent suivi (ou un de ses sous-domaines) ? */
export function isTrackedCompetitor(domain: string, competitorDomains: readonly string[]): boolean {
  return competitorDomains.some((c) => hostMatchesDomain(domain, c));
}

/**
 * Texte de l'occupant d'un élément autre que le vôtre, pour une cellule ou un mot-clé :
 * domaines connus > « occupant non identifié » (relevé récent) > « occupé par un autre site » (relevé ancien).
 */
export function otherHoldersText(holders: readonly string[], known: boolean): string {
  if (holders.length > 0) return holders.join(", ");
  return known ? HOLDER_UNIDENTIFIED_LABEL : HOLDER_UNKNOWN_LABEL;
}

/** Colonne « Occupants » de l'export CSV : domaines distincts de la ligne séparés par « | » ; vide si aucun occupant connu. */
export function holdersCsv(row: Pick<SerpMatrixRow, "holders">): string {
  return [...new Set(Object.values(row.holders).flat())].join(" | ");
}

/** « 12 mots-clés » ou « 1 mot-clé » pour les occupants. */
export function holderCountText(n: number): string {
  return `${n} mot${n > 1 ? "s" : ""}-clé${n > 1 ? "s" : ""}`;
}
