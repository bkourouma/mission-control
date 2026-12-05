/**
 * Ce qui a réellement servi à fixer la priorité d'une idée d'audit (« audit-issue »). PUR : aucun import de Prisma ni de Node
 * (importé par l'écran). Lecture seule : ne change ni la priorité, ni le titre, ni la clé, ni le tri des idées.
 *
 * La priorité technique part de la gravité et ne descend d'un cran que si les impressions Search Console des pages concernées
 * sont connues et très faibles (voir `technicalPriority`). Elle reste celle de la gravité pour :
 *  - un contrôle de VISIBILITY_SUPPRESSING_CHECKS ou un contrôle personnalisé (« custom:… ») ;
 *  - un contrôle dont les impressions sont inconnues (Search Console non relié, contrôle de site).
 */
import type { IdeaRationale } from "./types";

/**
 * Contrôles dont le défaut supprime la visibilité : la page n'a pas d'impressions justement à cause du défaut. Ils gardent
 * le plafond de leur gravité (jamais de descente d'un cran faute d'impressions). Source unique, réexportée par `generators-audit`.
 */
export const VISIBILITY_SUPPRESSING_CHECKS: readonly string[] = [
  // Réponse HTTP, redirections et profondeur
  "page-http-4xx", "page-http-5xx", "page-no-response", "page-redirect-permanent", "page-redirect-temporary",
  "redirect-chain", "redirect-loop", "redirect-to-error", "page-too-deep", "page-orphan",
  // Sitemap
  "sitemap-url-error", "sitemap-url-redirected", "sitemap-url-noindex", "sitemap-url-blocked", "page-not-in-sitemap", "gsc-known-not-crawled",
  // robots.txt et certificat
  "robots-invalid", "robots-blocks-all", "robots-blocks-important-page", "page-blocked-by-robots", "robots-sitemap-unreachable",
  "cert-expired", "cert-hostname-mismatch",
  // hreflang
  "hreflang-target-error", "hreflang-target-redirected", "hreflang-target-noindex", "hreflang-target-canonical-other",
  // Canonique, indexation, doublons
  "canonical-other", "canonical-to-error", "canonical-to-redirect", "canonical-to-noindex", "canonical-chain",
  "page-noindex", "content-duplicate", "content-near-duplicate",
];

export const AUDIT_CUSTOM_CHECK_PREFIX = "custom:";

/**
 *  - « impressions » : les impressions Search Console des pages ont pu servir ;
 *  - « severity-custom » : gravité seule, contrôle personnalisé (« custom:… ») ;
 *  - « severity-visibility » : gravité seule, car le défaut supprime la visibilité ;
 *  - « severity-no-impressions » : gravité seule, impressions non disponibles pour ce contrôle ;
 *  - « unknown » : idée ancienne dont la justification ne le dit pas.
 */
export type AuditPriorityBasis = "impressions" | "severity-custom" | "severity-visibility" | "severity-no-impressions" | "unknown";

/** Contrôle d'audit encodé dans la clé `idea:<site>:audit-issue:<contrôle>` ; null pour une autre clé. */
export function auditCheckOfDedupKey(dedupKey: string | null | undefined): string | null {
  if (!dedupKey) return null;
  const parts = dedupKey.split(":");
  if (parts.length < 4 || parts[0] !== "idea" || parts[2] !== "audit-issue") return null;
  const raw = parts.slice(3).join(":");
  try {
    return decodeURIComponent(raw) || null;
  } catch {
    return raw || null;
  }
}

/** Base de la priorité d'une idée ; null pour toute règle autre que « audit-issue ». Ne lève jamais. */
export function auditPriorityBasis(rule: string | null | undefined, dedupKey: string | null | undefined, rationale: IdeaRationale): AuditPriorityBasis | null {
  if (rule !== "audit-issue") return null;
  const check = auditCheckOfDedupKey(dedupKey);
  if (check !== null && check.startsWith(AUDIT_CUSTOM_CHECK_PREFIX)) return "severity-custom";
  if (check !== null && VISIBILITY_SUPPRESSING_CHECKS.includes(check)) return "severity-visibility";
  if (!Object.prototype.hasOwnProperty.call(rationale, "impressions_concernees")) return "unknown";
  const imp = rationale.impressions_concernees;
  return typeof imp === "number" && Number.isFinite(imp) ? "impressions" : "severity-no-impressions";
}
