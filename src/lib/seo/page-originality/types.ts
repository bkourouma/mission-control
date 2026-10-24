/**
 * Contrat partagé de l'originalité des pages publiées (phase 3, lot 0). Ne pas modifier sans accord du superviseur :
 * le lot 4 (service, routes, écran) et le lot 3 (rapports) en dépendent.
 */
import type { OriginalityLevel } from "../originality/types";

export const PAGE_SCAN_MAX_PAGES = 100;
export const PAGE_SCAN_MAX_SCANS = 5;
export type PageScanStatus = "RUNNING" | "DONE" | "FAILED" | "CANCELED";
export interface PageDuplicate { kind: "PAGE" | "DOCUMENT"; url: string | null; documentId: string | null; label: string; sharedWordCount: number; ratio: number /* 0-1 */; }
export interface PageOriginalityItem { id: string; url: string; title: string | null; wordCount: number; score: number | null; level: OriginalityLevel | null; duplicates: PageDuplicate[]; readError: string | null; }
export interface PageOriginalityScan { id: string; status: PageScanStatus; origin: "audit" | "sitemap"; pagesPlanned: number; pagesRead: number; pagesScored: number; error: string | null; startedAt: string; finishedAt: string | null; }
export interface PageOriginalityOverview { scan: PageOriginalityScan | null; items: PageOriginalityItem[]; total: number; }
