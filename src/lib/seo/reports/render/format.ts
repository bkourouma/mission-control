/** Formatage des valeurs, des dates et des couleurs pour le rendu HTML (fonctions pures). */
import { formatCount, formatPercent, formatPosition, formatSignedNumber, DASH } from "@/components/seo/ui/format";
import { formatRangeFr } from "@/lib/seo/period";
import type { MeasureUnit, ReportPeriod } from "../types";

export { DASH };

/** Valeur selon l'unité : 1 234 ; 4,2 % ; 7,3 ; 82/100 ; 1,8 s ou 640 ms ; 0,05. Valeur absente : « — ». */
export function formatValue(value: number | null | undefined, unit: MeasureUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  switch (unit) {
    case "count":
      return formatCount(value);
    case "percent":
      return formatPercent(value);
    case "position":
      return formatPosition(value);
    case "score":
      return `${formatCount(value)}/100`;
    case "ms":
      return Math.abs(value) >= 1000 ? `${formatPosition(value / 1000, 1)} s` : `${formatCount(value)} ms`;
    case "ratio":
      return formatPosition(value, 2);
  }
}

/** Écart absolu signé selon l'unité (sert quand la variation relative est impossible : valeur précédente nulle). */
export function formatDeltaValue(abs: number, unit: MeasureUnit): string {
  switch (unit) {
    case "percent":
      return `${formatSignedNumber(abs * 100, 1)} pt`;
    case "position":
      return formatSignedNumber(abs, 1);
    case "ratio":
      return formatSignedNumber(abs, 2);
    case "ms":
      return `${formatSignedNumber(abs, 0)} ms`;
    default:
      return formatSignedNumber(abs, 0);
  }
}

/** Graduation d'un axe (version courte). `step` sert à choisir le nombre de décimales des pourcentages. */
export function formatAxisValue(value: number, unit: MeasureUnit, step: number): string {
  switch (unit) {
    case "count":
      return formatCount(value, { compact: true });
    case "percent": {
      const digits = step * 100 >= 1 ? 0 : Math.min(2, Math.ceil(-Math.log10(step * 100)));
      return formatPercent(value, digits);
    }
    case "position":
      return formatPosition(value, step >= 1 ? 0 : 1);
    case "ratio":
      return formatPosition(value, 2);
    case "score":
      return formatCount(value);
    case "ms":
      return formatValue(value, "ms");
  }
}

/** Période en français ; un intervalle illisible est affiché tel quel plutôt que de lever. */
export function formatPeriodFr(period: ReportPeriod): string {
  try {
    return formatRangeFr({ from: period.start, to: period.end });
  } catch {
    return `${period.start} – ${period.end}`;
  }
}

const GENERATED_AT = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** « 22 octobre 2026 à 14:30 » (heure locale du serveur, comme les jours du contrat). */
export function formatGeneratedAt(date: Date): string {
  if (Number.isNaN(date.getTime())) return DASH;
  return GENERATED_AT.format(date).replace(/ /g, " ");
}

// ── Couleurs ─────────────────────────────────────────────────

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_RE.test(value);
}

/** Couleur validée, sinon la couleur de repli (elle-même validée par construction). */
export function safeColor(value: unknown, fallback: string): string {
  return isHexColor(value) ? value.toLowerCase() : fallback;
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Luminance relative WCAG d'une couleur #rrggbb. */
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** Rapport de contraste d'une couleur #rrggbb avec le blanc (1 à 21). */
export function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

export const DARK_TEXT = "#111827";

/** Couleur des titres : la couleur principale si elle reste lisible sur blanc (contraste ≥ 4,5), sinon un texte sombre. */
export function titleColorFor(primary: string): string {
  return contrastWithWhite(primary) >= 4.5 ? primary : DARK_TEXT;
}
