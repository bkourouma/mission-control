import type { AiSpendLevel } from "@/lib/seo/ai/types";

/** Textes et choix visuels de la section « IA » des paramètres : logique pure, testée sans rendu. */

const USAGE_LABELS: Record<string, string> = {
  brief: "Brief",
  topics: "Sujets",
  article: "Article",
  command: "Commandes",
  titles: "Titres et descriptions",
  optimize: "Optimisation de page",
  other: "Autre",
};

/** Libellé français d'un usage ; tout usage inconnu devient « Autre ». */
export function usageLabel(usage: string): string {
  return Object.hasOwn(USAGE_LABELS, usage) ? USAGE_LABELS[usage] : USAGE_LABELS.other;
}

/** Montant en dollars à la française, 2 décimales : « 12,50 $ » (espace insécable, séparateur de milliers). */
export function formatDollars(value: number): string {
  const n = Number.isFinite(value) ? Math.max(0, value) : 0;
  const [int, dec] = n.toFixed(2).split(".");
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f")},${dec}\u00a0$`;
}

/** Part du plafond dépensée, bornée de 0 à 100 et arrondie à l'entier. Plafond nul ou invalide : 100 si dépense, sinon 0. */
export function spendPercent(spentUsd: number, capUsd: number): number {
  const spent = Number.isFinite(spentUsd) ? Math.max(0, spentUsd) : 0;
  if (!Number.isFinite(capUsd) || capUsd <= 0) return spent > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, Math.round((spent / capUsd) * 100)));
}

/** Texte de la pastille : la couleur n'est jamais seule. */
export function levelLabel(level: AiSpendLevel): string {
  return level === "reached" ? "Plafond atteint" : level === "warning" ? "Proche du plafond" : "Dans la limite";
}

/** Classes de la barre selon le niveau (jetons du thème sombre). */
export function levelBarClass(level: AiSpendLevel): string {
  return level === "reached" ? "bg-destructive" : level === "warning" ? "bg-amber-500" : "bg-primary";
}

/** Classes de la pastille selon le niveau. */
export function levelBadgeClass(level: AiSpendLevel): string {
  return level === "reached"
    ? "border-destructive/50 text-destructive"
    : level === "warning"
      ? "border-amber-500/50 text-amber-500"
      : "border-border text-muted-foreground";
}

/** « 12,50 $ sur 30,00 $ (42 %) », lu par les lecteurs d'écran. */
export function progressValueText(spentUsd: number, capUsd: number): string {
  return `${formatDollars(spentUsd)} sur ${formatDollars(capUsd)} (${spendPercent(spentUsd, capUsd)} %)`;
}

/** « 0 appel », « 1 appel », « 12 appels ». */
export function callCountLabel(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  return `${n} appel${n > 1 ? "s" : ""}`;
}

export interface UsageLine {
  usage: string;
  label: string;
  costUsd: number;
}

/** Ventilation par usage : usages inconnus regroupés sous « Autre », lignes à zéro écartées, tri décroissant. */
export function usageLines(byUsage: Record<string, number>): UsageLine[] {
  const totals = new Map<string, number>();
  for (const [usage, cost] of Object.entries(byUsage)) {
    if (!Number.isFinite(cost) || cost <= 0) continue;
    const label = usageLabel(usage);
    totals.set(label, (totals.get(label) ?? 0) + cost);
  }
  return [...totals.entries()]
    .map(([label, costUsd]) => ({ usage: label, label, costUsd }))
    .sort((a, b) => b.costUsd - a.costUsd || a.label.localeCompare(b.label, "fr"));
}
