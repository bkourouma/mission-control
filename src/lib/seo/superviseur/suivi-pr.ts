import { prisma } from "@/lib/db";
import { maskAndClip } from "./masque";
import { onClaudeRunFinished, prNumberOf } from "./executeurs/retour-run";
import { linkPullRequest, moveRecommendation, StatutModifieEntreTemps } from "./store";
import { TransitionRefusee } from "./statuts";
import type { PullRequestFollowResult } from "./types";

/**
 * Vrai si la recommandation n'a PAS été fusionnée par l'autopilote (l'intention de fusion est posée AVANT l'appel à GitHub : `mergedBy`
 * AUTOPILOT et `mergedAt` renseigné). Seules ses fusions passent par le suivi de déploiement (DEPLOYING) ; une fusion à la main est terminée.
 */
export async function isManualMerge(recommendationId: string): Promise<boolean> {
  const state = await prisma.autopilotRecState.findUnique({ where: { recommendationId }, select: { mergedBy: true, mergedAt: true } });
  return !(state && state.mergedBy === "AUTOPILOT" && state.mergedAt !== null);
}

/**
 * Une recommandation CODE `MERGED` par une personne passe à `DONE` : le déploiement et son contrôle sont l'affaire de cette personne, l'autopilote
 * ne suit (DEPLOYING, contrôle en ligne, retour arrière) que SES fusions. Renvoie vrai si le statut a changé. Une course de statut est tolérée.
 */
export async function settleManualMerge(recommendationId: string, now: Date = new Date()): Promise<boolean> {
  const row = await prisma.seoRecommendation.findUnique({ where: { id: recommendationId }, select: { kind: true, status: true } });
  if (!row || row.kind !== "CODE" || row.status !== "MERGED") return false;
  if (!(await isManualMerge(recommendationId))) return false;
  try {
    await moveRecommendation(recommendationId, "DONE", {}, now);
    return true;
  } catch (e) {
    if (e instanceof StatutModifieEntreTemps || e instanceof TransitionRefusee) return false;
    throw e;
  }
}

/**
 * Suivi des pull requests côté base (rattrapage), appelé par `prFollowTick` (worker, toutes les 10 minutes). Sans réseau, sans IA, sans
 * coût, aucune exécution lancée. Il complète ce que le relais n'a pas (encore) poussé via POST /api/seo/superviseur/pr-status
 * (voir `applyPrSnapshot` dans ./pr-status) :
 *  1. recommandations CODE « en cours » dont le run Claude est terminé : retour du run (idempotent) ;
 *  2. recommandations CODE au niveau « PR » sans lien alors que leur run a une adresse de PR : le lien est complété ;
 *  3. recommandations CODE restées `MERGED` après une fusion faite à la main (aucune intention de fusion de l'autopilote) : `DONE`.
 */
export async function followPullRequests(): Promise<PullRequestFollowResult> {
  const result: PullRequestFollowResult = { checked: 0, updated: 0, errors: [] };
  const fail = (what: string, e: unknown) =>
    result.errors.push(`${what} : ${maskAndClip(e instanceof Error ? e.message : "erreur inconnue", 200)}`);

  // 1. Runs terminés dont la recommandation est restée « en cours ».
  try {
    const rows = await prisma.seoRecommendation.findMany({
      where: { kind: "CODE", status: "IN_PROGRESS", claudeRunId: { not: null } },
      select: { id: true, claudeRunId: true },
    });
    for (const row of rows) {
      result.checked++;
      try {
        const runId = row.claudeRunId as string;
        const run = await prisma.claudeRun.findUnique({ where: { id: runId }, select: { status: true } });
        if (!run || run.status === "QUEUED" || run.status === "RUNNING") continue;
        await onClaudeRunFinished(runId);
        const after = await prisma.seoRecommendation.findUnique({ where: { id: row.id }, select: { status: true } });
        if (after && after.status !== "IN_PROGRESS") result.updated++;
      } catch (e) {
        fail(`Recommandation ${row.id}`, e);
      }
    }
  } catch (e) {
    fail("Recommandations en cours", e);
  }

  // 2. Lien de PR manquant alors que le run connaît l'adresse.
  try {
    const rows = await prisma.seoRecommendation.findMany({
      where: {
        kind: "CODE",
        status: { in: ["PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"] },
        claudeRunId: { not: null },
        OR: [{ prUrl: null }, { prNumber: null }],
      },
      select: { id: true, prUrl: true, claudeRun: { select: { prUrl: true } } },
    });
    for (const row of rows) {
      result.checked++;
      try {
        const url = row.prUrl ?? row.claudeRun?.prUrl ?? null;
        const number = url ? prNumberOf(url) : null;
        if (!url || number === null) continue;
        await linkPullRequest(row.id, { prUrl: url, prNumber: number });
        result.updated++;
      } catch (e) {
        fail(`Recommandation ${row.id}`, e);
      }
    }
  } catch (e) {
    fail("Recommandations sans lien de PR", e);
  }

  // 3. Fusion faite à la main : la recommandation ne reste jamais bloquée en « fusionnée » (voir `settleManualMerge`).
  try {
    const rows = await prisma.seoRecommendation.findMany({ where: { kind: "CODE", status: "MERGED" }, select: { id: true } });
    for (const row of rows) {
      result.checked++;
      try {
        if (await settleManualMerge(row.id)) result.updated++;
      } catch (e) {
        fail(`Recommandation ${row.id}`, e);
      }
    }
  } catch (e) {
    fail("Recommandations fusionnées", e);
  }

  return result;
}
