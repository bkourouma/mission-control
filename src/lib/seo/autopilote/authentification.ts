/**
 * Choix du mode d'authentification de l'IA (clé API ou abonnement) et contrôle du budget mensuel.
 * La décision de mode (`resolveAuthMode`) et le verdict de prise (`evaluateClaimAuth`) sont purs ; le reste lit ou écrit la base.
 * Le dashboard ne voit pas les secrets du conteneur : l'abonnement est « prêt » quand `MC_CLAUDE_SUBSCRIPTION_READY` est posée.
 */
import { prisma } from "@/lib/db";
import { keywordSiteKey } from "../site-keywords";
import { maskAndClip } from "../superviseur/masque";
import { VRAIES } from "./config";
import { hasEventSince, recordEvent } from "./journal";
import { loadEffectivePolicy, loadGlobalPolicy, recordAuthSwitch } from "./politique";
import {
  AUTH_DECISION_REASON_LABELS,
  RESOLVED_AUTH_MODE_LABELS,
  type AuthDecision,
  type AuthMode,
  type AutopilotGlobalPolicy,
  type AutopilotRule,
  type ResolvedAuthMode,
  VERIFIER_MAX_BUDGET_USD,
} from "./types";

export function resolveAuthMode(input: { authMode: AuthMode; apiUntil: string; apiSpentUsd: number; apiBudgetUsd: number; now: Date }): AuthDecision {
  if (input.authMode === "API") return { mode: "API", reason: "FIXED_API" };
  if (input.authMode === "SUBSCRIPTION") return { mode: "SUBSCRIPTION", reason: "FIXED_SUBSCRIPTION" };
  if (input.now.getTime() >= Date.parse(`${input.apiUntil}T00:00:00Z`)) return { mode: "SUBSCRIPTION", reason: "DATE_REACHED" };
  if (input.apiSpentUsd >= input.apiBudgetUsd) return { mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" };
  return { mode: "API", reason: "API_BEFORE_DATE" };
}

/** Variables d'environnement lues (injectables en test, sans exiger toutes celles de `process.env`). */
export type EnvLike = Record<string, string | undefined>;

// ── Abonnement configuré ? ───────────────────────────────────


/** Vrai si `MC_CLAUDE_SUBSCRIPTION_READY` porte une valeur « vraie » ; absente ou vide = abonnement NON configuré. */
export function isSubscriptionConfigured(env: EnvLike = process.env): boolean {
  return VRAIES.includes((env.MC_CLAUDE_SUBSCRIPTION_READY ?? "").trim().toLowerCase());
}

// ── Formats et bornes ────────────────────────────────────────

/** Montant au format « 12,50 $ ». */
export const formatUsd = (n: number): string => `${(Math.round(n * 100) / 100).toFixed(2).replace(".", ",")} $`;

/** Bornes du mois UTC de `now` : [1er du mois 00:00Z, 1er du mois suivant 00:00Z). */
export function monthBoundsUtc(now: Date): { start: Date; end: Date } {
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
  };
}

const dayStartUtc = (now: Date): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

// ── Dépense du mois ──────────────────────────────────────────

/**
 * Dépense IA mesurée (`ClaudeRun.costUsd`, nul = 0, runs en cours inclus) des runs du mois UTC de `now`. Date d'un run : `startedAt`, à défaut `createdAt`.
 * Mode `API` : runs `API` et runs sans mode (antérieurs à la fonction) ; `SUBSCRIPTION` : runs abonnement ; `null` : tous.
 * `siteId` (identifiant `Site.id`) : runs rattachés au site (par `Site.id` ou identifiant Umami) ou à l'une de ses recommandations,
 * en une seule requête avec OU : un run n'est jamais compté deux fois.
 */
export async function monthlyAiSpendUsd(mode: ResolvedAuthMode | null, now: Date, siteId?: string): Promise<number> {
  const { start, end } = monthBoundsUtc(now);
  const range = { gte: start, lt: end };
  const and: object[] = [{ OR: [{ startedAt: range }, { startedAt: null, createdAt: range }] }];
  if (mode === "API") and.push({ OR: [{ authMode: "API" }, { authMode: null }] });
  else if (mode === "SUBSCRIPTION") and.push({ authMode: "SUBSCRIPTION" });
  if (siteId !== undefined) {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true } });
    const keys = [...new Set([siteId, ...(site ? [site.id, keywordSiteKey(site)] : [])])];
    and.push({ OR: [{ siteId: { in: keys } }, { recommendations: { some: { siteId } } }] });
  }
  const agg = await prisma.claudeRun.aggregate({ _sum: { costUsd: true }, where: { AND: and } });
  return agg._sum.costUsd ?? 0;
}

// ── Contexte d'authentification ──────────────────────────────

// ── Plafond par run (réservation) ────────────────────────────

/** Plafond de dépense d'un run Claude (`MC_CLAUDE_MAX_BUDGET_USD` du conteneur, 5 $ par défaut) et d'une vérification (`MC_VERIFIER_MAX_BUDGET_USD`, 1 $). */
export const DEFAULT_RUN_BUDGET_USD = 5;
export interface RunBudgetCaps {
  /** Tous les types de run sauf la vérification. */
  run: number;
  /** Vérification (PR_REVIEW). */
  review: number;
}

const positiveNumber = (raw: string | undefined, fallback: number): number => {
  const n = Number((raw ?? "").trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

/**
 * Plafonds par run connus du dashboard : constantes documentées ci-dessus, surchargeables par les mêmes variables posées dans le `.env`
 * du dashboard (il ne voit pas celles du conteneur). Servent à réserver, avant de servir un run, ce que les runs automatiques en cours
 * peuvent encore dépenser. La limite de dépense de la console Anthropic reste le filet ultime.
 */
export function runBudgetCaps(env: EnvLike = process.env): RunBudgetCaps {
  return {
    run: positiveNumber(env.MC_CLAUDE_MAX_BUDGET_USD, DEFAULT_RUN_BUDGET_USD),
    review: positiveNumber(env.MC_VERIFIER_MAX_BUDGET_USD, VERIFIER_MAX_BUDGET_USD),
  };
}

const capOf = (caps: RunBudgetCaps, kind: string | undefined): number => (kind === "PR_REVIEW" ? caps.review : caps.run);

/**
 * Run « automatique » : lancé par le pilote (`auto`), confié à une recommandation approuvée par l'autopilote, vérification demandée par lui,
 * ou correction de CI de la PR d'une recommandation qu'il a approuvée. (Le drapeau `auto` n'est pas posé sur ces corrections : il alimenterait
 * le compteur de dépense du pilote, qui compterait leur coût deux fois.)
 */
export async function isAutomaticRun(run: { id: string; auto: boolean; kind: string; prUrl: string | null }): Promise<boolean> {
  if (run.auto) return true;
  if ((await prisma.seoRecommendation.count({ where: { claudeRunId: run.id, autopilotState: { approvedBy: "AUTOPILOT" } } })) > 0) return true;
  if ((await prisma.autopilotRecState.count({ where: { verifyRunId: run.id } })) > 0) return true;
  if (run.kind === "PR_FIX" && run.prUrl) return (await prisma.seoRecommendation.count({ where: { prUrl: run.prUrl, autopilotState: { approvedBy: "AUTOPILOT" } } })) > 0;
  return false;
}

export interface AuthContext {
  policy: AutopilotGlobalPolicy;
  apiSpentUsd: number;
  /** Ce que les runs automatiques en cours (mode API) peuvent encore dépenser jusqu'à leur plafond. Absent = 0. */
  reservedApiUsd?: number;
  /** Plafonds par run. Absent = valeurs documentées. */
  runBudgetCaps?: RunBudgetCaps;
  subscriptionSpentUsd: number;
  subscriptionReady: boolean;
  decision: AuthDecision;
  now: Date;
}

/** Lit la politique globale et les dépenses du mois, puis résout le mode courant. Lève si la base est illisible. */
export async function loadAuthContext(now: Date = new Date(), env: EnvLike = process.env): Promise<AuthContext> {
  const policy = await loadGlobalPolicy();
  const [apiSpentUsd, subscriptionSpentUsd] = await Promise.all([monthlyAiSpendUsd("API", now), monthlyAiSpendUsd("SUBSCRIPTION", now)]);
  const decision = resolveAuthMode({ authMode: policy.authMode, apiUntil: policy.apiUntil, apiSpentUsd, apiBudgetUsd: policy.monthlyBudgetUsd, now });
  const caps = runBudgetCaps(env);
  const running = await prisma.claudeRun.findMany({
    where: { status: "RUNNING", OR: [{ authMode: "API" }, { authMode: null }] },
    select: { id: true, auto: true, kind: true, prUrl: true, costUsd: true },
  });
  let reservedApiUsd = 0;
  for (const r of running) if (await isAutomaticRun(r)) reservedApiUsd += Math.max(0, capOf(caps, r.kind) - (r.costUsd ?? 0));
  return { policy, apiSpentUsd, reservedApiUsd, runBudgetCaps: caps, subscriptionSpentUsd, subscriptionReady: isSubscriptionConfigured(env), decision, now };
}

const NOT_READY_MESSAGE =
  "L'abonnement Claude n'est pas configuré alors que le mode abonnement est requis : aucune tâche IA n'est lancée. " +
  "Générez le jeton (claude setup-token), saisissez-le sur le serveur puis posez MC_CLAUDE_SUBSCRIPTION_READY=1.";

export type ClaimAuthVerdict =
  | { allowed: true; mode: ResolvedAuthMode; reason: AuthDecision["reason"] }
  | { allowed: false; code: "SUBSCRIPTION_NOT_CONFIGURED" | "BUDGET_REACHED"; rule: AutopilotRule; message: string };

/** Plafond du mois et dépense du mode courant. */
function modeCap(ctx: AuthContext): { spent: number; cap: number } {
  return ctx.decision.mode === "API"
    ? { spent: ctx.apiSpentUsd, cap: ctx.policy.monthlyBudgetUsd }
    : { spent: ctx.subscriptionSpentUsd, cap: ctx.policy.subscriptionMonthlyBudgetUsd };
}

/**
 * Peut-on prendre un run ? Pure.
 *  - Mode abonnement sans abonnement configuré : refus pour TOUS les runs, manuels compris (jamais de repli silencieux sur la clé API).
 *  - Run automatique et plafond du mode courant atteint : refus. Un run lancé à la main n'est jamais bloqué par un plafond.
 *  - Run automatique en mode API : on compte en plus de la dépense réalisée ce que les runs automatiques déjà en cours peuvent encore dépenser
 *    jusqu'à leur plafond, et le plafond du nouveau run (`opts.kind` choisit entre run et vérification). Si le total dépasse le plafond
 *    mensuel, le run n'est pas servi en API : en mode « API puis abonnement » et abonnement prêt, il passe en abonnement ; sinon il attend.
 */
export function evaluateClaimAuth(ctx: AuthContext, opts: { automatic: boolean; kind?: string }): ClaimAuthVerdict {
  if (ctx.decision.mode === "SUBSCRIPTION" && !ctx.subscriptionReady) {
    return { allowed: false, code: "SUBSCRIPTION_NOT_CONFIGURED", rule: "CAP_GLOBAL_BUDGET", message: NOT_READY_MESSAGE };
  }
  if (opts.automatic) {
    const { spent, cap } = modeCap(ctx);
    if (spent >= cap) {
      const what = ctx.decision.mode === "API" ? "de la clé API" : "de l'abonnement";
      return {
        allowed: false,
        code: "BUDGET_REACHED",
        rule: "CAP_GLOBAL_BUDGET",
        message: `Le plafond mensuel ${what} est atteint (${formatUsd(spent)} dépensés sur ${formatUsd(cap)}) : les tâches IA automatiques sont suspendues jusqu'au mois prochain. Les tâches lancées à la main restent possibles.`,
      };
    }
    if (ctx.decision.mode === "API") {
      const reserved = ctx.reservedApiUsd ?? 0;
      const newCap = capOf(ctx.runBudgetCaps ?? { run: DEFAULT_RUN_BUDGET_USD, review: VERIFIER_MAX_BUDGET_USD }, opts.kind);
      if (spent + reserved + newCap > cap) {
        const fallback = ctx.policy.authMode === "API_THEN_SUBSCRIPTION" && ctx.subscriptionReady && ctx.subscriptionSpentUsd < ctx.policy.subscriptionMonthlyBudgetUsd;
        if (fallback) return { allowed: true, mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" };
        return {
          allowed: false,
          code: "BUDGET_REACHED",
          rule: "CAP_GLOBAL_BUDGET",
          message: `Le plafond mensuel de la clé API serait dépassé par ce run (${formatUsd(spent)} déjà dépensés, ${formatUsd(reserved)} réservés pour les tâches en cours et ${formatUsd(newCap)} de plafond pour ce run, sur ${formatUsd(cap)}) : la tâche attend la fin des tâches en cours ou le mois prochain. Les tâches lancées à la main restent possibles.`,
        };
      }
    }
  }
  return { allowed: true, mode: ctx.decision.mode, reason: ctx.decision.reason };
}

// ── Contrôle de budget (par site) ────────────────────────────

/** Contrôle le budget IA du mois pour un site : plafond du site (tous modes), puis plafond du mode courant et abonnement prêt. */
export async function checkAiBudget(siteId: string, now: Date = new Date()): Promise<{ ok: boolean; rule: AutopilotRule | null; message: string }> {
  const [site, ctx, siteSpent] = await Promise.all([loadEffectivePolicy(siteId), loadAuthContext(now), monthlyAiSpendUsd(null, now, siteId)]);
  if (siteSpent >= site.siteMonthlyBudgetUsd) {
    return {
      ok: false,
      rule: "CAP_SITE_BUDGET",
      message: `Le budget IA du mois est atteint pour ce site (${formatUsd(siteSpent)} dépensés sur ${formatUsd(site.siteMonthlyBudgetUsd)}).`,
    };
  }
  if (ctx.decision.mode === "SUBSCRIPTION" && !ctx.subscriptionReady) return { ok: false, rule: "CAP_GLOBAL_BUDGET", message: NOT_READY_MESSAGE };
  const { spent, cap } = modeCap(ctx);
  if (spent >= cap) {
    const what = ctx.decision.mode === "API" ? "de la clé API" : "de l'abonnement";
    return {
      ok: false,
      rule: "CAP_GLOBAL_BUDGET",
      message: `Le plafond mensuel IA ${what} est atteint pour l'ensemble des sites (${formatUsd(spent)} dépensés sur ${formatUsd(cap)}).`,
    };
  }
  return { ok: true, rule: null, message: `Budget IA du mois respecté (${formatUsd(siteSpent)} dépensés sur ${formatUsd(site.siteMonthlyBudgetUsd)} pour ce site).` };
}

// ── Journal ──────────────────────────────────────────────────

const trace = (text: string): void => {
  try {
    console.error(maskAndClip(text, 300));
  } catch {
    /* rien de plus à faire */
  }
};

/**
 * Mémorise le mode résolu et journalise la bascule. Le tout premier enregistrement (ancien mode inconnu) n'est pas une bascule.
 * `recordAuthSwitch` est atomique : deux prises simultanées ne journalisent la bascule qu'une fois. Ne lève jamais.
 */
export async function recordAuthDecision(ctx: AuthContext): Promise<void> {
  try {
    const before = ctx.policy.currentAuthMode;
    const changed = await recordAuthSwitch(ctx.decision.mode, ctx.now);
    if (!changed || before === null || before === ctx.decision.mode) return;
    await recordEvent(
      {
        type: "AUTH_MODE_SWITCHED",
        actor: "SYSTEM",
        severity: ctx.decision.reason === "API_BUDGET_EXHAUSTED" ? "WARNING" : "INFO",
        message: `Mode d'authentification de l'IA changé : ${RESOLVED_AUTH_MODE_LABELS[before]} vers ${RESOLVED_AUTH_MODE_LABELS[ctx.decision.mode]} (${AUTH_DECISION_REASON_LABELS[ctx.decision.reason]}).`,
        detail: { from: before, to: ctx.decision.mode, reason: ctx.decision.reason },
      },
      ctx.now,
    );
  } catch (e) {
    trace(`Autopilote : mode d'authentification non enregistré (${e instanceof Error ? e.message : String(e)}).`);
  }
}

/** Journalise un refus de prise, une seule fois par période (mois UTC pour le plafond, jour UTC pour l'abonnement absent). Ne lève jamais. */
export async function recordClaimBlocked(verdict: Extract<ClaimAuthVerdict, { allowed: false }>, ctx: AuthContext): Promise<void> {
  try {
    if (verdict.code === "BUDGET_REACHED") {
      const since = monthBoundsUtc(ctx.now).start;
      if (await hasEventSince({ type: "BUDGET_REACHED", rule: "CAP_GLOBAL_BUDGET", since })) return;
      await recordEvent(
        { type: "BUDGET_REACHED", actor: "SYSTEM", rule: "CAP_GLOBAL_BUDGET", severity: "WARNING", message: verdict.message, detail: { mode: ctx.decision.mode } },
        ctx.now,
      );
      return;
    }
    const n = await prisma.autopilotEvent.count({ where: { type: "AUTH_MODE_SWITCHED", severity: "CRITICAL", createdAt: { gte: dayStartUtc(ctx.now) } } });
    if (n > 0) return;
    await recordEvent(
      { type: "AUTH_MODE_SWITCHED", actor: "SYSTEM", rule: null, severity: "CRITICAL", message: verdict.message, detail: { mode: ctx.decision.mode, reason: ctx.decision.reason } },
      ctx.now,
    );
  } catch (e) {
    trace(`Autopilote : refus de prise non journalisé (${e instanceof Error ? e.message : String(e)}).`);
  }
}
