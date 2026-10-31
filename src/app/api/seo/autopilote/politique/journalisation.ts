import { recordEvent } from "@/lib/seo/autopilote/journal";
import type { EventSeverity } from "@/lib/seo/autopilote/types";

/** Différences entre deux états de réglages, et événement POLICY_CHANGED correspondant. */

export const FIELD_LABELS: Record<string, string> = {
  enabled: "autopilote",
  mergeEnabled: "fusions automatiques",
  autoApproveKinds: "types d'action approuvés",
  autoApproveSources: "sources approuvées",
  autoApprovePriorities: "priorités approuvées",
  autoApproveEfforts: "efforts approuvés",
  maxApprovalsPerDay: "approbations par jour",
  maxOpenPrs: "propositions de modification (PR) ouvertes",
  maxMergesPerDay: "fusions par jour",
  siteMonthlyBudgetUsd: "budget IA mensuel par site",
  monthlyBudgetUsd: "budget IA mensuel",
  subscriptionMonthlyBudgetUsd: "plafond mensuel (abonnement)",
  authMode: "mode de paiement de l'IA",
  apiUntil: "date de fin du mode API",
  weeklyAnalysis: "analyse hebdomadaire",
  weeklyAnalysisIntervalDays: "jours entre deux analyses",
  protectedPaths: "chemins protégés",
  editorialRulesPaths: "fichiers de règles éditoriales",
  keyPages: "pages clés",
  deployWorkflow: "fichier de mise en ligne (workflow)",
  deployTimeoutMinutes: "attente du déploiement (minutes)",
  postDeploySettleSeconds: "pause avant le contrôle en ligne (secondes)",
  eventMinIntervalMinutes: "délai entre deux passages sur événement (minutes)",
};

export interface Change {
  de: unknown;
  vers: unknown;
}

/** Égalité profonde ; les listes sont comparées sans tenir compte de l'ordre (absent et null sont équivalents). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const rest = [...b];
    for (const x of a) {
      const i = rest.findIndex((y) => sameValue(x, y));
      if (i === -1) return false;
      rest.splice(i, 1);
    }
    return true;
  }
  return Object.is(a ?? null, b ?? null);
}

/** Champs réellement modifiés parmi ceux du correctif. */
export function diffFields(before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]): Record<string, Change> {
  const changes: Record<string, Change> = {};
  for (const k of keys) {
    if (!sameValue(before[k], after[k])) changes[k] = { de: before[k] ?? null, vers: after[k] ?? null };
  }
  return changes;
}

function show(v: unknown): string {
  if (v === null || v === undefined) return "hérité";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (Array.isArray(v)) return v.length === 0 ? "aucun" : v.length > 3 ? `${v.length} éléments` : v.join(", ");
  return String(v);
}

function describe(key: string, c: Change): string {
  if (key === "enabled") return c.vers === true ? "autopilote activé" : c.vers === false ? "autopilote coupé" : "autopilote : hérité";
  if (key === "mergeEnabled") return c.vers === true ? "fusions automatiques activées" : c.vers === false ? "fusions automatiques coupées" : "fusions automatiques : hérité";
  return `${FIELD_LABELS[key] ?? key} ${show(c.de)} → ${show(c.vers)}`;
}

export function changeSeverity(changes: Record<string, Change>): EventSeverity {
  return changes.enabled?.vers === false || changes.mergeEnabled?.vers === false ? "WARNING" : "INFO";
}

export function changeMessage(changes: Record<string, Change>, siteName?: string): string {
  const where = siteName ? ` pour ${siteName}` : "";
  return `Réglages de l'autopilote modifiés par vous${where} : ${Object.entries(changes).map(([k, c]) => describe(k, c)).join(" ; ")}.`;
}

/** Journalise un événement POLICY_CHANGED s'il y a eu un changement (recordEvent ne lève jamais). */
export async function logPolicyChange(changes: Record<string, Change>, opts: { siteId?: string; siteName?: string } = {}): Promise<void> {
  if (Object.keys(changes).length === 0) return;
  await recordEvent({
    type: "POLICY_CHANGED",
    actor: "USER",
    severity: changeSeverity(changes),
    siteId: opts.siteId,
    message: changeMessage(changes, opts.siteName),
    detail: { changes },
  });
}
