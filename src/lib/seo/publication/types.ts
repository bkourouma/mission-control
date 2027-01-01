/**
 * Contrat du moteur Preflight technique et de l'évaluateur de blocages avant mise en ligne (Volet 2 — pages web / PR GitHub).
 * TypeScript pur : aucun import de Prisma ni de Node, utilisable côté serveur et navigateur.
 */
import type { SiteScope } from "@/lib/seo/types";

export const PREFLIGHT_CHECK_IDS = [
  "http_status",
  "noindex_meta",
  "noindex_header",
  "canonical",
  "sitemap",
  "internal_links",
  "hreflang",
] as const;

export type PreflightCheckId = (typeof PREFLIGHT_CHECK_IDS)[number];

export type PreflightCheckStatus = "pass" | "warn" | "error" | "skipped";

export interface PreflightCheckResult {
  id: PreflightCheckId;
  status: PreflightCheckStatus;
  /** Phrase écrite par le serveur ; toute donnée externe vit dans `details`, bornée. */
  message: string;
  details?: Record<string, unknown>;
}

export interface PreflightSummary {
  errors: number;
  warnings: number;
  passed: number;
}

export interface PreflightReport {
  url: string;
  /** Instant ISO 8601 de la vérification. */
  checkedAt: string;
  /** Vrai si aucun contrôle n'est en statut « error ». */
  passed: boolean;
  httpStatus: number | null;
  checks: PreflightCheckResult[];
  summary: PreflightSummary;
  truncated?: boolean;
}

export const BLOCKER_SOURCES = [
  "audit_issue",
  "structured_issue",
  "seo_alert",
  "preflight",
] as const;

export type BlockerSource = (typeof BLOCKER_SOURCES)[number];

export type BlockerSeverity = "error" | "warning";

export interface BlockerItem {
  source: BlockerSource;
  severity: BlockerSeverity;
  code: string;
  message: string;
  pageUrl?: string;
  ignoredByFix?: boolean;
}

export interface PublicationBlockersReport {
  blocked: boolean;
  blockers: BlockerItem[];
  warnings: BlockerItem[];
  resolvedByPr: BlockerItem[];
}

/** Informations minimales d'un site nécessaires au preflight. */
export interface PreflightSite {
  id?: string;
  domain: string;
  scope?: SiteScope;
  scopeValue?: string;
}
