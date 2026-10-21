/** Logique pure commune aux écrans Positions (barre de réglages, états, barres) — testée dans logic.test.ts. */
import { formatShortDate } from "@/components/seo/ui/format";
import type { RankContext, RankEmptyKind } from "@/lib/seo/rank-metrics-types";

/** « 2026-10-12 » → « semaine du 12 oct. » ; « — » si la date est absente ou invalide. */
export function weekLabel(week: string | null | undefined): string {
  if (!week) return "—";
  const d = formatShortDate(week);
  return d === "—" ? d : `semaine du ${d}`;
}

/** Ajoute l'étiquette si absente, la retire si présente (minuscules, sans doublon, ordre conservé). */
export function toggleTag(tags: readonly string[], tag: string): string[] {
  const t = tag.trim().toLowerCase();
  if (!t) return [...tags];
  return tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t];
}

/** Largeur (0-100) d'une barre : proportionnelle au maximum ; une valeur non nulle garde une largeur minimale visible. */
export function barPercent(count: number, max: number, minVisible = 2): number {
  if (!Number.isFinite(count) || !Number.isFinite(max) || count <= 0 || max <= 0) return 0;
  return Math.min(100, Math.max(minVisible, Math.round((count / max) * 1000) / 10));
}

/** Part en % (1 décimale) de `count` dans `total` ; null si total nul. */
export function sharePercent(count: number, total: number): number | null {
  if (!Number.isFinite(count) || !Number.isFinite(total) || total <= 0) return null;
  return Math.round((count / total) * 1000) / 10;
}

/** Texte « 12,3 $ » pour un montant en dollars (2 décimales au plus, sans zéros inutiles). */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value)}\u00a0$`;
}

/** Lieu sélectionné : son libellé, ou null s'il n'est pas dans la liste. */
export function selectedLocationLabel(context: Pick<RankContext, "settings" | "options">): string | null {
  return context.options.locations.find((l) => l.code === context.settings.locationCode)?.label ?? null;
}

/** L'appareil choisi n'a-t-il aucun relevé ? */
export function deviceHasNoData(context: Pick<RankContext, "options">, device: "desktop" | "mobile"): boolean {
  return !context.options.devicesWithData.includes(device);
}

/** Titre de l'écran vide (utile aux tests et au titre accessible). */
export const EMPTY_TITLES: Record<RankEmptyKind, string> = {
  "no-keywords": "Aucun mot-clé suivi pour le moment",
  "not-configured": "Le suivi des positions n'est pas encore configuré",
  "cap-reached": "Relevés en pause : plafond mensuel atteint",
  "first-check-pending": "Premier relevé à venir",
  "no-data-for-settings": "Aucun relevé pour ces réglages",
};
