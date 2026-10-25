/** Lignes de la base -> objets du contrat (dates ISO, doublons lus, niveau validé). */
import { z } from "zod";
import type { OriginalityLevel } from "@/lib/seo/originality/types";
import type { PageDuplicate, PageOriginalityItem, PageOriginalityScan, PageScanStatus } from "./types";

export interface PageScanRow {
  id: string;
  siteId: string;
  status: string;
  origin: string;
  pagesPlanned: number;
  pagesRead: number;
  pagesScored: number;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

export interface PageItemRow {
  id: string;
  scanId: string;
  url: string;
  title: string | null;
  wordCount: number;
  score: number | null;
  level: string | null;
  contentHash: string | null;
  duplicates: string;
  readError: string | null;
}

const STATUSES: readonly PageScanStatus[] = ["RUNNING", "DONE", "FAILED", "CANCELED"];
const LEVELS: readonly OriginalityLevel[] = ["good", "watch", "low"];

const duplicateSchema = z.object({
  kind: z.enum(["PAGE", "DOCUMENT"]),
  url: z.string().nullable().catch(null),
  documentId: z.string().nullable().catch(null),
  label: z.string(),
  sharedWordCount: z.number().catch(0),
  ratio: z.number().catch(0),
});

/** JSON des doublons ; un JSON illisible donne [], une entrée invalide est ignorée. */
export function parseDuplicates(raw: string | null | undefined): PageDuplicate[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: PageDuplicate[] = [];
  for (const entry of data) {
    const parsed = duplicateSchema.safeParse(entry);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

export const parseLevel = (value: string | null | undefined): OriginalityLevel | null =>
  (LEVELS as readonly string[]).includes(value ?? "") ? (value as OriginalityLevel) : null;

export function scanFromRow(row: PageScanRow): PageOriginalityScan {
  return {
    id: row.id,
    status: (STATUSES as readonly string[]).includes(row.status) ? (row.status as PageScanStatus) : "FAILED",
    origin: row.origin === "sitemap" ? "sitemap" : "audit",
    pagesPlanned: row.pagesPlanned,
    pagesRead: row.pagesRead,
    pagesScored: row.pagesScored,
    error: row.error,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

export function itemFromRow(row: PageItemRow): PageOriginalityItem {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    wordCount: row.wordCount,
    score: row.score,
    level: row.score === null ? null : parseLevel(row.level),
    duplicates: parseDuplicates(row.duplicates),
    readError: row.readError,
  };
}
