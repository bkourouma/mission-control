import { AUDIT_REPORT_IDS, AUDIT_REPORT_LABELS, AUDIT_SEVERITIES, AUDIT_SEVERITY_LABELS, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import { AUDIT_PAGE_FIELDS, OPERATOR_LABELS, isFilterGroup, type FilterCondition, type FilterGroup, type FilterNode } from "@/lib/seo/audit/types-filter";

/** Logique pure de la boîte « Enregistrer comme contrôle » (aucun accès réseau ni React). */

/** Longueur maximale du nom d'un contrôle (identique au serveur). */
export const CHECK_NAME_MAX = 80;
/** Niveau proposé par défaut. */
export const DEFAULT_SEVERITY: AuditSeverity = "WARNING";

const FIELD_LABELS = new Map<string, string>(AUDIT_PAGE_FIELDS.map((f) => [f.key, f.label]));
const VALUELESS = new Set(["isEmpty", "isNotEmpty"]);

function describeValue(value: FilterCondition["value"]): string {
  if (typeof value === "boolean") return value ? "oui" : "non";
  if (typeof value === "number") return new Intl.NumberFormat("fr-FR").format(value);
  return `« ${value ?? ""} »`;
}

function describeCondition(c: FilterCondition): string {
  const field = FIELD_LABELS.get(c.field) ?? String(c.field);
  const op = OPERATOR_LABELS[c.op] ?? String(c.op);
  return VALUELESS.has(c.op) || c.value === undefined ? `${field} ${op}` : `${field} ${op} ${describeValue(c.value)}`;
}

function describeNode(node: FilterNode, nested: boolean): string {
  if (!isFilterGroup(node)) return describeCondition(node);
  const parts = node.children.map((c) => describeNode(c, true)).filter((p) => p !== "");
  const text = parts.join(node.combinator === "or" ? " OU " : " ET ");
  return nested && parts.length > 1 ? `(${text})` : text;
}

/** Phrase française du filtre : « Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui ». Groupes imbriqués entre parenthèses. */
export function describeFilter(filter: FilterGroup | null): string {
  return filter ? describeNode(filter, false) : "";
}

export type NameCheck = { ok: true; name: string } | { ok: false; error: string };

/** Valide le nom saisi : obligatoire, 80 caractères au plus (espaces de bord retirés). */
export function validateCheckName(raw: string): NameCheck {
  const name = raw.trim();
  if (name === "") return { ok: false, error: "Le nom du contrôle est obligatoire." };
  if (name.length > CHECK_NAME_MAX) return { ok: false, error: `Le nom compte ${CHECK_NAME_MAX} caractères au plus.` };
  return { ok: true, name };
}

/** Compteur « 12 / 80 » du champ nom. */
export function nameCounter(raw: string): string {
  return `${raw.length} / ${CHECK_NAME_MAX}`;
}

export const SEVERITY_OPTIONS: { value: AuditSeverity; label: string }[] = AUDIT_SEVERITIES.map((value) => ({ value, label: AUDIT_SEVERITY_LABELS[value] }));

/** Rapports d'accueil proposés ; la valeur vide signifie « Aucun rapport ». */
export const REPORT_OPTIONS: { value: AuditReportId | ""; label: string }[] = [
  { value: "", label: "Aucun rapport" },
  ...AUDIT_REPORT_IDS.map((value) => ({ value, label: AUDIT_REPORT_LABELS[value] })),
];

export type CreateCheckBody = { name: string; severity: AuditSeverity; report: AuditReportId | null; filter: FilterGroup };

/** Corps du POST de création. */
export function buildCreateBody(input: { name: string; severity: AuditSeverity; report: AuditReportId | ""; filter: FilterGroup }): CreateCheckBody {
  return { name: input.name.trim(), severity: input.severity, report: input.report === "" ? null : input.report, filter: input.filter };
}

/** Corps du POST d'aperçu. */
export function buildPreviewBody(filter: FilterGroup): { filter: FilterGroup } {
  return { filter };
}

/** URL de l'aperçu (audit ciblé si connu). */
export function previewUrl(siteId: string, auditId: string | null): string {
  const base = `/api/seo/${encodeURIComponent(siteId)}/audit/custom-checks/apercu`;
  return auditId ? `${base}?audit=${encodeURIComponent(auditId)}` : base;
}

export function createUrl(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/audit/custom-checks`;
}

/** Lien vers la liste des contrôles personnalisés. */
export function checksHref(siteId: string): string {
  return `/seo/${siteId}/audit/problemes`;
}

/** Lit la réponse de l'aperçu : nombre de pages, ou null si la forme est inattendue. */
export function readPreviewResponse(data: unknown): number | null {
  if (data === null || typeof data !== "object") return null;
  const n = (data as { matchCount?: unknown }).matchCount;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** Phrase d'aperçu du nombre de pages concernées. */
export function previewMessage(count: number): string {
  if (count === 0) return "Ce contrôle ne signalerait aucune page aujourd'hui, mais il sera appliqué aux prochains audits.";
  const n = new Intl.NumberFormat("fr-FR").format(count);
  return count === 1 ? "1 page de l'audit correspond à ce filtre" : `${n} pages de l'audit correspondent à ce filtre`;
}

/** Message d'erreur affichable (celui du serveur, déjà en français, sinon un message générique). */
export function saveErrorMessage(err: unknown, fallback = "Le contrôle n'a pas pu être enregistré. Réessayez."): string {
  const m = err instanceof Error ? err.message.trim() : "";
  return m !== "" && !/^Erreur \d+$/.test(m) && m !== "Failed to fetch" ? m : fallback;
}

/** Raison de l'inactivité du bouton, ou null s'il est actif. */
export function disabledReason(filter: FilterGroup | null, auditId: string | null): string | null {
  if (!filter || filter.children.length === 0) return "Ajoutez d'abord un filtre à l'explorateur pour l'enregistrer comme contrôle.";
  if (!auditId) return "Aucun audit n'est disponible : lancez un audit pour enregistrer un contrôle.";
  return null;
}
