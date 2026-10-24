/**
 * Production du PDF « Rapport d'originalité » d'un texte : lecture seule (aucune dépense, aucun appel réseau ni IA).
 * Dépendances injectables (site, document, relevé, branding, rendu PDF, horloge) pour tester sans base ni Chromium.
 */
import { HttpError } from "@/lib/http";
import { getBranding } from "@/lib/seo/reports/branding";
import { renderPdf } from "@/lib/seo/reports/pdf/launcher";
import type { ReportBranding } from "@/lib/seo/reports/render/types";
import { getDocument } from "@/lib/seo/writing/documents";
import { loadSite, type WritingSite } from "@/lib/seo/writing/route-kit";
import { htmlToText, type WritingDocumentDto } from "@/lib/seo/writing/types";
import { contentHashOfHtml } from "../fingerprint";
import type { StoredRun } from "../ports";
import { parseReportWithExtras } from "./data";
import { buildOriginalityReportHtml } from "./html";

export const NO_RUN_MESSAGE = "Aucun relevé d'originalité pour ce texte : lancez d'abord l'analyse.";

export interface OriginalityPdfDeps {
  loadSite?: (siteId: string) => Promise<Pick<WritingSite, "name" | "domain">>;
  loadDocument?: (siteId: string, docId: string) => Promise<Pick<WritingDocumentDto, "title" | "content">>;
  /** Dernier relevé du document (createdAt puis id décroissants), null s'il n'y en a pas. */
  findLatestRun?: (documentId: string) => Promise<StoredRun | null>;
  loadBranding?: () => Promise<ReportBranding>;
  renderPdf?: (html: string) => Promise<Buffer | Uint8Array>;
  now?: () => Date;
}

export interface OriginalityPdfResult {
  pdf: Uint8Array;
  fileName: string;
}

async function defaultFindLatestRun(documentId: string): Promise<StoredRun | null> {
  const { prisma } = await import("@/lib/db");
  return prisma.seoOriginalityRun.findFirst({ where: { documentId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
}

async function defaultBranding(): Promise<ReportBranding> {
  const { dto, logo } = await getBranding();
  return { name: dto.name, primaryColor: dto.primaryColor, accentColor: dto.accentColor, logo };
}

/** Nom de fichier sûr : « rapport-originalite-<titre>-<AAAA-MM-JJ>.pdf », lettres minuscules, chiffres et tirets seulement. */
export function reportFileName(title: string, date: Date): string {
  const slug = (title ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/g, "");
  const day = Number.isNaN(date.getTime()) ? "date" : date.toISOString().slice(0, 10);
  return `rapport-originalite-${slug || "texte"}-${day}.pdf`;
}

/** HTML puis PDF du dernier relevé du texte. 404 si le site, le texte ou le relevé n'existe pas. */
export async function produceOriginalityReportPdf(siteId: string, docId: string, deps: OriginalityPdfDeps = {}): Promise<OriginalityPdfResult> {
  const site = await (deps.loadSite ?? loadSite)(siteId);
  const doc = await (deps.loadDocument ?? getDocument)(siteId, docId);
  const row = await (deps.findLatestRun ?? defaultFindLatestRun)(docId);
  const report = row ? parseReportWithExtras(row.report) : null;
  if (!row || !report) throw new HttpError(404, NO_RUN_MESSAGE);

  const stale = row.contentHash !== contentHashOfHtml(doc.content);
  const now = (deps.now ?? (() => new Date()))();
  const branding = await (deps.loadBranding ?? defaultBranding)();
  const html = buildOriginalityReportHtml({
    siteName: site.name,
    siteDomain: site.domain,
    documentTitle: doc.title,
    runAt: row.createdAt,
    generatedAt: now,
    report,
    // Les décalages du relevé ne valent que pour le texte analysé : si le texte a changé, aucun extrait fiable.
    documentText: stale ? null : htmlToText(doc.content),
    stale,
    branding,
  });
  const pdf = await (deps.renderPdf ?? renderPdf)(html);
  return { pdf, fileName: reportFileName(doc.title, now) };
}
