/**
 * Contrôles de données structurées (balisage) : branchent le validateur pur (`structured-validate.ts`) sur le registre des
 * contrôles de page, et transforment ses constats en lignes `AuditStructuredIssue`.
 * Le résultat du validateur est mémoïsé par objet page : les six contrôles et l'écriture des lignes le partagent.
 */
import { isHtmlPage } from "./checks-logic-helpers";
import type { CheckDetail, EffectiveCheck, PageCheckFn, PageCheckRegistry, PageRow } from "./checks-logic-types";
import {
  STRUCTURED_KINDS,
  STRUCTURED_KIND_CHECK,
  STRUCTURED_ROW_LIMITS,
  type StructuredFinding,
  type StructuredIssueRow,
  type StructuredKind,
} from "./structured-types";
import { validateStructuredData } from "./structured-validate";

const DETAIL_MAX = 5;
const MESSAGE_MAX = 200;

const memo = new WeakMap<PageRow, StructuredFinding[]>();

/** Constats du validateur pour une page HTML lue ; ne lève jamais ; calculé une seule fois par objet page. */
export function structuredFindingsForPage(page: PageRow): StructuredFinding[] {
  const cached = memo.get(page);
  if (cached) return cached;
  let findings: StructuredFinding[] = [];
  if (isHtmlPage(page)) {
    try {
      const out = validateStructuredData({ doc: page.schemaItems ?? null, jsonInvalidCount: page.schemaInvalidCount });
      findings = Array.isArray(out) ? out : [];
    } catch {
      findings = [];
    }
  }
  memo.set(page, findings);
  return findings;
}

const truncate = (s: string): string => (s.length > MESSAGE_MAX ? s.slice(0, MESSAGE_MAX) : s);

function checkFor(kind: StructuredKind): PageCheckFn {
  return (page): CheckDetail | null => {
    const found = structuredFindingsForPage(page).filter((f) => f.kind === kind);
    if (found.length === 0) return null;
    const types = [...new Set(found.map((f) => f.type))].slice(0, DETAIL_MAX);
    const items = found.slice(0, DETAIL_MAX).map((f) => ({ type: f.type, property: f.property, message: truncate(f.message) }));
    return { count: found.length, types, items };
  };
}

export const STRUCTURED_PAGE_CHECKS: PageCheckRegistry = Object.fromEntries(
  STRUCTURED_KINDS.filter((k) => k !== "json-invalid").map((k) => [STRUCTURED_KIND_CHECK[k], checkFor(k)]),
);

/**
 * Lignes `AuditStructuredIssue` d'une page : seulement pour les contrôles activés du site, gravité « error » si le niveau effectif
 * est ERROR (sinon « warning »), erreurs d'abord, au plus `perPage` lignes et jamais plus que `remaining`.
 */
export function structuredRowsFor(page: PageRow, checks: EffectiveCheck[], remaining: number): StructuredIssueRow[] {
  const limit = Math.min(STRUCTURED_ROW_LIMITS.perPage, remaining);
  if (!(limit > 0)) return [];
  const byId = new Map(checks.map((c) => [c.id, c]));
  const rows: StructuredIssueRow[] = [];
  for (const f of structuredFindingsForPage(page)) {
    const check = byId.get(STRUCTURED_KIND_CHECK[f.kind]);
    if (!check || !check.enabled) continue;
    rows.push({
      pageId: page.id,
      type: f.type,
      property: f.property,
      severity: check.severity === "ERROR" ? "error" : "warning",
      code: f.code,
      syntax: f.syntax,
      message: f.message,
      value: f.value,
    });
  }
  const errors = rows.filter((r) => r.severity === "error");
  const warnings = rows.filter((r) => r.severity === "warning");
  return [...errors, ...warnings].slice(0, limit);
}
