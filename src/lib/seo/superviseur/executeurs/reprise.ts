import { prisma } from "@/lib/db";
import { isAutopilotCycleEnabled } from "../../autopilote/config";
import { isSupervisorEnabled } from "../config";
import { finishActionRun, startActionRun } from "../journal";
import { TransitionRefusee } from "../statuts";
import { markFailed, moveRecommendation, StatutModifieEntreTemps } from "../store";
import { applyRecommendation } from "./appliquer";
import { isTransientLog, MAX_AUTO_RETRIES, RETRY_GIVE_UP_MS, RETRY_PENDING_PREFIX, RETRY_REFUSAL_THROTTLE_MS, retryDelayMs } from "./echecs";
import { onClaudeRunFinished } from "./retour-run";

/**
 * Reprise après interruption : referme les exécutions restées « en cours » sans signe de vie (serveur redémarré, processus tué).
 * Nature de l'exécution : une exécution non-CODE finit en quelques minutes ; une exécution CODE attend la fin d'un run Claude (longue).
 */

const DEFAULT_NON_CODE_MS = 30 * 60_000;
const DEFAULT_CODE_MS = 12 * 3_600_000;
const INTERRUPTED = "L'exécution a été interrompue (redémarrage du serveur ?). Relancez-la.";

async function failRecommendation(recommendationId: string, now: Date): Promise<void> {
  const rec = await prisma.seoRecommendation.findUnique({ where: { id: recommendationId }, select: { status: true } });
  if (rec?.status !== "IN_PROGRESS") return;
  try {
    await markFailed(recommendationId, INTERRUPTED, now);
  } catch (e) {
    if (!(e instanceof TransitionRefusee || e instanceof StatutModifieEntreTemps)) throw e;
  }
}

export async function closeStaleExecutions(
  opts: {
    nonCodeOlderThanMs?: number;
    codeOlderThanMs?: number;
    now?: Date;
    /** Relance les modifications du site après un échec passager (runs Claude payants) : par défaut, seulement si la supervision est active. */
    retry?: boolean;
    manualOlderThanDays?: number;
    apply?: typeof applyRecommendation;
  } = {},
): Promise<{ closed: number; retried: number; released: number }> {
  const now = opts.now ?? new Date();
  const nonCodeLimit = new Date(now.getTime() - (opts.nonCodeOlderThanMs ?? DEFAULT_NON_CODE_MS));
  const codeLimit = new Date(now.getTime() - (opts.codeOlderThanMs ?? DEFAULT_CODE_MS));
  let closed = 0;

  const stale = await prisma.seoActionRun.findMany({
    where: {
      status: "RUNNING",
      OR: [
        { kind: { not: "CODE" }, startedAt: { lt: nonCodeLimit } },
        { kind: "CODE", startedAt: { lt: codeLimit } },
      ],
    },
    select: { id: true, kind: true, recommendationId: true, recommendation: { select: { claudeRunId: true } } },
  });

  for (const a of stale) {
    try {
      if (a.kind === "EXTERNAL_AUTO" && await prisma.seoCollectionJob.findFirst({ where: { actionRunId: a.id, status: { in: ["QUEUED", "RUNNING", "WAITING"] } }, select: { id: true } })) continue;
      let costUsd: number | null = null;
      if (a.kind === "CODE" && a.recommendation.claudeRunId) {
        const run = await prisma.claudeRun.findUnique({ where: { id: a.recommendation.claudeRunId }, select: { status: true, costUsd: true } });
        costUsd = run?.costUsd ?? null;
        // Le run tourne encore (ou attend le relais) : on ne touche à rien.
        if (run && (run.status === "QUEUED" || run.status === "RUNNING")) continue;
        // Run terminé dont le retour a été manqué : on le rejoue avant de conclure à l'abandon.
        if (run) await onClaudeRunFinished(a.recommendation.claudeRunId, { now: () => now });
      }
      const before = await prisma.seoActionRun.findUnique({ where: { id: a.id }, select: { status: true } });
      if (before?.status !== "RUNNING") continue; // refermée par le retour du run
      await finishActionRun(a.id, { status: "FAILED", log: "abandonnée : aucun signe de vie", ...(costUsd !== null ? { costUsd } : {}) }, now);
      await failRecommendation(a.recommendationId, now);
      closed += 1;
    } catch (e) {
      console.error(`[superviseur] reprise de l'exécution ${a.id} impossible (${e instanceof Error ? e.name : "erreur"}).`);
    }
  }

  let released = 0;
  try {
    released = (await releaseStaleManualActions({ olderThanDays: opts.manualOlderThanDays, now })).released;
  } catch (e) {
    console.error(`[superviseur] remise à examiner des actions manuelles impossible (${e instanceof Error ? e.name : "erreur"}).`);
  }
  let retried = 0;
  if (opts.retry ?? isSupervisorEnabled()) {
    try {
      retried = (await retryTransientFailures({ now, apply: opts.apply })).retried;
    } catch (e) {
      console.error(`[superviseur] reprise des échecs passagers impossible (${e instanceof Error ? e.name : "erreur"}).`);
    }
  }
  return { closed, retried, released };
}

// ── Reprises automatiques après un échec passager ────────────

const GIVE_UP_MESSAGE = "Reprise automatique abandonnée : elle n'a pas pu partir en 6 h (plafond atteint ou supervision coupée).";
const GIVE_UP_EXHAUSTED = "Reprise automatique abandonnée : le nombre maximal de reprises est dépassé.";

function errName(e: unknown): string {
  return e instanceof Error ? e.name : "erreur";
}

async function giveUp(id: string, message: string, previous: string | null, now: Date): Promise<boolean> {
  const cause = previous ? ` Cause précédente : ${previous.replace(/\s+/g, " ").trim().slice(0, 300)}` : "";
  try {
    await markFailed(id, `${message}${cause}`, now);
    return true;
  } catch (e) {
    if (e instanceof TransitionRefusee || e instanceof StatutModifieEntreTemps) return false;
    throw e;
  }
}

export async function retryTransientFailures(
  opts: { now?: Date; apply?: typeof applyRecommendation } = {},
): Promise<{ retried: number; abandoned: number }> {
  const now = opts.now ?? new Date();
  const apply = opts.apply ?? applyRecommendation;
  let retried = 0;
  let abandoned = 0;

  const pending = await prisma.seoRecommendation.findMany({
    where: {
      kind: "CODE",
      status: "APPROVED",
      lastError: { startsWith: RETRY_PENDING_PREFIX },
      actionRuns: { none: { status: "RUNNING" } },
    },
    select: { id: true, lastError: true, claudeRunId: true },
  });

  for (const rec of pending) {
    try {
      const runs = await prisma.seoActionRun.findMany({
        where: { recommendationId: rec.id },
        select: { kind: true, status: true, log: true, startedAt: true, finishedAt: true },
      });
      // Échecs passagers seulement : un refus de plafond (CANCELLED) ou une exécution d'un autre type ne repousse ni le délai ni l'abandon à 6 h.
      const transientRuns = runs.filter((r) => r.kind === "CODE" && r.status === "FAILED" && isTransientLog(r.log));
      const n = transientRuns.length;
      let lastAt = 0;
      for (const r of transientRuns) lastAt = Math.max(lastAt, (r.finishedAt ?? r.startedAt).getTime());
      const elapsed = now.getTime() - lastAt;

      if (n > 0 && elapsed >= RETRY_GIVE_UP_MS) {
        if (await giveUp(rec.id, GIVE_UP_MESSAGE, rec.lastError, now)) abandoned += 1;
        continue;
      }
      if (n > MAX_AUTO_RETRIES) {
        if (await giveUp(rec.id, GIVE_UP_EXHAUSTED, rec.lastError, now)) abandoned += 1;
        continue;
      }
      if (n > 0 && elapsed < retryDelayMs(n)) continue;
      // Plafond atteint à la dernière tentative : on ne réessaie pas à chaque tick (un refus journalise une exécution CANCELLED).
      let lastRefusalAt = 0;
      for (const r of runs) if (r.status === "CANCELLED") lastRefusalAt = Math.max(lastRefusalAt, (r.finishedAt ?? r.startedAt).getTime());
      if (lastRefusalAt > 0 && now.getTime() - lastRefusalAt < RETRY_REFUSAL_THROTTLE_MS) continue;

      let origin: "AUTOPILOT" | "HUMAN" = "HUMAN";
      if (rec.claudeRunId) {
        const run = await prisma.claudeRun.findUnique({ where: { id: rec.claudeRunId }, select: { auto: true } });
        if (run?.auto) origin = "AUTOPILOT";
      }
      // Une reprise d'origine autopilote ne repart que si l'autopilote est en service (même garde que le cycle de l'autopilote).
      if (origin === "AUTOPILOT" && !isAutopilotCycleEnabled()) continue;
      try {
        await apply(rec.id, { origin });
        retried += 1;
      } catch (e) {
        // Refus de plafond, déjà en cours, prérequis : la recommandation reste telle quelle, retentée au tick suivant si elle est encore APPROVED.
        console.error(`[superviseur] reprise automatique de ${rec.id} refusée (${errName(e)}).`);
      }
    } catch (e) {
      console.error(`[superviseur] reprise automatique de ${rec.id} impossible (${errName(e)}).`);
    }
  }
  return { retried, abandoned };
}

// ── Actions « à faire à la main » oubliées ───────────────────

/** Au bout de ce nombre de jours sans mouvement, une action manuelle « en cours » est remise à examiner. */
export const MANUAL_STALE_DAYS = 14;
const MANUAL_RELEASED_LOG =
  "Remise à examiner : cette action « à faire à la main » était restée en cours depuis plus de 14 jours. Elle ne compte plus comme en cours ; relancez la marche à suivre quand vous voulez la faire.";

export async function releaseStaleManualActions(opts: { olderThanDays?: number; now?: Date } = {}): Promise<{ released: number }> {
  const now = opts.now ?? new Date();
  const limitMs = now.getTime() - (opts.olderThanDays ?? MANUAL_STALE_DAYS) * 86_400_000;
  let released = 0;

  // L'ancienneté ne se mesure PAS sur updatedAt (rafraîchi à chaque passage horaire du superviseur) : elle part de la dernière exécution
  // (ou, à défaut, de la décision, puis de la création).
  const candidates = await prisma.seoRecommendation.findMany({
    where: { kind: "EXTERNAL_MANUAL", status: "IN_PROGRESS", actionRuns: { none: { status: "RUNNING" } } },
    select: { id: true, decidedAt: true, createdAt: true, actionRuns: { select: { startedAt: true, finishedAt: true } } },
  });
  const stale = candidates.filter((c) => {
    const times = [c.decidedAt?.getTime() ?? c.createdAt.getTime(), ...c.actionRuns.map((r) => (r.finishedAt ?? r.startedAt).getTime())];
    return Math.max(...times) < limitMs;
  });
  for (const r of stale) {
    try {
      await moveRecommendation(r.id, "PROPOSED", { lastError: null }, now);
    } catch (e) {
      if (e instanceof TransitionRefusee || e instanceof StatutModifieEntreTemps) continue;
      console.error(`[superviseur] remise à examiner de ${r.id} impossible (${errName(e)}).`);
      continue;
    }
    released += 1;
    try {
      const run = await startActionRun(r.id, "EXTERNAL_MANUAL", now);
      await finishActionRun(run.id, { status: "CANCELLED", log: MANUAL_RELEASED_LOG }, now);
    } catch (e) {
      console.error(`[superviseur] journal de la remise à examiner de ${r.id} impossible (${errName(e)}).`);
    }
  }
  return { released };
}
