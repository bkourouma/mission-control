import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { SiteCustomCheck } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import type { IssueDraft } from "./checks-logic-types";
import { assertFilterSize, filterSizeError, filterToWhere } from "./page-query";
import { AUDIT_REPORT_IDS, AUDIT_SEVERITIES, type AuditReportId, type AuditSeverity } from "./types";
import { parsePageFilter, type FilterGroup } from "./types-filter";

/**
 * Contrôles personnalisés d'un site : un filtre de l'explorateur de pages enregistré, avec un nom, un niveau et un rapport d'accueil.
 * Une page qui correspond au filtre est un problème (checkId « custom:<id> »). Les filtres sont stockés en JSON texte et
 * toujours relus par parsePageFilter : un filtre devenu illisible ne plante rien, la ligne est renvoyée avec `filterError`
 * et ignorée à l'évaluation.
 */

export const MAX_CUSTOM_CHECKS_PER_SITE = 50;
export const CUSTOM_CHECK_NAME_MAX = 80;
const DEFAULT_BATCH_SIZE = 2000;

export type CustomCheckDto = {
  id: string;
  siteId: string;
  name: string;
  severity: AuditSeverity;
  report: AuditReportId | null;
  /** Nul si le filtre enregistré est illisible (voir `filterError`). */
  filter: FilterGroup | null;
  filterError: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export const customCheckId = (id: string): string => "custom:" + id;

// ─────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────

const nameSchema = z
  .string({ error: "Le nom est obligatoire." })
  .trim()
  .min(1, "Le nom est obligatoire.")
  .max(CUSTOM_CHECK_NAME_MAX, `Le nom compte ${CUSTOM_CHECK_NAME_MAX} caractères au plus.`);
const severitySchema = z.enum(AUDIT_SEVERITIES, { error: "Niveau inconnu (ERROR, WARNING ou NOTICE attendu)." });
const reportSchema = z.enum(AUDIT_REPORT_IDS, { error: "Rapport inconnu." }).nullable();

const filterInputSchema = z.unknown().transform((v, ctx): FilterGroup => {
  const tooBig = filterSizeError(v);
  if (tooBig) {
    ctx.addIssue({ code: "custom", message: tooBig });
    return z.NEVER;
  }
  const r = parsePageFilter(v);
  if (!r.ok) {
    ctx.addIssue({ code: "custom", message: r.error });
    return z.NEVER;
  }
  // Un filtre que la traduction refuserait (ex. jokers LIKE) est refusé dès l'enregistrement.
  try {
    filterToWhere(r.filter);
  } catch (e) {
    ctx.addIssue({ code: "custom", message: e instanceof Error ? e.message : "Filtre non pris en charge." });
    return z.NEVER;
  }
  return r.filter;
});

const createSchema = z.object({
  name: nameSchema,
  severity: severitySchema,
  report: reportSchema.optional(),
  filter: filterInputSchema,
  enabled: z.boolean({ error: "« enabled » doit être vrai ou faux." }).optional(),
});

const patchSchema = z.object({
  name: nameSchema.optional(),
  severity: severitySchema.optional(),
  report: reportSchema.optional(),
  filter: filterInputSchema.optional(),
  enabled: z.boolean({ error: "« enabled » doit être vrai ou faux." }).optional(),
});
export type CustomCheckPatch = z.input<typeof patchSchema>;

function bad(err: z.ZodError): HttpError {
  return new HttpError(400, err.issues[0]?.message ?? "Données invalides.");
}

// ─────────────────────────────────────────────────────────────
// Conversion
// ─────────────────────────────────────────────────────────────

function toDto(row: SiteCustomCheck): CustomCheckDto {
  const parsed = parsePageFilter(row.filter);
  let filter: FilterGroup | null = null;
  let filterError: string | null = null;
  if (parsed.ok) {
    try {
      filterToWhere(parsed.filter);
      filter = parsed.filter;
    } catch (e) {
      filterError = e instanceof Error ? e.message : "Filtre non pris en charge.";
    }
  } else {
    filterError = parsed.error;
  }
  const severity = (AUDIT_SEVERITIES as readonly string[]).includes(row.severity) ? (row.severity as AuditSeverity) : "NOTICE";
  const report = row.report && (AUDIT_REPORT_IDS as readonly string[]).includes(row.report) ? (row.report as AuditReportId) : null;
  return { id: row.id, siteId: row.siteId, name: row.name, severity, report, filter, filterError, enabled: row.enabled, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

// ─────────────────────────────────────────────────────────────
// CRUD
// ─────────────────────────────────────────────────────────────

/** Refuse en 400, AVANT toute validation, un corps dont le filtre est démesuré. */
function guardInput(input: unknown): void {
  if (input !== null && typeof input === "object" && !Array.isArray(input)) assertFilterSize((input as Record<string, unknown>).filter);
}

export async function createCustomCheck(siteId: string, input: unknown): Promise<CustomCheckDto> {
  guardInput(input);
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) throw bad(parsed.error);
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
  const d = parsed.data;
  const id = randomUUID();
  const now = new Date();
  // Comptage ET création en UNE instruction : SQLite sérialise les écritures, donc aucune course possible sur le plafond.
  const inserted = await prisma.$executeRaw`
    INSERT INTO "SiteCustomCheck" ("id", "siteId", "name", "severity", "report", "filter", "enabled", "createdAt", "updatedAt")
    SELECT ${id}, ${siteId}, ${d.name}, ${d.severity}, ${d.report ?? null}, ${JSON.stringify(d.filter)}, ${d.enabled ?? true}, ${now}, ${now}
    WHERE (SELECT COUNT(*) FROM "SiteCustomCheck" WHERE "siteId" = ${siteId}) < ${MAX_CUSTOM_CHECKS_PER_SITE}`;
  if (inserted === 0) {
    throw new HttpError(409, `Un site compte ${MAX_CUSTOM_CHECKS_PER_SITE} contrôles personnalisés au plus.`);
  }
  const row = await prisma.siteCustomCheck.findUnique({ where: { id } });
  if (!row) throw new Error("Contrôle personnalisé créé mais introuvable.");
  return toDto(row);
}

export async function listCustomChecks(siteId: string): Promise<CustomCheckDto[]> {
  const rows = await prisma.siteCustomCheck.findMany({ where: { siteId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map(toDto);
}

export async function getCustomCheck(siteId: string, id: string): Promise<CustomCheckDto> {
  const row = await prisma.siteCustomCheck.findFirst({ where: { id, siteId } });
  if (!row) throw notFound("Contrôle personnalisé");
  return toDto(row);
}

export async function updateCustomCheck(siteId: string, id: string, patch: unknown): Promise<CustomCheckDto> {
  guardInput(patch);
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success) throw bad(parsed.error);
  const existing = await prisma.siteCustomCheck.findFirst({ where: { id, siteId }, select: { id: true } });
  if (!existing) throw notFound("Contrôle personnalisé");
  const d = parsed.data;
  const row = await prisma.siteCustomCheck.update({
    where: { id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.severity !== undefined ? { severity: d.severity } : {}),
      ...(d.report !== undefined ? { report: d.report } : {}),
      ...(d.filter !== undefined ? { filter: JSON.stringify(d.filter) } : {}),
      ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
    },
  });
  return toDto(row);
}

export async function deleteCustomCheck(siteId: string, id: string): Promise<void> {
  const existing = await prisma.siteCustomCheck.findFirst({ where: { id, siteId }, select: { id: true } });
  if (!existing) throw notFound("Contrôle personnalisé");
  await prisma.siteCustomCheck.delete({ where: { id } });
}

// ─────────────────────────────────────────────────────────────
// Évaluation
// ─────────────────────────────────────────────────────────────

/** Contrôles activés dont le filtre est lisible (les autres sont ignorés). */
export async function loadActiveCustomChecks(siteId: string): Promise<CustomCheckDto[]> {
  const rows = await prisma.siteCustomCheck.findMany({ where: { siteId, enabled: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  return rows.map(toDto).filter((c) => c.filter !== null);
}

/** Identifiants des pages de l'audit qui correspondent au filtre, par lots, curseur sur id croissant. */
export async function* customCheckMatches(auditId: string, filter: FilterGroup, batchSize: number = DEFAULT_BATCH_SIZE): AsyncGenerator<number[]> {
  const size = Math.max(1, Math.floor(batchSize));
  const base = filterToWhere(filter);
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({
      where: { AND: [{ auditId }, { id: { gt: cursor } }, base] },
      select: { id: true },
      orderBy: { id: "asc" },
      take: size,
    });
    if (rows.length === 0) return;
    yield rows.map((r) => r.id);
    cursor = rows[rows.length - 1].id;
    if (rows.length < size) return;
  }
}

/** Problèmes à écrire pour un contrôle personnalisé (un par page qui correspond), par lots. Filtre illisible : rien. */
export async function* customIssueDrafts(auditId: string, check: CustomCheckDto, batchSize: number = DEFAULT_BATCH_SIZE): AsyncGenerator<IssueDraft[]> {
  if (!check.filter) return;
  const checkId = customCheckId(check.id);
  for await (const ids of customCheckMatches(auditId, check.filter, batchSize)) {
    yield ids.map((pageId) => ({ checkId, pageId, severity: check.severity, detail: { name: check.name.slice(0, 200) } }));
  }
}

/** Aperçu : nombre de pages de l'audit qui correspondent au filtre. */
export async function previewCustomCheck(auditId: string, filter: FilterGroup): Promise<{ matchCount: number }> {
  const matchCount = await prisma.auditPage.count({ where: { AND: [{ auditId }, filterToWhere(filter)] } });
  return { matchCount };
}
