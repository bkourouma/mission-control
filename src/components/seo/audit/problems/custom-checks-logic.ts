import type { CustomCheckDto } from "@/lib/seo/audit/custom-checks";
import { AUDIT_SEVERITIES, type AuditReportId, type AuditSeverity } from "@/lib/seo/audit/types";
import { getPageField, isFilterGroup, OPERATOR_LABELS, VALUELESS_OPERATORS, type FilterCondition, type FilterGroup, type FilterNode } from "@/lib/seo/audit/types-filter";

/**
 * Logique pure du panneau « Contrôles personnalisés » : vue sérialisable d'un contrôle, phrase lisible du filtre,
 * corps des requêtes PATCH. Seuls des TYPES de custom-checks.ts sont importés (le module serveur ne doit pas atteindre le navigateur).
 */

/** Miroirs des limites de custom-checks.ts (non importables côté client). */
export const CUSTOM_CHECKS_MAX = 50;
export const CUSTOM_CHECK_NAME_LIMIT = 80;

export type CustomCheckView = {
  id: string;
  checkId: string; // « custom:<id> »
  name: string;
  severity: AuditSeverity;
  report: AuditReportId | null;
  enabled: boolean;
  filterError: string | null;
  /** Phrase lisible du filtre ; null si le filtre est illisible. */
  filterSummary: string | null;
  updatedAt: string; // ISO
};

function conditionText(c: FilterCondition): string {
  const label = getPageField(c.field)?.label ?? String(c.field);
  const op = OPERATOR_LABELS[c.op] ?? String(c.op);
  if (VALUELESS_OPERATORS.includes(c.op) || c.value === undefined) return `${label} ${op}`;
  const v = typeof c.value === "boolean" ? (c.value ? "oui" : "non") : typeof c.value === "number" ? String(c.value) : `« ${c.value} »`;
  return `${label} ${op} ${v}`;
}

function nodeText(node: FilterNode, nested: boolean): string {
  if (!isFilterGroup(node)) return conditionText(node);
  const sep = node.combinator === "or" ? " OU " : " ET ";
  const parts = node.children.map((c) => nodeText(c, true));
  const text = parts.join(sep);
  return nested && parts.length > 1 ? `(${text})` : text;
}

/** « Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui » ; groupes imbriqués entre parenthèses. Null si filtre absent ou vide. */
export function filterToSentence(filter: FilterGroup | null | undefined): string | null {
  if (!filter || !Array.isArray(filter.children) || filter.children.length === 0) return null;
  return nodeText(filter, false);
}

export function customCheckToView(dto: CustomCheckDto): CustomCheckView {
  const iso = (d: Date | string): string => {
    const date = d instanceof Date ? d : new Date(d);
    return Number.isNaN(date.getTime()) ? "" : date.toISOString();
  };
  return {
    id: dto.id,
    checkId: "custom:" + dto.id,
    name: dto.name,
    severity: dto.severity,
    report: dto.report,
    enabled: dto.enabled,
    filterError: dto.filterError,
    filterSummary: dto.filterError ? null : filterToSentence(dto.filter),
    updatedAt: iso(dto.updatedAt),
  };
}

// ─────────────── Corps des requêtes ───────────────

export type PatchBodyResult = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

export const buildEnabledPatch = (enabled: boolean): PatchBodyResult => ({ ok: true, body: { enabled } });

export function buildSeverityPatch(severity: string): PatchBodyResult {
  if (!(AUDIT_SEVERITIES as readonly string[]).includes(severity)) return { ok: false, error: "Niveau inconnu." };
  return { ok: true, body: { severity } };
}

export function buildRenamePatch(name: string): PatchBodyResult {
  const n = name.trim();
  if (n.length === 0) return { ok: false, error: "Le nom est obligatoire." };
  if (n.length > CUSTOM_CHECK_NAME_LIMIT) return { ok: false, error: `Le nom compte ${CUSTOM_CHECK_NAME_LIMIT} caractères au plus.` };
  return { ok: true, body: { name: n } };
}

export const customCheckUrl = (siteId: string, id: string): string => `/api/seo/${siteId}/audit/custom-checks/${id}`;
export const customCheckPagesHref = (siteId: string, checkId: string): string => `/seo/${siteId}/audit/problemes?controle=${checkId}`;
export const explorerHref = (siteId: string): string => `/seo/${siteId}/audit/pages`;

export const counterText = (n: number): string => `${n} sur ${CUSTOM_CHECKS_MAX} contrôles`;

/** Date d'affichage « 12 oct. 2026 » depuis un ISO ; « — » si illisible. */
export function updatedLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
}
