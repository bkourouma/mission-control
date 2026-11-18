/**
 * Fraîcheur des relevés de positions : date RÉELLE du relevé (`checkedAt`), âge en jours, relevé « ancien » (plus de 8 jours) et
 * libellés français partagés par tous les écrans. PUR : l'instant de référence (`now`) est toujours un paramètre, jamais l'horloge de
 * la machine, pour que serveur et navigateur affichent le même âge.
 *
 * Les relevés sont HEBDOMADAIRES (un par semaine, file standard DataForSEO) : un relevé de 7 jours est normal, au-delà de 8 jours il
 * manque au moins un relevé de la semaine : on le dit (« ancien »).
 */

/** Au-delà de ce nombre de jours entiers, un relevé est « ancien ». */
export const STALE_AFTER_DAYS = 8;

const DAY_MS = 86_400_000;

function toMs(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
}

/** ISO complet d'un instant ; null si invalide. */
export function toIso(value: Date | string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const ms = toMs(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** Âge en jours ENTIERS (arrondi vers le bas, jamais négatif) du relevé à `now` ; null si la date est absente ou invalide. */
export function ageInDays(checkedAt: Date | string | number | null | undefined, now: Date | string | number): number | null {
  if (checkedAt === null || checkedAt === undefined) return null;
  const from = toMs(checkedAt);
  const to = toMs(now);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  return Math.max(0, Math.floor((to - from) / DAY_MS));
}

/** Relevé « ancien » : plus de `STALE_AFTER_DAYS` jours. Un âge inconnu n'est pas marqué ancien. */
export function isStaleAge(ageDays: number | null | undefined): boolean {
  return typeof ageDays === "number" && ageDays > STALE_AFTER_DAYS;
}

/** « aujourd'hui », « il y a 1 j », « il y a 3 j » ; « date inconnue » si l'âge est inconnu. */
export function ageLabel(ageDays: number | null | undefined): string {
  if (ageDays === null || ageDays === undefined) return "date inconnue";
  if (ageDays <= 0) return "aujourd'hui";
  return `il y a ${ageDays} j`;
}

const DATE_FR = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const DATE_FR_YEAR = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * Date réelle du relevé en français, jour UTC : « 16 nov. » ; avec l'année (« 16 nov. 2025 ») quand elle diffère de celle de `now`.
 * « — » si la date est absente ou invalide. Le résultat peut finir par un point (« nov. ») : voir `endSentence`.
 */
export function formatCheckedDate(checkedAt: Date | string | number | null | undefined, now?: Date | string | number): string {
  if (checkedAt === null || checkedAt === undefined) return "—";
  const ms = toMs(checkedAt);
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  const withYear = now !== undefined && Number.isFinite(toMs(now)) && new Date(toMs(now)).getUTCFullYear() !== d.getUTCFullYear();
  return (withYear ? DATE_FR_YEAR : DATE_FR).format(d);
}

/** Ajoute un point final seulement s'il manque (évite « 16 nov.. »). */
export function endSentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

export interface Freshness {
  checkedAt: string | null;
  ageDays: number | null;
  stale: boolean;
  /** « 16 nov. » */
  dateLabel: string;
  /** « il y a 3 j » */
  ageLabel: string;
  /** « 16 nov. · il y a 3 j » (« date inconnue » seul si absente). */
  label: string;
}

/** Fraîcheur d'un relevé à l'instant `now`. */
export function freshnessOf(checkedAt: Date | string | number | null | undefined, now: Date | string | number): Freshness {
  const iso = toIso(checkedAt);
  const age = ageInDays(iso, now);
  const date = formatCheckedDate(iso, now);
  return {
    checkedAt: iso,
    ageDays: age,
    stale: isStaleAge(age),
    dateLabel: date,
    ageLabel: ageLabel(age),
    label: iso === null ? "date inconnue" : `${date} · ${ageLabel(age)}`,
  };
}

/**
 * Relevé reporté d'une semaine précédente : « dernier relevé connu du 2 nov. (il y a 16 j) », complété de « — ancien » au-delà de
 * `STALE_AFTER_DAYS`. Sans date : « dernier relevé connu d'une semaine précédente ».
 */
export function carriedForwardLabel(checkedAt: Date | string | number | null | undefined, now: Date | string | number): string {
  const f = freshnessOf(checkedAt, now);
  if (f.checkedAt === null) return "dernier relevé connu d'une semaine précédente";
  return `dernier relevé connu du ${f.dateLabel} (${f.ageLabel})${f.stale ? " — ancien" : ""}`;
}

/** Bornes de fraîcheur d'un ensemble de relevés (voir `ViewFreshness` dans rank-metrics-types.ts). */
export interface FreshnessBounds {
  newestCheckedAt: string | null;
  oldestCheckedAt: string | null;
  newestAgeDays: number | null;
  oldestAgeDays: number | null;
  /** Relevés comptés (avec ou sans date). */
  total: number;
  /** Relevés de plus de `STALE_AFTER_DAYS` jours. */
  stale: number;
}

/** Plus récent, plus ancien, nombre d'anciens parmi une liste de dates de relevé (`null` = date inconnue, comptée mais ignorée pour les bornes). */
export function freshnessBounds(checkedAts: readonly (Date | string | number | null | undefined)[], now: Date | string | number): FreshnessBounds {
  let newest: string | null = null;
  let oldest: string | null = null;
  let stale = 0;
  for (const raw of checkedAts) {
    const iso = toIso(raw);
    if (iso === null) continue;
    if (newest === null || iso > newest) newest = iso;
    if (oldest === null || iso < oldest) oldest = iso;
    if (isStaleAge(ageInDays(iso, now))) stale++;
  }
  return {
    newestCheckedAt: newest,
    oldestCheckedAt: oldest,
    newestAgeDays: newest === null ? null : ageInDays(newest, now),
    oldestAgeDays: oldest === null ? null : ageInDays(oldest, now),
    total: checkedAts.length,
    stale,
  };
}

/**
 * Phrase des bornes d'âge : « Dernier relevé le 16 nov. (il y a 2 j) ; le plus ancien date du 9 nov. (il y a 9 j). » Quand tous les
 * relevés ont la même date, une seule date. Chaîne vide si aucune date connue.
 */
export function boundsSentence(bounds: Pick<FreshnessBounds, "newestCheckedAt" | "oldestCheckedAt" | "newestAgeDays" | "oldestAgeDays">, now: Date | string | number): string {
  if (bounds.newestCheckedAt === null) return "";
  const newest = `Dernier relevé le ${formatCheckedDate(bounds.newestCheckedAt, now)} (${ageLabel(bounds.newestAgeDays)})`;
  const sameDay = bounds.oldestCheckedAt !== null && bounds.oldestCheckedAt.slice(0, 10) === bounds.newestCheckedAt.slice(0, 10);
  if (bounds.oldestCheckedAt === null || sameDay) return endSentence(newest);
  return endSentence(`${newest} ; le plus ancien date du ${formatCheckedDate(bounds.oldestCheckedAt, now)} (${ageLabel(bounds.oldestAgeDays)})`);
}
