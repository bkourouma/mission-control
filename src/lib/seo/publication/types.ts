/**
 * Contrat du moteur Preflight technique et de l'évaluateur de blocages avant mise en ligne (Volet 2 — pages web / PR GitHub).
 * TypeScript pur : aucun import de Prisma ni de Node, utilisable côté serveur et navigateur.
 */
import type { SiteScope } from "@/lib/seo/types";

export const PREFLIGHT_CHECK_IDS = [
  "http_status",
  "noindex_meta",
  "noindex_header",
  "robots_txt",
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
  /**
   * Présent (vrai) quand le contrôle n'a pas pu conclure : délai dépassé, site injoignable, accès refusé à notre robot, lecture
   * partielle. Le constat est « à revérifier », jamais une preuve que la page est cassée.
   */
  inconclusive?: true;
}

export interface PreflightSummary {
  errors: number;
  warnings: number;
  passed: number;
}

export interface PreflightReport {
  /** Adresse réellement lue (préversion ou production). */
  url: string;
  /** Adresse de production attendue ; présente seulement si le contrôle a porté sur une préversion. */
  publicUrl?: string;
  /** Instant ISO 8601 de la vérification. */
  checkedAt: string;
  /** Vrai si aucun contrôle n'est en statut « error ». */
  passed: boolean;
  /**
   * Vrai si `passed` est faux UNIQUEMENT parce que la page n'a pas pu être lue (site injoignable, 5xx passager). Trois états :
   *  - `passed` : rien de bloquant ;
   *  - `!passed && inconclusive` : à retenter plus tard, ce n'est ni un feu vert ni une page cassée ;
   *  - `!passed && !inconclusive` : défaut constaté.
   */
  inconclusive: boolean;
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
  /** Le contrôle n'a pas pu conclure (voir `PreflightCheckResult.inconclusive`). */
  inconclusive?: true;
  /** Date du constat (ISO 8601) : fin de l'audit, ou relevé d'originalité. */
  observedAt?: string;
}

/** Audit sur lequel reposent les constats `audit_issue` et `structured_issue`. */
export interface BlockersAuditInfo {
  /** Fin de l'audit (ISO 8601) ; à défaut, son début. */
  date: string;
  ageDays: number;
  /** Audit trop ancien : ses constats ne bloquent plus, ils sont classés en avertissements. */
  stale: boolean;
}

export interface PublicationBlockersReport {
  /** Vrai dès qu'il reste un élément dans `blockers`, y compris non conclu : ne jamais fusionner quand `blocked` est vrai. */
  blocked: boolean;
  /** Vrai si tous les blocages sont non conclus (site injoignable) : retenter plus tard au lieu de refuser la pull request. */
  inconclusive?: boolean;
  /** Présent quand le garde-fou lui-même n'a pas pu être évalué (erreur de lecture) : ni feu vert, ni défaut constaté. */
  unavailable?: true;
  /**
   * La PR corrige un blocage ouvert de la page et n'est admise que grâce à son site d'essai (prévisualisation) : l'appelant qui
   * fusionne doit s'assurer que celui-ci porte bien sur le commit actuel de la PR.
   */
  reliesOnPreview?: true;
  /**
   * La PR corrige un blocage ouvert de la page et il ne lui manque qu'un site d'essai sans nouvelle erreur : aucun (`missing`), ou fait
   * sur un commit plus ancien (`outdated`). Une personne peut alors décider de passer outre.
   */
  awaitingPreview?: "missing" | "outdated";
  /** Dernier audit exploitable du site ; absent s'il n'y en a pas. */
  audit?: BlockersAuditInfo;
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
