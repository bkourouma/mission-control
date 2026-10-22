/**
 * Logique pure des réglages d'un contrôle (activer, désactiver, changer le niveau) : regroupement par rapport, état,
 * corps du PATCH, messages. Aucune dépendance React ; seul `patchCheckSetting` appelle le réseau (fetch simulé en test).
 * Route : PATCH /api/seo/{siteId}/audit/checks/{checkId}, corps `{ enabled?, severity? }` (`severity: null` rétablit le niveau
 * par défaut) ; réponse 202 `{ check, recalculating: true }` (200 sans audit lisible) ; erreur `{ error: "message français" }`.
 */
import { api, ApiError } from "@/lib/api-client";
import type { CheckState } from "@/lib/seo/audit/checks-logic-settings";
import {
  AUDIT_REPORT_IDS,
  AUDIT_REPORT_LABELS,
  AUDIT_SEVERITIES,
  AUDIT_SEVERITY_LABELS,
  type AuditReportId,
  type AuditSeverity,
} from "@/lib/seo/audit/types";

/** Un contrôle du catalogue tel qu'il s'applique au site (sérialisable : passe du serveur au client). */
export type CheckView = {
  id: string;
  label: string;
  report: AuditReportId;
  scope: "page" | "site";
  defaultSeverity: AuditSeverity;
  /** Niveau effectif (réglage du site, sinon niveau par défaut). */
  severity: AuditSeverity;
  enabled: boolean;
  informational: boolean;
};

/** Ce que l'utilisateur change : l'état, le niveau, ou le retour au niveau par défaut. */
export type CheckChange = { kind: "enabled"; enabled: boolean } | { kind: "severity"; severity: AuditSeverity } | { kind: "reset" };

export type CheckPatchBody = { enabled?: boolean; severity?: AuditSeverity | null };

export const MSG_SAVED = "Réglage enregistré";
export const MSG_SAVED_RECALC = "Réglage enregistré : recalcul de l'audit en cours";
export const MSG_PATCH_FAILED = "Le réglage n'a pas pu être enregistré. Réessayez dans un instant.";
export const MSG_PATCH_UNEXPECTED = "Réponse inattendue du serveur pour ce réglage.";
export const MSG_INFORMATIONAL = "Contrôle informatif : il n'a ni niveau ni état à régler.";

/** `CheckState` (lecture serveur) → contrôle sérialisable ; les textes d'explication viennent du catalogue côté client. */
export function checkStateToView(c: CheckState): CheckView {
  return {
    id: c.id,
    label: c.label,
    report: c.report,
    scope: c.scope,
    defaultSeverity: c.defaultSeverity,
    severity: c.severity,
    enabled: c.enabled,
    informational: c.informational,
  };
}

export type CheckGroup = { report: AuditReportId; label: string; checks: CheckView[] };

/** Contrôles regroupés par rapport (ordre des rapports, puis ordre reçu) ; les rapports vides sont omis. */
export function groupChecksByReport(checks: readonly CheckView[]): CheckGroup[] {
  return AUDIT_REPORT_IDS.map((report) => ({
    report,
    label: AUDIT_REPORT_LABELS[report],
    checks: checks.filter((c) => c.report === report),
  })).filter((g) => g.checks.length > 0);
}

/** Contrôles désactivés (un contrôle informatif n'est jamais désactivable). */
export function disabledChecks(checks: readonly CheckView[]): CheckView[] {
  return checks.filter((c) => !c.enabled && !c.informational);
}

/** Vrai si le niveau effectif diffère du niveau par défaut (le bouton « Rétablir » n'a de sens que dans ce cas). */
export function isSeverityOverridden(c: Pick<CheckView, "severity" | "defaultSeverity">): boolean {
  return c.severity !== c.defaultSeverity;
}

/** « Niveau par défaut : Avertissement ». */
export function defaultSeverityText(c: Pick<CheckView, "defaultSeverity">): string {
  return `Niveau par défaut : ${AUDIT_SEVERITY_LABELS[c.defaultSeverity]}`;
}

/** État en une phrase : « Activé · Niveau : Erreur », « Désactivé », « Informatif ». */
export function checkStatusText(c: CheckView): string {
  if (c.informational) return "Informatif";
  if (!c.enabled) return "Désactivé";
  return `Activé · Niveau : ${AUDIT_SEVERITY_LABELS[c.severity]}${isSeverityOverridden(c) ? " (modifié)" : ""}`;
}

/** Corps du PATCH. Choisir le niveau par défaut revient à rétablir (`severity: null`), pour ne pas laisser de réglage inutile. */
export function buildPatchBody(c: Pick<CheckView, "defaultSeverity">, change: CheckChange): CheckPatchBody {
  switch (change.kind) {
    case "enabled":
      return { enabled: change.enabled };
    case "severity":
      return { severity: change.severity === c.defaultSeverity ? null : change.severity };
    case "reset":
      return { severity: null };
  }
}

/** Valide la valeur d'un sélecteur de niveau. */
export function parseSeverity(value: string): AuditSeverity | null {
  return (AUDIT_SEVERITIES as readonly string[]).includes(value) ? (value as AuditSeverity) : null;
}

export function patchCheckUrl(siteId: string, checkId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/audit/checks/${encodeURIComponent(checkId)}`;
}

/** Lit la réponse du PATCH ; une réponse sans objet lève une erreur française. */
export function parsePatchResponse(raw: unknown): { recalculating: boolean } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(MSG_PATCH_UNEXPECTED);
  return { recalculating: (raw as Record<string, unknown>).recalculating === true };
}

export function patchSuccessMessage(recalculating: boolean): string {
  return recalculating ? MSG_SAVED_RECALC : MSG_SAVED;
}

/** Message affiché près du contrôle : celui du serveur (déjà en français), sinon un message générique (jamais de trace). */
export function patchErrorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message.trim() || MSG_PATCH_FAILED;
  if (e instanceof Error && e.message === MSG_PATCH_UNEXPECTED) return e.message;
  return MSG_PATCH_FAILED;
}

/** Enregistre un réglage de contrôle. Lève `ApiError` (message du serveur) ou `Error` (réponse inattendue). */
export async function patchCheckSetting(siteId: string, checkId: string, body: CheckPatchBody): Promise<{ recalculating: boolean }> {
  const raw = await api<unknown>(patchCheckUrl(siteId, checkId), { method: "PATCH", body });
  return parsePatchResponse(raw);
}
