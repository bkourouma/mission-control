import { redactSecrets } from "@/lib/claude-run-events";
import { prisma } from "@/lib/db";
import { finishActionRun, listActionRuns } from "../journal";
import { TransitionRefusee } from "../statuts";
import { linkPullRequest, markFailed, moveRecommendation, StatutModifieEntreTemps, toRecommendation, type MoveExtra } from "../store";
import { PULL_REQUEST_STATUSES, type Recommendation } from "../types";

/**
 * Retour d'un run Claude confié par l'exécuteur CODE : appelé quand le relais rapporte la fin du run, ou quand on l'arrête.
 * Ne lève JAMAIS (un échec ici ne doit pas faire échouer la route appelante) et reste idempotent.
 */

const NO_CHANGE_MESSAGE =
  "Claude a examiné la demande sans modifier le code : aucune proposition de modification (PR) n'a été ouverte. Reformulez la recommandation ou rejetez-la.";

/** Numéro de pull request extrait d'une adresse GitHub (…/pull/<n>), ou null. */
export function prNumberOf(prUrl: string): number | null {
  const m = /\/pull\/(\d+)(?:[/?#]|$)/.exec(prUrl);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Les concurrences avec le suivi des PR sont normales : on les ignore. */
function isRace(e: unknown): boolean {
  return e instanceof TransitionRefusee || e instanceof StatutModifieEntreTemps;
}

interface RunInfo {
  status: string;
  prUrl: string | null;
  error: string | null;
  costUsd: number | null;
}

async function applyToRecommendation(rec: Recommendation, run: RunInfo, now: Date): Promise<{ prOpened: boolean; line: string }> {
  const success = run.status === "SUCCESS";
  const hasPr = success && !!run.prUrl;

  if (hasPr && run.prUrl) {
    const url = run.prUrl;
    const number = prNumberOf(url);
    if (rec.status === "IN_PROGRESS") {
      try {
        const extra: MoveExtra = { lastError: null };
        if (number !== null) await linkPullRequest(rec.id, { prUrl: url, prNumber: number, prState: "OPEN" });
        else Object.assign(extra, { prUrl: url, prState: "OPEN" });
        await moveRecommendation(rec.id, "PR_OPEN", extra, now);
      } catch (e) {
        if (!isRace(e)) throw e;
      }
    } else if (PULL_REQUEST_STATUSES.includes(rec.status) && !rec.prUrl) {
      // Déjà au-delà de « en cours » (suivi de PR passé avant nous) : on complète seulement le lien manquant.
      if (number !== null) await linkPullRequest(rec.id, { prUrl: url, prNumber: number });
    }
    return { prOpened: true, line: `Proposition de modification (PR) ouverte : ${url}` };
  }

  if (rec.status === "IN_PROGRESS") {
    const message = success
      ? NO_CHANGE_MESSAGE
      : run.status === "FAILED"
        ? `Le run Claude a échoué : ${redactSecrets(run.error ?? "cause inconnue")}`
        : "Le run Claude a été arrêté avant la fin.";
    try {
      await markFailed(rec.id, message, now);
    } catch (e) {
      if (!isRace(e)) throw e;
    }
  }
  const line = success
    ? "Claude a examiné la demande sans modifier le code : aucune proposition de modification (PR)."
    : run.status === "FAILED"
      ? `Le run Claude a échoué : ${redactSecrets(run.error ?? "cause inconnue")}`
      : "Le run Claude a été arrêté avant la fin.";
  return { prOpened: false, line };
}

export async function onClaudeRunFinished(runId: string, deps: { now?: () => Date } = {}): Promise<void> {
  try {
    const now = (deps.now ?? (() => new Date()))();
    const run = await prisma.claudeRun.findUnique({
      where: { id: runId },
      select: { kind: true, status: true, prUrl: true, error: true, costUsd: true },
    });
    if (!run || run.status === "QUEUED" || run.status === "RUNNING") return;
    // Seuls les runs qui produisent une pull request pour une recommandation (ISSUE, SUPERVISEUR) concernent ce retour. Une vérification
    // (PR_REVIEW, lecture seule), une correction de CI (PR_FIX) ou une analyse (SEO_AUDIT) a son propre suivi : le verdict est collecté
    // par `collectVerifications` (autopilote/verificateur), jamais ici.
    if (run.kind !== "ISSUE" && run.kind !== "SUPERVISEUR") return;

    const rows = await prisma.seoRecommendation.findMany({ where: { claudeRunId: runId, kind: "CODE" } });
    for (const row of rows) {
      try {
        const rec = toRecommendation(row);
        const { prOpened, line } = await applyToRecommendation(rec, run, now);
        const open = (await listActionRuns(rec.id)).filter((a) => a.kind === "CODE" && a.status === "RUNNING");
        for (const a of open) {
          await finishActionRun(a.id, { status: prOpened ? "SUCCEEDED" : "FAILED", log: line, costUsd: run.costUsd }, now);
        }
      } catch (e) {
        console.error(`[superviseur] retour du run ${runId} : recommandation ${row.id} non mise à jour (${e instanceof Error ? e.name : "erreur"}).`);
      }
    }
  } catch (e) {
    console.error(`[superviseur] retour du run ${runId} impossible (${e instanceof Error ? e.name : "erreur"}).`);
  }
}
