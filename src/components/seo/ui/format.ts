/**
 * Formatage fr-FR pur des indicateurs SEO. Toute valeur absente, NaN ou infinie donne « — ».
 * Les espaces des milliers sont des espaces insécables fines (comportement d'Intl) ; on ne les remplace pas.
 */

export const DASH = "—";
/** Vrai signe moins typographique (U+2212). */
export const MINUS = "\u2212";

const ok = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

const nf = (min: number, max: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: min, maximumFractionDigits: max });
const INT = nf(0, 0);

/** Normalise le « -0 » et remplace le tiret ASCII ou U+2212 déjà posé par Intl par le vrai signe moins. */
const fixMinus = (s: string) => s.replace(/^-/, MINUS).replace(/\u2011/g, MINUS);

/** 1234 → « 1 234 » ; en mode compact, au-delà de 10 000 : « 12,3 k », « 1,2 M ». */
export function formatCount(value: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (!ok(value)) return DASH;
  const abs = Math.abs(value);
  if (opts.compact && abs >= 10_000) {
    // Le seuil tient compte de l'arrondi : 999 950 s'arrondit à « 1000 k », qui doit devenir « 1 M ».
    const [div, suffix] = Math.round(abs / 100) / 10 >= 1000 ? [1_000_000, "M"] : [1_000, "k"];
    const scaled = Math.round((value / div) * 10) / 10;
    return `${fixMinus(nf(0, 1).format(scaled))}\u00a0${suffix}`;
  }
  return fixMinus(INT.format(Math.round(value) || 0));
}

/** Fraction → pourcentage : 0,0432 → « 4,3 % » (espace insécable avant %). */
export function formatPercent(fraction: number | null | undefined, digits = 1): string {
  if (!ok(fraction)) return DASH;
  return `${fixMinus(nf(digits, digits).format(fraction * 100 || 0))}\u00a0%`;
}

/** Position moyenne : 7,4 (une décimale par défaut). */
export function formatPosition(value: number | null | undefined, digits = 1): string {
  if (!ok(value)) return DASH;
  return fixMinus(nf(digits, digits).format(value || 0));
}

/** Nombre à décimales fixes (« 12,50 »). */
export function formatDecimal(value: number | null | undefined, digits = 1): string {
  return formatPosition(value, digits);
}

/** Nombre signé : +3, −3, 0 sans signe. Décimales libres (0 par défaut). */
export function formatSignedNumber(value: number | null | undefined, digits = 0): string {
  if (!ok(value)) return DASH;
  const rounded = Number(value.toFixed(digits));
  if (rounded === 0) return nf(digits, digits).format(0);
  const body = nf(digits, digits).format(Math.abs(rounded));
  return `${rounded > 0 ? "+" : MINUS}${body}`;
}

/** Variation relative signée (fraction) : 0,125 → « +12,5 % », −0,031 → « −3,1 % ». */
export function formatSignedPercent(fraction: number | null | undefined, digits = 1): string {
  if (!ok(fraction)) return DASH;
  const pct = Number((fraction * 100).toFixed(digits));
  if (pct === 0) return `${nf(digits, digits).format(0)}\u00a0%`;
  return `${pct > 0 ? "+" : MINUS}${nf(digits, digits).format(Math.abs(pct))}\u00a0%`;
}

/**
 * Unité des points de visibilité, accordée en français : « pt » de 0 à 1,9 (valeur arrondie à 1 décimale, comme affichée),
 * « pts » à partir de 2. Avec l'espace initial attendu par `formatDelta` : pointsUnit(4.2) → « pts ».
 */
export function pointsUnit(value: number | null | undefined): string {
  const abs = typeof value === "number" && Number.isFinite(value) ? Math.round(Math.abs(value) * 10) / 10 : 0;
  return abs >= 2 ? " pts" : " pt";
}

/** Variation absolue avec unité facultative : formatDelta(−1.2, " pt") → « −1,2 pt ». */
export function formatDelta(value: number | null | undefined, digits = 1, unit = ""): string {
  const s = formatSignedNumber(value, digits);
  return s === DASH || !unit ? s : `${s}${unit.startsWith(" ") ? "\u00a0" + unit.trimStart() : unit}`;
}

const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" });
const DAY_LONG = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** « 2026-10-12 » → « 12 oct. » (lu en UTC : aucun décalage de fuseau). */
export function formatShortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? DASH : DAY.format(d);
}

/** « 2026-10-12 » → « lundi 12 octobre 2026 ». */
export function formatLongDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? DASH : DAY_LONG.format(d);
}
