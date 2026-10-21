/**
 * Types des lectures et écritures du job d'audit (lot 1), partagés entre la bibliothèque (job-queue.ts, schedule-settings.ts)
 * et les routes d'API. Écrit par le chef du lot 1.
 */
import type { AuditRunSummary, AuditTriggerValue } from "./types";
import type { AuditSiteFactsExtended } from "./site-facts";

export type AuditRunProgress = {
  pagesDiscovered: number;
  pagesCrawled: number;
  /** Plafond de pages de cet audit (réglage au lancement), null si inconnu. */
  maxPages: number | null;
  /** 0-100, null tant que rien n'est connu ; 100 quand l'audit est terminé. */
  percent: number | null;
};

/** Ligne de la liste des audits d'un site. */
export type AuditRunListItem = AuditRunSummary & { progress: AuditRunProgress };

/** Détail d'un audit : résumé + faits du site + réglages utilisés (sans identifiants). */
export type AuditRunDetail = AuditRunListItem & {
  heartbeatAt: Date | null;
  siteFacts: AuditSiteFactsExtended | null;
  /** Réglages utilisés ; `hasCredentials` seulement, jamais d'identifiants. */
  settings: Record<string, unknown> | null;
};

/** Code stable d'un refus 409 (l'écran ne dépend pas du texte du message). */
export type EnqueueRefusalCode = "AUDIT_ALREADY_RUNNING" | "SITE_ARCHIVED";
export type EnqueueResult = { ok: true; audit: AuditRunListItem } | { ok: false; status: 400 | 404 | 409; message: string; code?: EnqueueRefusalCode };
export type CancelResult = { ok: true; audit: AuditRunListItem } | { ok: false; status: 404 | 409; message: string };

export type { AuditTriggerValue };
