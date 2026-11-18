/** Logique pure commune aux écrans Positions (barre de réglages, états, barres) — testée dans logic.test.ts. */
import { formatShortDate } from "@/components/seo/ui/format";
import { ageLabel, endSentence, formatCheckedDate } from "@/lib/seo/rank-metrics-freshness";
import type { RankContext, RankEmptyKind, RankSeriesFreshness } from "@/lib/seo/rank-metrics-types";
import { RANK_DEVICE_BADGE_LABELS, type RankDevice } from "@/lib/seo/rank-types";

/**
 * « 2026-10-12 » → « semaine du 12 oct. » ; « — » si la date est absente ou invalide.
 * Le résultat peut finir par un point (« oct. ») : ne jamais lui en ajouter un (`endSentence`). Ce n'est PAS la date du dernier relevé
 * (voir `seriesFreshnessLine`).
 */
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

// ── Fraîcheur de la série affichée ─────────────────────────────

const otherDeviceOf = (device: RankDevice): RankDevice => (device === "mobile" ? "desktop" : "mobile");

/** « 16 nov. (il y a 2 j) » ; l'année est ajoutée quand elle diffère de celle de `asOf`. */
function dateWithAge(iso: string, ageDays: number | null, asOf: string | undefined): string {
  return `${formatCheckedDate(iso, asOf)} (${ageLabel(ageDays)})`;
}

/**
 * Phrase de fraîcheur de la série affichée (appareil + lieu), sans double point :
 * « Dernier relevé Mobile : 16 nov. (il y a 2 j). » ; sans relevé pour l'appareil choisi : « Aucun relevé Desktop pour ce lieu. »,
 * suivi du dernier relevé de l'autre appareil quand il existe. Sans information de fraîcheur : repli sur la semaine du dernier relevé.
 */
export function seriesFreshnessLine(context: Pick<RankContext, "freshness" | "asOf" | "latestWeekAny">): string {
  const f = context.freshness;
  if (!f) return context.latestWeekAny ? endSentence(`Relevés jusqu'à la ${weekLabel(context.latestWeekAny)}`) : "Aucun relevé pour le moment.";
  const label = RANK_DEVICE_BADGE_LABELS[f.device];
  if (f.latestCheckedAt) return endSentence(`Dernier relevé ${label} : ${dateWithAge(f.latestCheckedAt, f.ageDays, context.asOf)}`);
  const other = otherDeviceOf(f.device);
  const o = f.byDevice?.[other];
  const none = `Aucun relevé ${label} pour ce lieu.`;
  if (!o?.latestCheckedAt) return none;
  return `${none} ${endSentence(`Dernier relevé ${RANK_DEVICE_BADGE_LABELS[other]} : ${dateWithAge(o.latestCheckedAt, o.ageDays, context.asOf)}`)}`;
}

type StaleInput = Pick<RankSeriesFreshness, "device" | "latestCheckedAt" | "ageDays">;

/** Bandeau « relevés anciens » : titre court (en gras à l'écran) puis explication, sans promesse sur la date du prochain relevé. */
export function staleBannerParts(freshness: StaleInput, asOf?: string): { lead: string; rest: string } {
  const label = RANK_DEVICE_BADGE_LABELS[freshness.device];
  const when = freshness.latestCheckedAt
    ? `le dernier relevé ${label} date du ${dateWithAge(freshness.latestCheckedAt, freshness.ageDays, asOf)}`
    : `aucun relevé daté n'est disponible pour ${label}`;
  return { lead: "Relevés anciens :", rest: `${when}. Les positions affichées peuvent ne plus refléter Google ; les relevés sont hebdomadaires.` };
}

export function staleBannerText(freshness: StaleInput, asOf?: string): string {
  const { lead, rest } = staleBannerParts(freshness, asOf);
  return `${lead} ${rest}`;
}

/**
 * Pour l'écran « aucun relevé pour ces réglages » : « dernier relevé Mobile : 16 nov. (il y a 2 j) » d'après le relevé le plus récent
 * des deux appareils ; null si la fraîcheur est inconnue ou si aucun relevé daté n'existe.
 */
export function latestCheckSentence(context: Pick<RankContext, "freshness" | "asOf">): string | null {
  const by = context.freshness?.byDevice;
  if (!by) return null;
  let best: { device: RankDevice; iso: string; age: number | null } | null = null;
  for (const device of ["desktop", "mobile"] as const) {
    const iso = by[device]?.latestCheckedAt;
    if (iso && (best === null || iso > best.iso)) best = { device, iso, age: by[device].ageDays };
  }
  if (!best) return null;
  return `dernier relevé ${RANK_DEVICE_BADGE_LABELS[best.device]} : ${dateWithAge(best.iso, best.age, context.asOf)}`;
}
