/** Logique pure de la comparaison de deux audits. */
import type { AuditSeverity } from "@/lib/seo/audit/types";
import { formatDecimal } from "@/components/seo/ui/format";
import type { AuditChoiceView } from "./types";

/** Score affiché avec une décimale, comme la jauge (« 79,2 ») ; « — » si inconnu (jamais 0). */
export function scoreText(score: number | null | undefined): string {
  return score === null || score === undefined || !Number.isFinite(score) ? "—" : formatDecimal(score, 1);
}

/** Écart de score (récent moins ancien), arrondi à une décimale ; null si l'un des scores est inconnu. */
export function scoreDelta(from: Pick<AuditChoiceView, "score">, to: Pick<AuditChoiceView, "score">): number | null {
  if (from.score === null || to.score === null || !Number.isFinite(from.score) || !Number.isFinite(to.score)) return null;
  return Math.round((to.score - from.score) * 10) / 10;
}

/** Écart de score d'optimisation (récent moins ancien), arrondi à une décimale ; null si l'un des deux audits n'a pas ce score. */
export function optimizationScoreDelta(from: Pick<AuditChoiceView, "optimizationScore">, to: Pick<AuditChoiceView, "optimizationScore">): number | null {
  const a = from.optimizationScore;
  const b = to.optimizationScore;
  if (a === null || a === undefined || b === null || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) * 10) / 10;
}

/** Écart de chaque compteur de problèmes (récent moins ancien). */
export function countsDelta(from: AuditChoiceView, to: AuditChoiceView): Record<AuditSeverity, number> {
  return { ERROR: to.errors - from.errors, WARNING: to.warnings - from.warnings, NOTICE: to.notices - from.notices };
}

const JOUR = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" });
const JOUR_ANNEE = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** « du 3 oct. au 10 oct. » ; l'année est ajoutée si elle diffère ; « le 3 oct. » si même jour ; « — » si date invalide. */
export function periodLabel(fromIso: string, toIso: string): string {
  const a = new Date(fromIso);
  const b = new Date(toIso);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return "—";
  const f = a.getUTCFullYear() === b.getUTCFullYear() ? JOUR : JOUR_ANNEE;
  const da = f.format(a);
  const db = f.format(b);
  return da === db ? `le ${da}` : `du ${da} au ${db}`;
}

/** Date d'un audit : « 10 oct. 2026 ». */
export function auditDateLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : JOUR_ANNEE.format(d);
}

// --- Sélecteur ---

export const MAX_PICKER_AUDITS = 10;

/** Audits proposables : terminés avec succès, du plus récent au plus ancien, 10 au plus. */
export function pickerAudits(audits: readonly AuditChoiceView[]): AuditChoiceView[] {
  return audits
    .filter((a) => a.status === "SUCCESS")
    .slice()
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, MAX_PICKER_AUDITS);
}

export function pickerOptionLabel(a: AuditChoiceView): string {
  const score = a.score === null ? "score indisponible" : `score ${scoreText(a.score)}`;
  const err = `${a.errors} ${a.errors > 1 ? "erreurs" : "erreur"}`;
  return `${auditDateLabel(a.date)} · ${score} · ${err}`;
}

/** Nouvelle sélection : choisir l'audit déjà pris de l'autre côté croise les deux (jamais deux fois le même). */
export function nextSelection(changed: "from" | "to", value: string, fromId: string, toId: string): { fromId: string; toId: string } {
  if (changed === "from") return value === toId ? { fromId: value, toId: fromId } : { fromId: value, toId };
  return value === fromId ? { fromId: toId, toId: value } : { fromId, toId: value };
}
