import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Prisma, SiteFormSource } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import type { SiteFormInboxDto, SiteFormLead, SiteFormRequestDto } from "./site-forms-types";

const DAY = 86400000;
const SOURCE_ID = /^[A-Za-z0-9_-]{8,100}$/;
const HASH = /^[a-f0-9]{64}$/;
const EXECUTION_ID = /^[A-Za-z0-9_-]{1,100}$/;
const field = z.string().trim().min(1).max(200);
const leadSchema = z.object({
  structure: field,
  volume: field,
  need: field.optional(),
  role: field,
  name: field,
  company: field,
  email: field.email().transform(value => value.toLowerCase()),
  phone: field,
}).strict();

export const siteFormEnvelopeSchema = z.object({
  version: z.literal(1),
  submissionId: z.string().uuid().transform(value => value.toLowerCase()),
  submittedAt: z.string().datetime({ offset: true }),
  source: z.enum(["site-vitrine-cliniquepro", "site-vitrine"]),
  locale: z.enum(["fr", "en"]),
  lead: leadSchema,
}).strict().superRefine((value, ctx) => {
  if (value.source === "site-vitrine-cliniquepro" && !value.lead.need)
    ctx.addIssue({ code: "custom", path: ["lead", "need"], message: "Le besoin est obligatoire pour cette source." });
});

export const siteFormQuerySchema = z.object({
  mode: z.enum(["real", "test"]).default("real"),
  sourceId: z.string().regex(SOURCE_ID).optional(),
  status: z.enum(["NEW", "IN_PROGRESS", "DONE"]).optional(),
  submissionId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
}).strict();
export const siteFormStatusSchema = z.object({ status: z.enum(["NEW", "IN_PROGRESS", "DONE"]) }).strict();

type Source = SiteFormSource & { site: { domain: string; archivedAt: Date | null } };
export interface SiteFormAuthentication {
  sourceId: string;
  isTest: boolean;
  credentialHash: string;
  workflowId: string;
  executionId: string;
}
export interface SiteFormReceipt {
  version: 1;
  accepted: true;
  sourceId: string;
  submissionId: string;
  receiptId: string;
  receivedAt: string;
  duplicate: boolean;
  isTest: boolean;
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const sameHash = (value: string, expected: string | null) => Boolean(expected && HASH.test(expected) && timingSafeEqual(Buffer.from(value, "hex"), Buffer.from(expected, "hex")));
function exactDomain(value: string): string | null {
  try {
    const url = new URL(`https://${value}`);
    return !url.username && !url.password && !url.port && url.pathname === "/" && !url.search && !url.hash && url.hostname === value.toLowerCase()
      ? url.hostname.replace(/^www\./, "") : null;
  } catch { return null; }
}
function validateSource(source: Source, now: Date, isTest: boolean) {
  if (!source.enabled || source.site.archivedAt || !exactDomain(source.domain) || exactDomain(source.domain) !== exactDomain(source.site.domain))
    throw new HttpError(503, "Cette réception n'est pas disponible.");
  if (!HASH.test(source.tokenHash) || (source.testTokenHash && source.tokenHash === source.testTokenHash))
    throw new HttpError(503, "Configuration de réception invalide.");
  if (isTest && (!source.testEnabledUntil || source.testEnabledUntil <= now || source.testEnabledUntil.getTime() > source.updatedAt.getTime() + 4 * 3600000))
    throw new HttpError(401, "Autorisation de recette absente ou expirée.");
}

/** Le mode vient exclusivement du jeton serveur, jamais du JSON fourni par le formulaire. */
export async function authenticateSiteForm(sourceId: string, authorization: string, workflowId: string, executionId: string, now = new Date()): Promise<SiteFormAuthentication> {
  const token = authorization.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!token || !SOURCE_ID.test(sourceId)) throw new HttpError(401, "Authentification de réception requise.");
  const source = await prisma.siteFormSource.findUnique({ where: { id: sourceId }, include: { site: { select: { domain: true, archivedAt: true } } } });
  const credentialHash = sha256(token);
  const isReal = source && sameHash(credentialHash, source.tokenHash);
  const isTest = source && sameHash(credentialHash, source.testTokenHash);
  if (!source || (!isReal && !isTest)) throw new HttpError(401, "Authentification de réception invalide.");
  validateSource(source, now, !isReal);
  if (workflowId !== source.workflowId || !EXECUTION_ID.test(workflowId) || !EXECUTION_ID.test(executionId))
    throw new HttpError(403, "Provenance du workflow invalide.");
  return { sourceId, isTest: !isReal, credentialHash, workflowId, executionId };
}

function revalidateAuthentication(source: Source | null, auth: SiteFormAuthentication, now: Date) {
  if (!source || !sameHash(auth.credentialHash, auth.isTest ? source.testTokenHash : source.tokenHash))
    throw new HttpError(401, "L'autorisation de réception a changé.");
  validateSource(source, new Date(Math.max(now.getTime(), Date.now())), auth.isTest);
  if (source.workflowId !== auth.workflowId) throw new HttpError(403, "Le workflow autorisé a changé.");
}

const receipt = (row: { id: string; sourceId: string; submissionId: string; receivedAt: Date; isTest: boolean }, duplicate: boolean): SiteFormReceipt => ({
  version: 1, accepted: true, sourceId: row.sourceId, submissionId: row.submissionId,
  receiptId: row.id, receivedAt: row.receivedAt.toISOString(), duplicate, isTest: row.isTest,
});

/** Acquittement uniquement après commit ; aucun Contact, événement SEO ou notification n'est créé. */
export async function receiveSiteForm(auth: SiteFormAuthentication, input: unknown, now = new Date()): Promise<SiteFormReceipt> {
  const value = siteFormEnvelopeSchema.parse(input);
  const canonical = JSON.stringify({ source: value.source, locale: value.locale, lead: value.lead });
  const payloadHash = sha256(canonical);
  const key = { sourceId: auth.sourceId, submissionId: value.submissionId, isTest: auth.isTest };
  try {
    return await prisma.$transaction(async tx => {
      const source = await tx.siteFormSource.findUnique({ where: { id: auth.sourceId }, include: { site: { select: { domain: true, archivedAt: true } } } });
      revalidateAuthentication(source, auth, now);
      if (source!.sourceKey !== value.source) throw new HttpError(403, "La source du formulaire ne correspond pas.");
      const existing = await tx.siteFormRequest.findUnique({ where: { sourceId_submissionId_isTest: key } });
      if (existing) {
        if (existing.payloadHash !== payloadHash) throw new HttpError(409, "Cet identifiant correspond à une autre demande.");
        return receipt(existing, true);
      }
      const submittedAt = new Date(value.submittedAt);
      if (submittedAt.getTime() < now.getTime() - DAY || submittedAt.getTime() > now.getTime() + 5 * 60000)
        throw new HttpError(400, "Date de demande hors de la fenêtre autorisée.");
      const created = await tx.siteFormRequest.create({ data: {
        ...key, locale: value.locale, lead: JSON.stringify(value.lead), payloadHash, submittedAt,
        receivedAt: now, workflowId: auth.workflowId, workflowExecutionId: auth.executionId,
      } });
      return receipt(created, false);
    });
  } catch (error) {
    // Deux livraisons concurrentes peuvent atteindre l'index unique ; relire le reçu déjà committé.
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      const source = await prisma.siteFormSource.findUnique({ where: { id: auth.sourceId }, include: { site: { select: { domain: true, archivedAt: true } } } });
      revalidateAuthentication(source, auth, now);
      if (source!.sourceKey !== value.source) throw new HttpError(403, "La source du formulaire ne correspond pas.");
      const existing = await prisma.siteFormRequest.findUnique({ where: { sourceId_submissionId_isTest: key } });
      if (existing && existing.payloadHash === payloadHash) return receipt(existing, true);
      if (existing) throw new HttpError(409, "Cet identifiant correspond à une autre demande.");
    }
    throw error;
  }
}

/** Ne transmet aucun détail de données ou d'exception SQL dans les logs HTTP. */
export function siteFormUnavailable(error: unknown): never {
  if (error instanceof HttpError || error instanceof z.ZodError) throw error;
  throw new HttpError(503, "Réception temporairement indisponible. Réessayez avec le même identifiant.");
}

const requestSelect = {
  id: true, submissionId: true, isTest: true, status: true, locale: true, lead: true, submittedAt: true,
  receivedAt: true, workflowId: true, workflowExecutionId: true,
  source: { select: { id: true, label: true, domain: true, siteId: true } },
} satisfies Prisma.SiteFormRequestSelect;
type RequestRow = Prisma.SiteFormRequestGetPayload<{ select: typeof requestSelect }>;
const dto = (row: RequestRow): SiteFormRequestDto => ({
  ...row, lead: leadSchema.parse(JSON.parse(row.lead)) as SiteFormLead,
  submittedAt: row.submittedAt.toISOString(), receivedAt: row.receivedAt.toISOString(),
});

export async function listSiteFormRequests(input: z.infer<typeof siteFormQuerySchema>): Promise<SiteFormInboxDto> {
  const where: Prisma.SiteFormRequestWhereInput = {
    isTest: input.mode === "test", ...(input.sourceId ? { sourceId: input.sourceId } : {}),
    ...(input.status ? { status: input.status } : {}), ...(input.submissionId ? { submissionId: input.submissionId.toLowerCase() } : {}),
  };
  const pageSize = 50;
  const [requests, total, sources] = await Promise.all([
    prisma.siteFormRequest.findMany({ where, select: requestSelect, orderBy: [{ receivedAt: "desc" }, { id: "desc" }], take: pageSize, skip: (input.page - 1) * pageSize }),
    prisma.siteFormRequest.count({ where }),
    prisma.siteFormSource.findMany({ select: { id: true, label: true, domain: true, enabled: true }, orderBy: { label: "asc" } }),
  ]);
  return { mode: input.mode, requests: requests.map(dto), total, page: input.page, pageSize, sources };
}

export async function updateSiteFormStatus(id: string, input: z.infer<typeof siteFormStatusSchema>) {
  const existing = await prisma.siteFormRequest.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound("Demande");
  const updated = await prisma.siteFormRequest.update({ where: { id }, data: { status: input.status }, select: requestSelect });
  return dto(updated);
}

/** Recette 7 jours ; réel traité depuis 90 jours. Les demandes non traitées sont conservées. */
export async function cleanupSiteFormRequests(now = new Date()) {
  const [test, real] = await prisma.$transaction([
    prisma.siteFormRequest.deleteMany({ where: { isTest: true, receivedAt: { lt: new Date(now.getTime() - 7 * DAY) } } }),
    prisma.siteFormRequest.deleteMany({ where: { isTest: false, status: "DONE", updatedAt: { lt: new Date(now.getTime() - 90 * DAY) } } }),
  ]);
  return { testDeleted: test.count, realDeleted: real.count };
}
