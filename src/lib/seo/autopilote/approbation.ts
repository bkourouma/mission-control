/**
 * Approbation automatique des recommandations qui correspondent à la politique : décision pure (`evaluateAutoApproval`), puis
 * application par le chemin « Appliquer » existant (`runAutoApproval`).
 *
 * Ordre d'évaluation (la première règle qui refuse l'emporte) :
 *  1. politique inactive : KILL_SWITCH, SITE_DISABLED, REPO_NOT_LINKED (`policy.inactiveReason`) ;
 *  2. type : EXTERNAL_MANUAL jamais approuvé, puis type absent de la politique -> KIND_NOT_ALLOWED ;
 *  3. source : source jamais approuvée automatiquement (POSITIONS, `NEVER_AUTO_APPROVED_SOURCES`), puis source absente de la
 *     politique, puis alerte fondée sur un relevé de positions (`NEVER_AUTO_APPROVED_ALERT_KINDS`) -> SOURCE_NOT_ALLOWED ;
 *     4. priorité -> PRIORITY_NOT_ALLOWED ; 5. effort -> EFFORT_NOT_ALLOWED ;
 *  6. décision humaine antérieure (statut autre que PROPOSED, réouverture à la main, retour arrière, attente d'une personne)
 *     -> ALREADY_HANDLED ;
 *  7. plafond d'approbations du jour -> CAP_APPROVALS_PER_DAY ;
 *  8. plafond de pull requests ouvertes (types CODE seulement) -> CAP_OPEN_PRS ;
 *  9. budget IA du site -> CAP_SITE_BUDGET ; 10. budget IA global du mode courant -> CAP_GLOBAL_BUDGET ;
 * 11. verdict de budget fourni par `checkAiBudget` (mode, date de bascule) -> sa règle, à défaut CAP_GLOBAL_BUDGET.
 * Aucune règle ne dépend de l'horloge.
 */
import { prisma } from "@/lib/db";
import { evidenceApprovalGate } from "../operations/preuves";
import { captureOutcomeBaseline } from "../operations/effets";
import { assertSiteCapability } from "../operations/capacites";
import { buildRecommendationPriorities } from "../operations/diagnostic";
import { maskSecrets } from "../superviseur/masque";
import { OCCUPYING_STATUSES } from "../superviseur/executeurs/plafonds";
import { applyRecommendation } from "../superviseur/executeurs/appliquer";
import { ApplyError, type ApplyResult } from "../superviseur/executeurs/types";
import { getRecommendation, toRecommendation } from "../superviseur/store";
import type { Recommendation, RecommendationEffort, RecommendationPriority } from "../superviseur/types";
import { checkAiBudget } from "./authentification";
import { isAutopilotCycleEnabled } from "./config";
import { countApprovalsToday, getRecState, patchRecState } from "./etat-reco";
import { hasEventSince, listEvents, recordEvent } from "./journal";
import { listEffectivePolicies } from "./politique";
import {
  AUTOPILOT_RULE_LABELS,
  NEVER_AUTO_APPROVED_ALERT_KINDS,
  NEVER_AUTO_APPROVED_KINDS,
  NEVER_AUTO_APPROVED_SOURCES,
  type ApprovalCounters,
  type ApprovalDecision,
  type ApprovalInput,
  type AutopilotEventInput,
  type AutopilotRule,
  type EffectiveAutopilotPolicy,
  type StepContext,
  type StepOutcome,
} from "./types";

/** Verdict de `checkAiBudget` (mode d'authentification, plafond du mois, date de bascule). */
export interface BudgetVerdict {
  ok: boolean;
  rule: AutopilotRule | null;
  message: string;
}

const refuse = (rule: AutopilotRule, detail?: string): ApprovalDecision => ({
  approve: false,
  rule,
  message: detail ? `${AUTOPILOT_RULE_LABELS[rule]} (${detail}).` : `${AUTOPILOT_RULE_LABELS[rule]}.`,
});

/** Type de l'alerte d'origine des recommandations de source ALERT (`sourceRef` = identifiant de l'alerte), par recommandation. */
async function alertKindsOf(recs: readonly Pick<Recommendation, "id" | "source" | "sourceRef">[]): Promise<Map<string, string>> {
  const fromAlerts = recs.filter((r) => r.source === "ALERT" && r.sourceRef);
  if (fromAlerts.length === 0) return new Map();
  const alerts = await prisma.seoAlert.findMany({ where: { id: { in: fromAlerts.map((r) => r.sourceRef as string) } }, select: { id: true, kind: true } });
  const kindOfAlert = new Map(alerts.map((a) => [a.id, a.kind]));
  const out = new Map<string, string>();
  for (const r of fromAlerts) {
    const kind = kindOfAlert.get(r.sourceRef as string);
    if (kind) out.set(r.id, kind);
  }
  return out;
}

/** Décision d'approbation, pure. Le verdict de budget est facultatif : sans lui, seuls les plafonds chiffrés de `counters` jouent. */
export function evaluateAutoApproval(input: ApprovalInput, budget?: BudgetVerdict): ApprovalDecision {
  const { rec, policy, counters, state } = input;

  if (policy.inactiveReason) return refuse(policy.inactiveReason);

  if (NEVER_AUTO_APPROVED_KINDS.includes(rec.kind) || !policy.autoApproveKinds.includes(rec.kind)) return refuse("KIND_NOT_ALLOWED");
  if (NEVER_AUTO_APPROVED_SOURCES.includes(rec.source) || !policy.autoApproveSources.includes(rec.source)) return refuse("SOURCE_NOT_ALLOWED");
  if (rec.source === "ALERT" && input.alertKind && NEVER_AUTO_APPROVED_ALERT_KINDS.includes(input.alertKind)) {
    return refuse("SOURCE_NOT_ALLOWED", "alerte fondée sur un relevé de positions");
  }
  if (!policy.autoApprovePriorities.includes(rec.priority)) return refuse("PRIORITY_NOT_ALLOWED");
  if (!policy.autoApproveEfforts.includes(rec.effort)) return refuse("EFFORT_NOT_ALLOWED");

  if (rec.status !== "PROPOSED" || input.reopenedByUser || state?.rollbackState != null || state?.attentionReason != null) {
    return refuse("ALREADY_HANDLED");
  }

  if (counters.approvedToday >= policy.maxApprovalsPerDay) {
    return refuse("CAP_APPROVALS_PER_DAY", `${counters.approvedToday} sur ${policy.maxApprovalsPerDay}`);
  }
  if (rec.kind === "CODE" && counters.openPrs >= policy.maxOpenPrs) {
    return refuse("CAP_OPEN_PRS", `${counters.openPrs} sur ${policy.maxOpenPrs}`);
  }
  if (counters.siteSpendUsd >= policy.siteMonthlyBudgetUsd) return refuse("CAP_SITE_BUDGET");
  const globalCap = policy.global.authMode === "SUBSCRIPTION" ? policy.global.subscriptionMonthlyBudgetUsd : policy.global.monthlyBudgetUsd;
  if (counters.globalSpendUsd >= globalCap) return refuse("CAP_GLOBAL_BUDGET");

  if (budget && !budget.ok) {
    const rule = budget.rule ?? "CAP_GLOBAL_BUDGET";
    return { approve: false, rule, message: budget.message || `${AUTOPILOT_RULE_LABELS[rule]}.` };
  }
  return { approve: true, rule: "POLICY_MATCH" };
}

// ── Application ──────────────────────────────────────────────

export interface ApprovalDeps {
  isEnabled?: () => boolean;
  listPolicies?: () => Promise<EffectiveAutopilotPolicy[]>;
  checkBudget?: (siteId: string, now?: Date) => Promise<BudgetVerdict>;
  apply?: (id: string, now: Date) => Promise<ApplyResult>;
  record?: (input: AutopilotEventInput, now?: Date) => Promise<unknown>;
  evidence?: (id: string, now: Date) => Promise<{ ok: boolean; message: string }>;
  baseline?: (id: string, now: Date) => Promise<unknown>;
  capability?: (siteId: string, capability: "CODE", now: Date) => Promise<unknown>;
}

const PRIORITY_RANK: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const EFFORT_RANK: Record<RecommendationEffort, number> = { SMALL: 0, MEDIUM: 1, LARGE: 2 };
const BUDGET_RULES: readonly AutopilotRule[] = ["CAP_SITE_BUDGET", "CAP_GLOBAL_BUDGET"];

function byPriority(a: Recommendation, b: Recommendation): number {
  return (
    PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
    EFFORT_RANK[a.effort] - EFFORT_RANK[b.effort] ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

const startOfUtcDay = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const errText = (e: unknown) => maskSecrets(e instanceof Error && e.message ? e.message : "erreur inattendue");

/** Un plafond de l'exécuteur : règle de l'autopilote la plus proche (pull requests, budget de l'ensemble des sites, sinon budget du site). */
export function ruleOfExecutorCap(err: Pick<ApplyError, "message">): AutopilotRule {
  if (/propositions? de modification|pull requests?/i.test(err.message)) return "CAP_OPEN_PRS";
  if (/plafond mensuel|ensemble des sites|plafonds de l'autopilote|abonnement/i.test(err.message)) return "CAP_GLOBAL_BUDGET";
  return "CAP_SITE_BUDGET";
}

/**
 * Étape « approval » du cycle. Ne lève jamais. Pour chaque site actif : reprise des approbations bloquées par un plafond de
 * l'exécuteur, puis approbation des recommandations PROPOSED qui correspondent à la politique (les plus prioritaires et les
 * plus petites d'abord).
 */
export async function runAutoApproval(ctx: StepContext, deps: ApprovalDeps = {}): Promise<StepOutcome> {
  const isEnabled = deps.isEnabled ?? (() => isAutopilotCycleEnabled());
  if (!isEnabled()) return { processed: 0, notes: [], errors: [], skipped: "KILL_SWITCH" };

  const listPolicies = deps.listPolicies ?? listEffectivePolicies;
  const checkBudget = deps.checkBudget ?? checkAiBudget;
  const apply = deps.apply ?? ((id: string, now: Date) => applyRecommendation(id, { now: () => now, origin: "AUTOPILOT" }));
  const record = deps.record ?? recordEvent;
  const evidence = deps.evidence ?? evidenceApprovalGate;
  const baseline = deps.baseline ?? captureOutcomeBaseline;
  const capability = deps.capability ?? assertSiteCapability;
  const { now } = ctx;
  const dayStart = startOfUtcDay(now);

  const out: StepOutcome = { processed: 0, notes: [], errors: [] };
  let policies: EffectiveAutopilotPolicy[];
  try {
    policies = await listPolicies();
  } catch (e) {
    out.errors.push(`politiques illisibles : ${errText(e)}`);
    return out;
  }

  // Refus de plafond déjà journalisé aujourd'hui (clé site + règle), pour ne pas réinterroger la base dans le cycle.
  const loggedToday = new Set<string>();
  const alreadyLogged = async (siteId: string, rule: AutopilotRule): Promise<boolean> => {
    const key = `${siteId}|${rule}`;
    if (loggedToday.has(key)) return true;
    const known = await hasEventSince({ siteId, type: "APPROVAL_SKIPPED", rule, since: dayStart });
    if (known) loggedToday.add(key);
    return known;
  };

  for (const policy of policies) {
    if (!policy.active) continue;
    try {
      await processSite(policy);
    } catch (e) {
      out.errors.push(`site ${policy.siteId} : ${errText(e)}`);
    }
  }
  return out;

  async function processSite(policy: EffectiveAutopilotPolicy): Promise<void> {
    const siteId = policy.siteId;
    const counters: ApprovalCounters = {
      approvedToday: await countApprovalsToday(siteId, now),
      openPrs: await prisma.seoRecommendation.count({ where: { siteId, kind: "CODE", status: { in: OCCUPYING_STATUSES } } }),
      siteSpendUsd: 0,
      globalSpendUsd: 0,
    };

    // Verdict de budget : un seul appel par site et par cycle, demandé au premier besoin. Échec fermé : s'il est illisible, rien n'est appliqué.
    let verdict: BudgetVerdict | null = null;
    let budgetUnreadable = false;
    const getVerdict = async (): Promise<BudgetVerdict | null> => {
      if (verdict) return verdict;
      if (budgetUnreadable) return null;
      try {
        verdict = await checkBudget(siteId, now);
        return verdict;
      } catch (e) {
        budgetUnreadable = true;
        out.errors.push(`site ${siteId} : budget IA illisible : ${errText(e)}`);
        return null;
      }
    };
    const refusedByCap = new Map<AutopilotRule, number>();

    // 1. Reprise des approbations de l'autopilote laissées APPROVED par un plafond de l'exécuteur.
    const stuck = (
      await prisma.seoRecommendation.findMany({
        where: { siteId, status: "APPROVED", autopilotState: { is: { approvedBy: "AUTOPILOT" } }, actionRuns: { none: { status: "RUNNING" } } },
      })
    )
      .map(toRecommendation)
      .sort(byPriority);
    const stuckAlertKinds = await alertKindsOf(stuck);
    for (const rec of stuck) {
      const state = await getRecState(rec.id);
      // La décision précédente ne dispense pas de respecter une politique révoquée.
      // L'approbation est déjà comptée, mais les plafonds PR et budgets restent applicables.
      const currentDecision = evaluateAutoApproval({
        rec: { ...rec, status: "PROPOSED" }, policy,
        counters: { ...counters, approvedToday: 0 },
        state: state ? { attentionReason: state.attentionReason, rollbackState: state.rollbackState } : null,
        reopenedByUser: false,
        alertKind: stuckAlertKinds.get(rec.id) ?? null,
      });
      if (!currentDecision.approve) {
        out.notes.push(`Reprise de « ${rec.title} » suspendue : ${currentDecision.message}`);
        continue;
      }
      if (rec.kind === "CODE" && counters.openPrs >= policy.maxOpenPrs) continue;
      const tried = await listEvents({ recommendationId: rec.id, types: ["APPROVAL_SKIPPED"], from: dayStart, limit: 1 });
      if (tried.total > 0) continue;
      // Une reprise relance du travail payant : elle passe par le même contrôle de budget qu'une nouvelle approbation.
      const budget = await getVerdict();
      if (!budget) break;
      if (!budget.ok) {
        const rule = budget.rule ?? "CAP_GLOBAL_BUDGET";
        refusedByCap.set(rule, (refusedByCap.get(rule) ?? 0) + 1);
        continue;
      }
      try {
        if (!(await beforeApply(rec))) continue;
        await apply(rec.id, now);
        out.processed += 1;
        if (rec.kind === "CODE") counters.openPrs += 1;
        out.notes.push(`Reprise de « ${rec.title} » : appliquée.`);
      } catch (e) {
        await handleApplyFailure(siteId, rec, e, null);
      }
    }

    // 2. Recommandations PROPOSED.
    const proposed = (await prisma.seoRecommendation.findMany({ where: { siteId, status: "PROPOSED" } })).map(toRecommendation).sort(byPriority);
    const ranking = await buildRecommendationPriorities(proposed, now);
    proposed.sort((a, b) => (ranking.get(b.id)?.score ?? 0) - (ranking.get(a.id)?.score ?? 0) || byPriority(a, b));
    const alertKinds = await alertKindsOf(proposed);
    for (const rec of proposed) {
      if (ranking.get(rec.id)?.blocked) {
        out.notes.push(`« ${rec.title} » attend la fin d'une autre action sur la même page.`);
        continue;
      }
      const state = await getRecState(rec.id);
      const input: ApprovalInput = {
        rec,
        policy,
        counters: { ...counters },
        state: state ? { attentionReason: state.attentionReason, rollbackState: state.rollbackState } : null,
        reopenedByUser: rec.decidedAt !== null,
        alertKind: alertKinds.get(rec.id) ?? null,
      };
      let decision = evaluateAutoApproval(input);
      if (decision.approve) {
        const budget = await getVerdict();
        if (!budget) break;
        decision = evaluateAutoApproval(input, budget);
      }

      if (!decision.approve) {
        if (decision.rule.startsWith("CAP_")) refusedByCap.set(decision.rule, (refusedByCap.get(decision.rule) ?? 0) + 1);
        continue;
      }

      if (!(await beforeApply(rec))) continue;

      // L'intention d'abord : si le cycle s'interrompt pendant l'application, la reprise sait que l'autopilote avait approuvé.
      await patchRecState(rec.id, { approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH" });
      try {
        await apply(rec.id, now);
      } catch (e) {
        await handleApplyFailure(siteId, rec, e, counters);
        continue;
      }
      counters.approvedToday += 1;
      if (rec.kind === "CODE") counters.openPrs += 1;
      out.processed += 1;
      out.notes.push(`Recommandation « ${rec.title} » approuvée automatiquement.`);
      await record(
        {
          type: "AUTO_APPROVED",
          siteId,
          recommendationId: rec.id,
          rule: "POLICY_MATCH",
          actor: "AUTOPILOT",
          message: `Recommandation « ${rec.title} » approuvée automatiquement (correspond à votre politique d'autonomie).`,
          detail: { kind: rec.kind, source: rec.source, priority: rec.priority, effort: rec.effort },
        },
        now,
      );
    }

    // 3. Un seul message par jour, site et règle de plafond.
    for (const [rule, count] of refusedByCap) {
      const message = `${AUTOPILOT_RULE_LABELS[rule]} : ${count} ${count > 1 ? "recommandations attendent" : "recommandation attend"}.`;
      out.notes.push(`Site ${siteId} : ${message}`);
      if (await alreadyLogged(siteId, rule)) continue;
      loggedToday.add(`${siteId}|${rule}`);
      await record(
        { type: "APPROVAL_SKIPPED", siteId, rule, actor: "AUTOPILOT", severity: BUDGET_RULES.includes(rule) ? "WARNING" : "INFO", message, detail: { waiting: count } },
        now,
      );
    }
  }

  async function beforeApply(rec: Recommendation): Promise<boolean> {
    try {
      const proof = await evidence(rec.id, now);
      if (!proof.ok) {
        out.notes.push(`« ${rec.title} » : ${proof.message}`);
        return false;
      }
      if (rec.kind === "CODE") await capability(rec.siteId, "CODE", now);
      await baseline(rec.id, now);
      return true;
    } catch (error) {
      out.notes.push(`« ${rec.title} » : qualification ou preuves indisponibles (${errText(error)}).`);
      return false;
    }
  }

  /**
   * Échec d'`apply`. Recommandation restée PROPOSED : l'intention est défaite. Restée APPROVED (plafond de l'exécuteur) : l'intention
   * est gardée pour la reprise et le refus est journalisé (une tentative par jour). Les autres cas sont consignés.
   * `counters` : fournis pour une nouvelle approbation, null pour une reprise.
   */
  async function handleApplyFailure(siteId: string, rec: Recommendation, err: unknown, counters: ApprovalCounters | null): Promise<void> {
    const current = await getRecommendation(rec.id).catch(() => null);
    if (counters) {
      if (current?.status === "PROPOSED") {
        await patchRecState(rec.id, { approvedBy: null, approvalRule: null }).catch(() => undefined);
      } else if (current) {
        // La recommandation a quitté PROPOSED : l'approbation a bien eu lieu, elle consomme une place du jour.
        counters.approvedToday += 1;
        if (rec.kind === "CODE" && (current.status === "APPROVED" || OCCUPYING_STATUSES.includes(current.status))) counters.openPrs += 1;
      }
    }

    const known = err instanceof ApplyError ? err : null;
    if (known && (known.code === "PLAFOND_ATTEINT" || known.code === "DEJA_EN_COURS") && current?.status === "APPROVED") {
      const rule = known.code === "PLAFOND_ATTEINT" ? ruleOfExecutorCap(known) : null;
      const message = `« ${rec.title} » reste approuvée et sera reprise : ${maskSecrets(known.message)}`;
      out.notes.push(message);
      await record({ type: "APPROVAL_SKIPPED", siteId, recommendationId: rec.id, rule, actor: "AUTOPILOT", severity: rule && BUDGET_RULES.includes(rule) ? "WARNING" : "INFO", message, detail: { code: known.code } }, now);
      return;
    }
    const text = `« ${rec.title} » : application impossible : ${errText(err)}`;
    if (known && (known.code === "PLAFOND_ATTEINT" || known.code === "DEJA_EN_COURS" || known.code === "STATUT_REFUSE")) out.notes.push(text);
    else out.errors.push(text);
  }
}
