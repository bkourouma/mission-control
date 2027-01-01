/**
 * Mise en forme des indicateurs de mots-clés (module pur, sans React).
 * Toute valeur inconnue (nulle, NaN, infinie) s'affiche « — » : jamais 0 à la place d'une donnée absente.
 */
import { DASH, formatCount, formatDecimal } from "@/components/seo/ui/format";
import { KEYWORD_INTENT_LABELS, type DifficultyTone, type KeywordIntent } from "@/lib/seo/keywords-research/types";

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Volume de recherche mensuel : 12100 → « 12 100 » ; inconnu → « — ». */
export function formatVolume(v: number | null): string {
  return isNum(v) ? formatCount(v) : DASH;
}

/** Coût par clic en dollars : 1,25 → « 1,25 $ » (espace insécable avant le symbole) ; inconnu → « — ». */
export function formatCpcUsd(v: number | null): string {
  return isNum(v) ? `${formatDecimal(Math.max(0, v), 2)} $` : DASH;
}

/** Difficulté (0 à 100) arrondie à l'entier et ramenée dans l'intervalle ; inconnue → « — ». */
export function formatKd(v: number | null): string {
  return isNum(v) ? formatCount(Math.min(100, Math.max(0, Math.round(v)))) : DASH;
}

/** Densité de concurrence (0 à 1) : 0,35 → « 0,35 » ; inconnue → « — ». */
export function formatCompetition(v: number | null): string {
  return isNum(v) ? formatDecimal(v, 2) : DASH;
}

/** Niveau de concurrence : moins de 0,34 « Faible », moins de 0,67 « Moyenne », sinon « Forte » ; inconnu → « — ». */
export function competitionLabel(v: number | null): string {
  if (!isNum(v)) return DASH;
  if (v < 0.34) return "Faible";
  if (v < 0.67) return "Moyenne";
  return "Forte";
}

/** Libellé français d'une intention de recherche ; inconnue → « — ». */
export function intentLabel(i: KeywordIntent | null): string {
  return i ? (KEYWORD_INTENT_LABELS[i] ?? DASH) : DASH;
}

/** Date des données en cache, à la française : « 2026-10-22T08:00:00Z » → « données du 22/10/2026 ». Une date illisible est reprise telle quelle. */
export function dataDateLabel(iso: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return day ? `données du ${day[3]}/${day[2]}/${day[1]}` : `données du ${iso.slice(0, 10)}`;
}

/** Dollars du panneau de devis : 4 décimales sous 1 $ (0,0960 $), 2 au-delà (12,50 $) ; espace insécable avant « $ ». */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return DASH;
  return `${formatDecimal(value, Math.abs(value) < 1 ? 4 : 2)} $`;
}

/**
 * Classes par ton de difficulté, aux jetons du thème (lisibles en clair comme en sombre) : texte teinté, fond translucide,
 * bordure, barre pleine. Six paliers ; le niveau est toujours écrit à côté, la couleur n'est jamais seule.
 */
export const DIFFICULTY_TONE_CLASSES: Record<DifficultyTone, { text: string; bg: string; border: string; bar: string }> = {
  success: { text: "text-success", bg: "bg-success/15", border: "border-success/40", bar: "bg-success" },
  good: { text: "text-success", bg: "bg-success/5", border: "border-success/25", bar: "bg-success/60" },
  neutral: { text: "text-info", bg: "bg-info/10", border: "border-info/40", bar: "bg-info" },
  warning: { text: "text-warning", bg: "bg-warning/15", border: "border-warning/40", bar: "bg-warning" },
  danger: { text: "text-urgent", bg: "bg-urgent/10", border: "border-urgent/40", bar: "bg-urgent/70" },
  critical: { text: "text-urgent", bg: "bg-urgent/15", border: "border-urgent", bar: "bg-urgent" },
};
