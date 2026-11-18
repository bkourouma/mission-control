import { prisma } from "@/lib/db";
import { finishActionRun, listActionRuns } from "../journal";
import { classifyFailure, describeRunFailure, huskyMessage, MAX_AUTO_RETRIES, noChangeMessage, retriesExhaustedMessage, retryScheduledLine, isTransientLog } from "./echecs";
import { TransitionRefusee } from "../statuts";
import { linkPullRequest, markFailed, moveRecommendation, StatutModifieEntreTemps, toRecommendation, type MoveExtra } from "../store";
import { PULL_REQUEST_STATUSES, type Recommendation } from "../types";

/**
 * Retour d'un run Claude confié par l'exécuteur CODE : appelé quand le relais rapporte la fin du run, ou quand on l'arrête.
 * Ne lève JAMAIS (un échec ici ne doit pas faire échouer la route appelante) et reste idempotent.
 */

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
  summary: string | null;
  costUsd: number | null;
}

interface Outcome {
  prOpened: boolean;
  /** Statut de clôture de l'exécution (SeoActionRun). */
  status: "SUCCEEDED" | "FAILED";
  line: string;
}

/** Titre et détail de la dernière erreur relevée dans les événements du run, ou null. */
async function lastErrorEventOf(runId: string): Promise<string | null> {
  const ev = await prisma.claudeRunEvent.findFirst({ where: { runId, isError: true }, orderBy: { seq: "desc" }, select: { title: true, detail: true } });
  if (!ev) return null;
  return [ev.title, ev.detail].filter(Boolean).join(" : ") || null;
}

async function tolerateRace(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (!isRace(e)) throw e;
  }
}

async function applyToRecommendation(rec: Recommendation, run: RunInfo, runId: string, now: Date): Promise<Outcome> {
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
    return { prOpened: true, status: "SUCCEEDED", line: `Proposition de modification (PR) ouverte : ${url}` };
  }

  if (success) {
    // Succès sans PR : Claude n'a rien trouvé à modifier. Ce n'est pas un échec : la recommandation est résolue, sans reprise.
    const message = noChangeMessage(run.summary);
    if (rec.status === "IN_PROGRESS") await tolerateRace(() => moveRecommendation(rec.id, "RESOLVED", { lastError: message }, now));
    return { prOpened: false, status: "SUCCEEDED", line: message };
  }

  if (run.status !== "FAILED") {
    const message = "Le run Claude a été arrêté avant la fin.";
    if (rec.status === "IN_PROGRESS") await tolerateRace(() => markFailed(rec.id, message, now));
    return { prOpened: false, status: "FAILED", line: message };
  }

  const lastErrorEvent = await lastErrorEventOf(runId);
  const cause = describeRunFailure({ error: run.error, summary: run.summary, lastErrorEvent });
  // Classement sur le message du relais et la dernière erreur d'événement, jamais sur le résumé libre de Claude.
  const kind = classifyFailure({ error: run.error, lastErrorEvent });

  if (kind === "HUSKY") {
    const message = huskyMessage(cause);
    if (rec.status === "IN_PROGRESS") await tolerateRace(() => markFailed(rec.id, message, now));
    return { prOpened: false, status: "FAILED", line: message };
  }

  if (kind === "TRANSIENT") {
    const done = (await listActionRuns(rec.id)).filter((a) => a.kind === "CODE" && a.status === "FAILED" && isTransientLog(a.log)).length;
    if (done < MAX_AUTO_RETRIES) {
      const { log, lastError } = retryScheduledLine(done + 1, cause, now);
      // IN_PROGRESS -> APPROVED : relâchement, la reprise automatique reprend la recommandation après le délai.
      if (rec.status === "IN_PROGRESS") await tolerateRace(() => moveRecommendation(rec.id, "APPROVED", { lastError }, now));
      return { prOpened: false, status: "FAILED", line: log };
    }
    const message = retriesExhaustedMessage(cause);
    if (rec.status === "IN_PROGRESS") await tolerateRace(() => markFailed(rec.id, message, now));
    return { prOpened: false, status: "FAILED", line: message };
  }

  const message = `Le run Claude a échoué : ${cause}`;
  if (rec.status === "IN_PROGRESS") await tolerateRace(() => markFailed(rec.id, message, now));
  return { prOpened: false, status: "FAILED", line: message };
}

export async function onClaudeRunFinished(runId: string, deps: { now?: () => Date } = {}): Promise<void> {
  try {
    const now = (deps.now ?? (() => new Date()))();
    const run = await prisma.claudeRun.findUnique({
      where: { id: runId },
      select: { kind: true, status: true, prUrl: true, error: true, summary: true, costUsd: true },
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
        const { status, line } = await applyToRecommendation(rec, run, runId, now);
        const open = (await listActionRuns(rec.id)).filter((a) => a.kind === "CODE" && a.status === "RUNNING");
        for (const a of open) {
          await finishActionRun(a.id, { status, log: line, costUsd: run.costUsd }, now);
        }
      } catch (e) {
        console.error(`[superviseur] retour du run ${runId} : recommandation ${row.id} non mise à jour (${e instanceof Error ? e.name : "erreur"}).`);
      }
    }
  } catch (e) {
    console.error(`[superviseur] retour du run ${runId} impossible (${e instanceof Error ? e.name : "erreur"}).`);
  }
}
