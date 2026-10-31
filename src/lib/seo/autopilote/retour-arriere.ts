/**
 * Retour arrière automatique d'une fusion de l'autopilote dont le déploiement ou le contrôle en ligne a échoué : suspension des fusions du site,
 * PR d'annulation, contrôle de ses fichiers, attente de ses contrôles, fusion, suivi du déploiement, puis conclusion. Étape `rollback` du cycle ;
 * elle continue même quand l'autopilote est désactivé. Jamais de boucle : une seule PR de retour arrière par recommandation, jamais annulée
 * elle-même ; une fusion faite à la main n'est jamais annulée.
 */
import { prisma } from "@/lib/db";
import { maskSecrets } from "../superviseur/masque";
import { TransitionRefusee } from "../superviseur/statuts";
import { moveRecommendation, StatutModifieEntreTemps } from "../superviseur/store";
import { findSiteRepo, type SiteRepoInfo } from "./depot-site";
import { resolveDeployment } from "./deploiement";
import { getRecState, patchRecState, setAttention, type RecStatePatch } from "./etat-reco";
import { hasAutopilotMergeIntent } from "./garde-etat";
import { recordEvent } from "./journal";
import { neutralOutcome } from "./neutre";
import { loadEffectivePolicy, pauseSite } from "./politique";
import { createGithubPort, type AutopilotGithub, type AutopilotStepDeps } from "./ports";
import {
  DEPLOY_NO_WORKFLOW_GRACE_MINUTES,
  MERGE_METHOD,
  PAUSE_MERGES_AFTER_ROLLBACK,
  ROLLBACK_CI_TIMEOUT_MINUTES,
  type AutopilotRecommendationState,
  type PullRequestLive,
  type StepContext,
  type StepOutcome,
} from "./types";

const MINUTE = 60_000;

interface RecRow {
  id: string;
  siteId: string;
  title: string;
  prUrl: string | null;
  prNumber: number | null;
}

interface Env {
  ctx: StepContext;
  github: AutopilotGithub;
  rec: RecRow;
  state: AutopilotRecommendationState;
  site: SiteRepoInfo;
  out: StepOutcome;
}

const errText = (e: unknown): string => maskSecrets(e instanceof Error ? e.message : String(e));
const isRace = (e: unknown) => e instanceof StatutModifieEntreTemps || e instanceof TransitionRefusee;

/** Refus définitif d'après l'erreur du port (statut HTTP 4xx hors délai/limite, ou drapeau `permanent`). */
function isPermanentRefusal(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const err = e as { permanent?: unknown; status?: unknown };
  if (err.permanent === true) return true;
  return typeof err.status === "number" && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
}

/** Chemins d'une PR : chaque fichier et, pour un renommage, l'ancien chemin. */
function pathSet(files: PullRequestLive["files"]): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    if (typeof f === "string") out.add(f);
    else {
      out.add(f.path);
      if (f.previousPath) out.add(f.previousPath);
    }
  }
  return out;
}

const sameFiles = (a: PullRequestLive["files"], b: PullRequestLive["files"]): boolean => {
  const sa = pathSet(a);
  const sb = pathSet(b);
  return sa.size === sb.size && [...sa].every((f) => sb.has(f));
};

export async function runRollbacks(ctx: StepContext, deps: AutopilotStepDeps = {}): Promise<StepOutcome> {
  const out = neutralOutcome();
  try {
    const rows = await prisma.autopilotRecState.findMany({
      where: {
        mergedBy: "AUTOPILOT",
        recommendation: { kind: "CODE", status: "DEPLOYING" },
        OR: [{ deployState: "FAILED" }, { postDeployState: "FAILED" }, { rollbackState: { in: ["PR_OPEN", "MERGED", "DONE", "FAILED"] } }],
      },
      select: { recommendationId: true, recommendation: { select: { id: true, siteId: true, title: true, prUrl: true, prNumber: true } } },
      orderBy: { recommendationId: "asc" },
    });
    if (rows.length === 0) return out;
    const github = deps.github ?? createGithubPort();
    for (const row of rows) {
      try {
        const state = await getRecState(row.recommendationId);
        if (!state || !hasAutopilotMergeIntent(state)) continue;
        const site = await findSiteRepo(row.recommendation.siteId);
        if (!site) throw new Error("dépôt du site introuvable");
        const env: Env = { ctx, github, rec: row.recommendation, state, site, out };
        if (await processOne(env)) out.processed += 1;
      } catch (e) {
        out.errors.push(`Retour arrière de ${row.recommendationId} : ${errText(e)}`);
      }
    }
  } catch (e) {
    out.errors.push(`Retour arrière : ${errText(e)}`);
  }
  return out;
}

/** Vrai si quelque chose a changé. */
async function processOne(env: Env): Promise<boolean> {
  const { state } = env;
  switch (state.rollbackState) {
    case "DONE":
      return finalize(env, "ROLLED_BACK");
    case "FAILED":
      return finalize(env, "FAILED");
    case "PR_OPEN":
      // Marque d'intention sans numéro : arrêt entre la marque et la création (ou erreur réseau incertaine).
      if (state.rollbackPrNumber === null) return resumeIntent(env);
      return followRevertPr(env);
    case "MERGED":
      return followRevertDeploy(env);
    default:
      // Une PR de retour arrière déjà posée n'est jamais recréée.
      if (state.rollbackPrNumber !== null) {
        await patchRecState(env.rec.id, { rollbackState: "PR_OPEN" });
        return true;
      }
      return startRollback(env);
  }
}

// ── Suspension du site ───────────────────────────────────────

async function suspendSite(env: Env, reason: string): Promise<void> {
  const { ctx, rec } = env;
  const res = await pauseSite(rec.siteId, reason, ctx.now);
  if (res.pausedAt && res.pausedAt.getTime() === ctx.now.getTime()) {
    await recordEvent({ type: "SITE_PAUSED", siteId: rec.siteId, recommendationId: rec.id, severity: "WARNING", message: `Fusions du site suspendues : ${reason}`.slice(0, 480) }, ctx.now);
  }
}

// ── a) Création de la PR de retour arrière ──────────────────

function failureReason(state: AutopilotRecommendationState): string {
  if (state.postDeployState === "FAILED") {
    const failing = (state.postDeployResult?.findings ?? []).filter((f) => !f.ok).slice(0, 3).map((f) => f.message);
    return `le contrôle après mise en ligne a échoué${failing.length ? ` (${failing.join(" ")})` : ""}`;
  }
  return `le déploiement a échoué${state.deployRunUrl ? ` (${state.deployRunUrl})` : ""}`;
}

async function startRollback(env: Env): Promise<boolean> {
  const { ctx, rec, state } = env;
  const reason = failureReason(state);
  if (PAUSE_MERGES_AFTER_ROLLBACK) await suspendSite(env, `retour arrière en cours, ${reason}`);
  if (rec.prNumber === null) return fail(env, "La proposition de modification (PR) d'origine est inconnue : impossible de l'annuler automatiquement.");
  // Marque d'intention posée AVANT l'appel de création : un arrêt entre les deux ne produira jamais une seconde PR (voir resumeIntent).
  await patchRecState(rec.id, { rollbackState: "PR_OPEN", rollbackAt: ctx.now });
  env.state = { ...state, rollbackState: "PR_OPEN", rollbackAt: ctx.now };
  return createRevert(env, reason);
}

/** Reprise d'une marque d'intention sans numéro : on cherche d'abord une PR de retour arrière ouverte ; en cas de doute, jamais de seconde PR. */
async function resumeIntent(env: Env): Promise<boolean> {
  const { github, rec, site } = env;
  if (rec.prNumber === null) return fail(env, "La proposition de modification (PR) d'origine est inconnue : impossible de l'annuler automatiquement.");
  let found: { number: number; url: string }[];
  try {
    found = await github.findOpenPullRequestsByHeadPrefix(site.repo, `revert-${rec.prNumber}-`);
  } catch (e) {
    return fail(env, `Impossible de vérifier si une proposition de modification (PR) d'annulation existe déjà (${errText(e)}) : aucune seconde annulation n'est créée, intervention nécessaire.`);
  }
  if (found.length > 1) return fail(env, "Plusieurs propositions de modification (PR) d'annulation ouvertes existent déjà pour cette modification : intervention nécessaire.");
  if (found.length === 1) return adoptRevert(env, found[0]!);
  return createRevert(env, failureReason(env.state));
}

async function adoptRevert(env: Env, created: { number: number; url: string }): Promise<boolean> {
  const { ctx, rec, state } = env;
  await patchRecState(rec.id, { rollbackState: "PR_OPEN", rollbackPrNumber: created.number, rollbackPrUrl: created.url });
  env.state = { ...state, rollbackState: "PR_OPEN", rollbackPrNumber: created.number, rollbackPrUrl: created.url };
  await recordEvent(
    { type: "ROLLBACK_STARTED", siteId: rec.siteId, recommendationId: rec.id, severity: "WARNING", message: `Retour arrière lancé pour « ${rec.title} » : ${failureReason(state)}.`.slice(0, 480), prUrl: created.url },
    ctx.now,
  );
  try {
    const verdict = await checkRevertFiles(env, created.number, null);
    if (verdict) return fail(env, verdict, created.number);
  } catch (e) {
    env.out.errors.push(`Contrôle des fichiers de l'annulation (repris au prochain cycle) : ${errText(e)}`);
  }
  return true;
}

async function createRevert(env: Env, reason: string): Promise<boolean> {
  const { ctx, github, rec, state, site } = env;
  let created: { number: number; url: string; headSha: string };
  try {
    created = await github.createRevertPullRequest(site.repo, rec.prNumber!, {
      title: `Annulation automatique : ${rec.title}`.slice(0, 250),
      body: [
        `Annulation automatique de la proposition de modification (PR) #${rec.prNumber}${rec.prUrl ? ` (${rec.prUrl})` : ""}.`,
        "",
        `Raison : ${reason}.`,
        "",
        "Cette annulation a été ouverte par l'autopilote SEO de Mission Control. Les fusions du site restent suspendues jusqu'à votre reprise.",
      ].join("\n"),
    });
  } catch (e) {
    const failedAt = state.postDeployState === "FAILED" ? state.postDeployAt : (state.deployFinishedAt ?? state.mergedAt);
    const tooLong = !!failedAt && ctx.now.getTime() - failedAt.getTime() > ROLLBACK_CI_TIMEOUT_MINUTES * MINUTE;
    if (isPermanentRefusal(e) || tooLong) return fail(env, `La proposition de modification (PR) d'annulation n'a pas pu être créée : ${errText(e)}`);
    // La marque d'intention reste : au prochain cycle, on cherche d'abord une PR déjà ouverte avant d'en créer une.
    env.out.errors.push(`Création de la proposition de modification (PR) d'annulation (vérification puis réessai au prochain cycle) : ${errText(e)}`);
    return false;
  }
  return adoptRevert(env, created);
}

/** Texte d'échec si les fichiers de l'annulation ne sont pas exactement ceux de la PR d'origine ; null s'ils le sont. Lève en cas d'erreur réseau. */
async function checkRevertFiles(env: Env, revertNumber: number, revertLive: PullRequestLive | null): Promise<string | null> {
  const { github, rec, site } = env;
  if (rec.prNumber === null) return "La proposition de modification (PR) d'origine est inconnue.";
  const original = await github.getPullRequest(site.repo, rec.prNumber);
  if (!original) return "La proposition de modification (PR) d'origine est introuvable : ses fichiers ne peuvent pas être comparés.";
  const revert = revertLive ?? (await github.getPullRequest(site.repo, revertNumber));
  if (!revert) return "La proposition de modification (PR) d'annulation est introuvable.";
  if (original.filesTruncated || revert.filesTruncated) return "La liste des fichiers est incomplète : l'annulation ne peut pas être vérifiée, elle n'est pas fusionnée.";
  if (!sameFiles(original.files, revert.files)) return "Les fichiers de la proposition de modification (PR) d'annulation ne sont pas exactement ceux de la PR d'origine : annulation refusée.";
  return null;
}

// ── b) Suivi de la PR de retour arrière ──────────────────────

async function followRevertPr(env: Env): Promise<boolean> {
  const { ctx, github, rec, state, site } = env;
  const number = state.rollbackPrNumber;
  if (number === null) return fail(env, "Numéro de la proposition de modification (PR) d'annulation inconnu.");
  const live = await github.getPullRequest(site.repo, number);
  if (!live) return fail(env, "La proposition de modification (PR) d'annulation est introuvable.");
  if (live.state === "MERGED") {
    await patchRecState(rec.id, { rollbackState: "MERGED" });
    return true;
  }
  if (live.state === "CLOSED") return fail(env, "La proposition de modification (PR) d'annulation a été fermée sans être fusionnée.");

  if (live.checks === "FAILURE") return fail(env, "Les contrôles de la proposition de modification (PR) d'annulation sont en échec.");
  if (live.checks !== "SUCCESS") {
    const since = state.rollbackAt ?? ctx.now;
    if (ctx.now.getTime() - since.getTime() > ROLLBACK_CI_TIMEOUT_MINUTES * MINUTE) {
      return fail(env, `Les contrôles de la proposition de modification (PR) d'annulation ne sont pas terminés après ${ROLLBACK_CI_TIMEOUT_MINUTES} minutes.`);
    }
    return false;
  }
  if (live.mergeable === false) return fail(env, "La proposition de modification (PR) d'annulation est en conflit avec la branche du site.");
  if (live.mergeable === null || live.draft) return false;

  const mismatch = await checkRevertFiles(env, number, live);
  if (mismatch) return fail(env, mismatch, number);

  const merge = await github.mergePullRequest(site.repo, number, { sha: live.headSha, method: MERGE_METHOD });
  if (merge.merged) {
    await patchRecState(rec.id, { rollbackState: "MERGED" });
    return true;
  }
  if (merge.reason === "STALE_SHA") return false;
  return fail(env, `GitHub a refusé la fusion de la proposition de modification (PR) d'annulation : ${merge.message}`);
}

// ── c) Suivi du déploiement du retour arrière ────────────────

async function followRevertDeploy(env: Env): Promise<boolean> {
  const { ctx, github, rec, state, site } = env;
  const number = state.rollbackPrNumber;
  if (number === null) return fail(env, "Numéro de la proposition de modification (PR) d'annulation inconnu.");
  const info = await github.getMergeInfo(site.repo, number);
  if (!info.merged || !info.commitSha) return false;
  const mergedAt = info.mergedAt ?? state.rollbackAt ?? ctx.now;

  const policy = await loadEffectivePolicy(rec.siteId);
  const branch = site.defaultBranch ?? (await github.getDefaultBranch(site.repo));
  const runs = await github.listWorkflowRuns(site.repo, { sha: info.commitSha, branch });
  const result = resolveDeployment(runs, { deployWorkflow: policy.deployWorkflow, mergedAt, now: ctx.now, timeoutMinutes: policy.deployTimeoutMinutes });

  switch (result.state) {
    case "SUCCEEDED":
      return succeed(env);
    case "NO_WORKFLOW":
      if (ctx.now.getTime() - mergedAt.getTime() >= DEPLOY_NO_WORKFLOW_GRACE_MINUTES * MINUTE) return succeed(env);
      return false;
    case "FAILED":
      return fail(env, `Le déploiement du retour arrière a échoué${result.url ? ` (${result.url})` : ""}.`);
    case "TIMEOUT":
      if (await setAttention(rec.id, "DEPLOY_TIMEOUT", ctx.now)) {
        const base = { siteId: rec.siteId, recommendationId: rec.id, prUrl: state.rollbackPrUrl };
        await recordEvent({ ...base, type: "DEPLOY_TIMEOUT", severity: "WARNING", message: "Le déploiement du retour arrière n'est pas terminé dans le délai : à regarder." }, ctx.now);
        await recordEvent({ ...base, type: "ATTENTION_RAISED", severity: "WARNING", message: "Validation demandée : déploiement du retour arrière trop long.", detail: { reason: "DEPLOY_TIMEOUT" } }, ctx.now);
        return true;
      }
      return false;
    default:
      return false;
  }
}

// ── d) Succès, e) échec ──────────────────────────────────────

async function succeed(env: Env): Promise<boolean> {
  await patchRecState(env.rec.id, { rollbackState: "DONE" });
  env.state = { ...env.state, rollbackState: "DONE" };
  return finalize(env, "ROLLED_BACK");
}

async function fail(env: Env, reason: string, closeRevert?: number): Promise<boolean> {
  const { github, rec, site } = env;
  const message = maskSecrets(reason);
  if (closeRevert !== undefined) {
    try {
      await github.closePullRequest(site.repo, closeRevert, `Annulation automatique abandonnée : ${message}`);
    } catch (e) {
      env.out.errors.push(`Fermeture de la proposition de modification (PR) d'annulation : ${errText(e)}`);
    }
  }
  const patch: RecStatePatch = { rollbackState: "FAILED" };
  await patchRecState(rec.id, patch);
  env.state = { ...env.state, rollbackState: "FAILED" };
  return finalize(env, "FAILED", message);
}

/** Dernière étape : DEPLOYING vers ROLLED_BACK ou FAILED, attention, journal, site suspendu. Rejouable : rien n'est journalisé tant que le statut n'a pas bougé. */
async function finalize(env: Env, target: "ROLLED_BACK" | "FAILED", reason?: string): Promise<boolean> {
  const { ctx, rec, state } = env;
  const base = { siteId: rec.siteId, recommendationId: rec.id, prUrl: state.rollbackPrUrl ?? rec.prUrl };
  try {
    await moveRecommendation(rec.id, target, target === "FAILED" ? { lastError: reason ?? "Le retour arrière a échoué." } : {}, ctx.now);
  } catch (e) {
    if (isRace(e)) return false;
    throw e;
  }
  if (target === "ROLLED_BACK") {
    if (PAUSE_MERGES_AFTER_ROLLBACK) await suspendSite(env, "retour arrière effectué, reprise des fusions à votre décision");
    await recordEvent({ ...base, type: "ROLLBACK_DONE", severity: "WARNING", message: `Retour arrière terminé pour « ${rec.title} » : le site est revenu à l'état précédent.` }, ctx.now);
    if (await setAttention(rec.id, "ROLLED_BACK", ctx.now)) {
      await recordEvent({ ...base, type: "ATTENTION_RAISED", severity: "WARNING", message: "Validation demandée : une modification a été annulée.", detail: { reason: "ROLLED_BACK" } }, ctx.now);
    }
    return true;
  }
  await suspendSite(env, "retour arrière échoué, intervention nécessaire");
  await recordEvent({ ...base, type: "ROLLBACK_FAILED", severity: "CRITICAL", message: `Le retour arrière a échoué pour « ${rec.title} » : ${reason ?? "cause inconnue"}`.slice(0, 480) }, ctx.now);
  if (await setAttention(rec.id, "ROLLBACK_FAILED", ctx.now)) {
    await recordEvent({ ...base, type: "ATTENTION_RAISED", severity: "CRITICAL", message: "Intervention urgente : le retour arrière a échoué.", detail: { reason: "ROLLBACK_FAILED" } }, ctx.now);
  }
  return true;
}
