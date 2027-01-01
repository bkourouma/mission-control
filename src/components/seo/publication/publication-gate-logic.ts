/**
 * Logique pure du bandeau de garde-fou avant fusion (`PublicationGateBanner`).
 * Aucun import React, Prisma ou Node : utilisable côté serveur et navigateur, testable en unitaire.
 * Conçu exclusivement pour les PR GitHub / recommandations de code (jamais WordPress).
 */
import { unblockAdvice } from "@/lib/seo/publication/advice";
import type { BlockerItem, BlockerSource, PublicationBlockersReport } from "@/lib/seo/publication/types";

export const BLOCKER_SOURCE_LABELS: Record<BlockerSource, string> = {
  audit_issue: "Audit technique",
  structured_issue: "Données structurées",
  seo_alert: "Alerte critique ouverte",
  preflight: "Contrôle avant mise en ligne",
};

/** Le site d'essai montre que la PR n'ajoute pas d'erreur sur les pages testées, pas que le problème a disparu : c'est l'audit suivant qui le dit. */
export const RESOLVED_BY_PR_LABEL = "Correction prévue par cette PR — site d'essai sans nouvelle erreur";

/** `recheck` : la fusion attend, mais seulement parce que le contrôle n'a pas pu aboutir (site injoignable). */
export type PublicationGateTone = "blocked" | "recheck" | "warning" | "resolved" | "none";

export interface PublicationGateViewModel {
  tone: PublicationGateTone;
  role: "alert" | "status" | null;
  title: string;
  summary: string | null;
  blockers: BlockerItem[];
  warnings: BlockerItem[];
  resolvedByPr: BlockerItem[];
  resolvedNote: string | null;
  /** Date et âge de l'audit sur lequel reposent les constats affichés ; null s'ils n'en viennent pas. */
  auditNote: string | null;
  /** Ce qu'il faut faire pour débloquer la fusion ; null si elle n'est pas bloquée. */
  advice: string | null;
}

export interface PublicationGateCarrier {
  kind?: string | null;
  publicationGate?: PublicationBlockersReport | null;
  publicationBlockers?: BlockerItem[];
  publicationWarnings?: BlockerItem[];
}

/** Libellé français de la source d'un constat (audit technique, données structurées, alerte critique, preflight). */
export function blockerSourceLabel(source: BlockerSource): string {
  return BLOCKER_SOURCE_LABELS[source];
}

/**
 * Extrait un `PublicationBlockersReport` depuis un DTO de recommandation du Superviseur.
 * Ignore systématiquement les recommandations qui ne sont pas des PR de code (`CODE`).
 */
export function extractPublicationGateReport(
  carrier: PublicationGateCarrier | null | undefined,
): PublicationBlockersReport | null {
  if (!carrier) return null;
  if (carrier.kind !== undefined && carrier.kind !== null && carrier.kind !== "CODE") return null;
  if (carrier.publicationGate) return carrier.publicationGate;

  const blockers = carrier.publicationBlockers ?? [];
  const warnings = carrier.publicationWarnings ?? [];
  if (blockers.length === 0 && warnings.length === 0) return null;
  return {
    blocked: blockers.length > 0,
    blockers,
    warnings,
    resolvedByPr: [],
  };
}

/** Jour d'une date ISO au format français (UTC), ou null si elle est illisible. */
function jourFr(iso: string): string | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("fr-FR", { timeZone: "UTC" });
}

function buildAuditNote(report: PublicationBlockersReport): string | null {
  const { audit } = report;
  const jour = audit ? jourFr(audit.date) : null;
  if (!audit || !jour) return null;
  const items = [...(report.blockers ?? []), ...(report.warnings ?? []), ...(report.resolvedByPr ?? [])];
  const fromAudit = items.some(
    (i) => i.source === "audit_issue" || i.source === "structured_issue" || i.code.startsWith("new_blocking_issue"),
  );
  if (!fromAudit) return null;
  const age = audit.ageDays === 0 ? "aujourd'hui" : audit.ageDays === 1 ? "hier" : `il y a ${audit.ageDays} jours`;
  return audit.stale
    ? `Dernier audit du site : ${jour} (${age}). Il est trop ancien pour bloquer la fusion : relancez un audit pour confirmer ces constats.`
    : `Dernier audit du site : ${jour} (${age}).`;
}

/**
 * Transforme un `PublicationBlockersReport` en modèle de vue pour `PublicationGateBanner` :
 * - `blocked` (rouge, `role="alert"`) si `blocked === true` ou au moins un bloqueur ;
 * - `recheck` (ambre, `role="status"`) si la fusion attend un contrôle qui n'a pas pu aboutir ou être lu : ce n'est pas une page cassée ;
 * - `warning` (ambre, `role="status"`) si avertissements sans blocage ;
 * - `resolved` (vert rassurant, `role="status"`) si au moins un problème prod est corrigé par cette PR ;
 * - `none` sinon (rien à afficher).
 */
export function buildPublicationGateView(
  report: PublicationBlockersReport | null | undefined,
): PublicationGateViewModel {
  if (!report) {
    return {
      tone: "none",
      role: null,
      title: "",
      summary: null,
      blockers: [],
      warnings: [],
      resolvedByPr: [],
      resolvedNote: null,
      auditNote: null,
      advice: null,
    };
  }

  const blockers = report.blockers ?? [];
  const warnings = report.warnings ?? [];
  const resolvedByPr = report.resolvedByPr ?? [];
  const isBlocked = report.blocked || blockers.length > 0;
  const resolvedNote = resolvedByPr.length > 0 ? RESOLVED_BY_PR_LABEL : null;
  const auditNote = buildAuditNote(report);
  const advice = unblockAdvice(report);

  if (report.unavailable) {
    return {
      tone: "recheck",
      role: "status",
      title: "Contrôle impossible pour l'instant",
      summary: "L'état de la page n'a pas pu être lu : la fusion reste refusée, sans que la page soit en cause.",
      blockers,
      warnings,
      resolvedByPr,
      resolvedNote,
      auditNote,
      advice,
    };
  }

  if (isBlocked && report.inconclusive) {
    return {
      tone: "recheck",
      role: "status",
      title: "Fusion en attente : page à recontrôler",
      summary: "Le contrôle n'a pas pu aboutir (site injoignable ou accès refusé). Rien ne prouve que la page soit cassée.",
      blockers,
      warnings,
      resolvedByPr,
      resolvedNote,
      auditNote,
      advice,
    };
  }

  if (isBlocked) {
    const count = blockers.length;
    const title =
      count > 1
        ? `Fusion bloquée : ${count} problèmes techniques ouverts`
        : count === 1
          ? "Fusion bloquée : 1 problème technique ouvert"
          : "Fusion bloquée par un contrôle technique";
    return {
      tone: "blocked",
      role: "alert",
      title,
      summary: report.override
        ? report.override.reason === "unrelated_errors"
          ? "Cette PR ne corrige aucun de ces problèmes déjà en ligne : elle ne sera pas fusionnée automatiquement."
          : report.override.reason === "preview_outdated"
            ? "Cette PR a reçu un commit depuis son dernier essai : un nouvel essai est attendu avant de la fusionner."
            : report.override.reason === "integration_conflict"
              ? "L'essai de cette PR avec les autres PR du site signale un conflit : il doit être refait avant de la fusionner."
              : "Cette PR doit corriger un problème de la page, mais rien ne prouve qu'un site d'essai l'a contrôlée dans sa version actuelle."
        : "Ces problèmes empêchent de fusionner la proposition de modification (PR).",
      blockers,
      warnings,
      resolvedByPr,
      resolvedNote,
      auditNote,
      advice,
    };
  }

  if (warnings.length > 0) {
    const count = warnings.length;
    const title =
      count > 1
        ? `${count} avertissements techniques à vérifier`
        : "1 avertissement technique à vérifier";
    return {
      tone: "warning",
      role: "status",
      title,
      summary: "Ces avertissements ne bloquent pas la fusion, mais méritent un contrôle avant mise en ligne.",
      blockers: [],
      warnings,
      resolvedByPr,
      resolvedNote,
      auditNote,
      advice,
    };
  }

  if (resolvedByPr.length > 0) {
    const count = resolvedByPr.length;
    const summary =
      count > 1
        ? `Cette PR doit corriger ${count} problèmes déjà en ligne ; le prochain audit le confirmera.`
        : "Cette PR doit corriger un problème déjà en ligne ; le prochain audit le confirmera.";
    return {
      tone: "resolved",
      role: "status",
      title: RESOLVED_BY_PR_LABEL,
      summary,
      blockers: [],
      warnings: [],
      resolvedByPr,
      resolvedNote,
      auditNote,
      advice,
    };
  }

  return {
    tone: "none",
    role: null,
    title: "",
    summary: null,
    blockers: [],
    warnings: [],
    resolvedByPr: [],
    resolvedNote: null,
    auditNote: null,
    advice: null,
  };
}
