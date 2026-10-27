import { prisma } from "@/lib/db";
import { finishActionRun } from "../journal";
import { TransitionRefusee } from "../statuts";
import { markFailed, StatutModifieEntreTemps } from "../store";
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
  opts: { nonCodeOlderThanMs?: number; codeOlderThanMs?: number; now?: Date } = {},
): Promise<{ closed: number }> {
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
  return { closed };
}
