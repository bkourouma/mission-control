/**
 * Logique pure du bandeau de garde-fou avant fusion (`PublicationGateBanner`).
 * Aucun import React, Prisma ou Node : utilisable côté serveur et navigateur, testable en unitaire.
 * Conçu exclusivement pour les PR GitHub / recommandations de code (jamais WordPress).
 */
import type { BlockerItem, BlockerSource, PublicationBlockersReport } from "@/lib/seo/publication/types";

export const BLOCKER_SOURCE_LABELS: Record<BlockerSource, string> = {
  audit_issue: "Audit technique",
  structured_issue: "Données structurées",
  seo_alert: "Alerte critique ouverte",
  preflight: "Contrôle avant mise en ligne",
};

export const RESOLVED_BY_PR_LABEL = "Corrigé par cette PR — validé sur la prévisualisation";

export type PublicationGateTone = "blocked" | "warning" | "resolved" | "none";

export interface PublicationGateViewModel {
  tone: PublicationGateTone;
  role: "alert" | "status" | null;
  title: string;
  summary: string | null;
  blockers: BlockerItem[];
  warnings: BlockerItem[];
  resolvedByPr: BlockerItem[];
  resolvedNote: string | null;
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

/**
 * Transforme un `PublicationBlockersReport` en modèle de vue pour `PublicationGateBanner` :
 * - `blocked` (rouge, `role="alert"`) si `blocked === true` ou au moins un bloqueur ;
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
    };
  }

  const blockers = report.blockers ?? [];
  const warnings = report.warnings ?? [];
  const resolvedByPr = report.resolvedByPr ?? [];
  const isBlocked = report.blocked || blockers.length > 0;
  const resolvedNote = resolvedByPr.length > 0 ? RESOLVED_BY_PR_LABEL : null;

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
      summary: "Corrigez ces problèmes avant de fusionner la proposition de modification (PR).",
      blockers,
      warnings,
      resolvedByPr,
      resolvedNote,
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
    };
  }

  if (resolvedByPr.length > 0) {
    const count = resolvedByPr.length;
    const summary =
      count > 1
        ? `${count} problèmes pré-existants en production sont corrigés par cette PR.`
        : "1 problème pré-existant en production est corrigé par cette PR.";
    return {
      tone: "resolved",
      role: "status",
      title: RESOLVED_BY_PR_LABEL,
      summary,
      blockers: [],
      warnings: [],
      resolvedByPr,
      resolvedNote,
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
  };
}
