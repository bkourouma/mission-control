/**
 * Lecture des constats de données structurées (partagée par les routes `problemes` et `export`).
 * Tri : erreurs d'abord (« error » < « warning »), puis type, adresse de la page, identifiant.
 */
import { prisma } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { SCHEMA_SYNTAXES, type SchemaSyntax, type StructuredSeverity } from "@/lib/seo/audit/structured-types";
import type { StructuredIssueView, StructuredQuery } from "@/components/seo/audit/structured/structured-logic";

export const STRUCTURED_ISSUE_ORDER: Prisma.AuditStructuredIssueOrderByWithRelationInput[] = [
  { severity: "asc" },
  { type: "asc" },
  { page: { url: "asc" } },
  { id: "asc" },
];

export const STRUCTURED_ISSUE_SELECT = {
  id: true,
  pageId: true,
  type: true,
  property: true,
  severity: true,
  code: true,
  syntax: true,
  message: true,
  value: true,
  page: { select: { url: true } },
} satisfies Prisma.AuditStructuredIssueSelect;

type IssueRow = Prisma.AuditStructuredIssueGetPayload<{ select: typeof STRUCTURED_ISSUE_SELECT }>;

/**
 * Filtre. `contains` de Prisma n'échappe pas % ni _ sur SQLite : si la recherche en contient, les pages sont trouvées par
 * `instr` (sous-chaîne littérale, sans joker) et le filtre devient une liste d'identifiants de pages.
 */
export async function structuredIssueWhere(auditId: string, q: Pick<StructuredQuery, "type" | "severity" | "syntax" | "page">): Promise<Prisma.AuditStructuredIssueWhereInput> {
  const where: Prisma.AuditStructuredIssueWhereInput = { auditId };
  if (q.type) where.type = q.type;
  if (q.severity) where.severity = q.severity;
  if (q.syntax) where.syntax = q.syntax;
  if (q.page) {
    if (/[%_]/.test(q.page)) {
      const found = await prisma.$queryRaw<{ id: number }[]>`SELECT id FROM "AuditPage" WHERE "auditId" = ${auditId} AND instr(lower("url"), ${q.page}) > 0`;
      where.pageId = { in: found.map((r) => Number(r.id)) };
    } else {
      where.page = { url: { contains: q.page } }; // SQLite : insensible à la casse (ASCII)
    }
  }
  return where;
}

export function toIssueView(r: IssueRow): StructuredIssueView {
  return {
    id: r.id,
    pageId: r.pageId,
    pageUrl: r.page.url,
    type: r.type,
    property: r.property,
    severity: (r.severity === "error" ? "error" : "warning") as StructuredSeverity,
    code: r.code,
    syntax: (SCHEMA_SYNTAXES as readonly string[]).includes(r.syntax ?? "") ? (r.syntax as SchemaSyntax) : null,
    message: r.message,
    value: r.value,
  };
}

export async function listStructuredIssues(auditId: string, q: StructuredQuery): Promise<{ total: number; rows: StructuredIssueView[] }> {
  const where = await structuredIssueWhere(auditId, q);
  const [total, rows] = await Promise.all([
    prisma.auditStructuredIssue.count({ where }),
    prisma.auditStructuredIssue.findMany({
      where,
      orderBy: STRUCTURED_ISSUE_ORDER,
      skip: (q.pageNumber - 1) * q.pageSize,
      take: q.pageSize,
      select: STRUCTURED_ISSUE_SELECT,
    }),
  ]);
  return { total, rows: rows.map(toIssueView) };
}
