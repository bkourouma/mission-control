/**
 * Suivi du déploiement des pull requests fusionnées par l'autopilote (workflows GitHub Actions) : en attente, en cours, réussi, échoué,
 * dépassé ou sans workflow. Étape `deploy` du cycle ; elle continue même quand l'autopilote est désactivé (elle surveille ce qui est déjà
 * fusionné). Seules les fusions de l'autopilote sont suivies : une fusion à la main n'est jamais surveillée.
 */
import { prisma } from "@/lib/db";
import { maskSecrets } from "../superviseur/masque";
import { TransitionRefusee } from "../superviseur/statuts";
import { moveRecommendation, StatutModifieEntreTemps } from "../superviseur/store";
import { findSiteRepo } from "./depot-site";
import { clearAttention, getRecState, patchRecState, setAttention, type RecStatePatch } from "./etat-reco";
import { hasAutopilotMergeIntent } from "./garde-etat";
import { recordEvent } from "./journal";
import { neutralOutcome } from "./neutre";
import { loadEffectivePolicy } from "./politique";
import { createGithubPort, type AutopilotGithub, type AutopilotStepDeps, type WorkflowRunLive } from "./ports";
import { DEPLOY_DISCOVERY_MINUTES, type AutopilotRecommendationState, type DeployState, type StepContext, type StepOutcome } from "./types";

const MINUTE = 60_000;

const isPending = (r: WorkflowRunLive) => r.status === "QUEUED" || r.status === "IN_PROGRESS";
const workflowKey = (r: WorkflowRunLive) => (r.path ?? r.name).toLowerCase();

/**
 * État du déploiement d'après les exécutions de workflow du commit de fusion. Pure.
 * - Un échec net (conclusion FAILURE) donne FAILED.
 * - Une exécution annulée est INCERTAINE, jamais un échec (une annulation est souvent le fait d'un nouveau push qui relance le workflow) : elle
 *   compte comme « en cours » tant qu'une exécution plus récente du même workflow ne la remplace pas, jusqu'au délai TIMEOUT.
 * - Les exécutions terminées sans réussite ni échec net (conclusion « OTHER ») ne comptent ni pour ni contre : le contrôle en ligne tranche.
 */
export function evaluateDeployment(
  runs: WorkflowRunLive[],
  ctx: { mergedAt: Date; now: Date; timeoutMinutes: number },
): { state: DeployState; url: string | null } {
  const completed = runs.filter((r) => r.status === "COMPLETED");
  const failed = completed.find((r) => r.conclusion === "FAILURE");
  if (failed) return { state: "FAILED", url: failed.url };

  const newestId = new Map<string, number>();
  for (const r of runs) newestId.set(workflowKey(r), Math.max(newestId.get(workflowKey(r)) ?? 0, r.id));
  const uncertain = completed.filter((r) => r.conclusion === "CANCELLED" && r.id === newestId.get(workflowKey(r)));
  const inFlight = [...runs.filter(isPending), ...uncertain];
  const succeeded = completed.filter((r) => r.conclusion === "SUCCESS");
  if (inFlight.length === 0 && succeeded.length > 0) return { state: "SUCCEEDED", url: succeeded[succeeded.length - 1]!.url };

  const elapsed = ctx.now.getTime() - ctx.mergedAt.getTime();
  if (elapsed > ctx.timeoutMinutes * MINUTE) return { state: "TIMEOUT", url: inFlight[0]?.url ?? succeeded[0]?.url ?? null };
  if (inFlight.length > 0) return { state: "RUNNING", url: inFlight[0]!.url };
  // Aucune exécution exploitable.
  return { state: elapsed < DEPLOY_DISCOVERY_MINUTES * MINUTE ? "WAITING" : "NO_WORKFLOW", url: null };
}

/** Mot « cd » seul, « deploy » ou « déploi… » dans le nom ou le chemin du workflow. */
const DEPLOY_LIKE = /deploy|d[ée]ploi|(^|[^a-z0-9])cd([^a-z0-9]|$)/i;

/**
 * Garde les exécutions du workflow de déploiement du site. Réglage `deployWorkflow` : nom, chemin ou nom de fichier (sans tenir compte de la casse).
 * Sans réglage, un workflow est reconnu comme déploiement si son nom ou son chemin contient « deploy », « déploi » ou « cd » (mot) ; les autres
 * (intégration continue…) ne servent jamais à conclure : leur échec ne déclenche JAMAIS de retour arrière. Aucun workflow reconnu : liste vide.
 */
export function filterDeployRuns(runs: WorkflowRunLive[], deployWorkflow: string | null): WorkflowRunLive[] {
  const target = deployWorkflow?.trim().toLowerCase();
  if (!target) return runs.filter((r) => DEPLOY_LIKE.test(`${r.name} ${r.path ?? ""}`));
  return runs.filter((r) => {
    const path = r.path?.toLowerCase() ?? "";
    const file = path.split("/").pop() ?? "";
    return r.name.toLowerCase() === target || path === target || file === target;
  });
}

/**
 * État du déploiement à partir de TOUTES les exécutions du commit. Heuristique des chaînes (workflow_run : une intégration continue qui en déclenche
 * une autre, de déploiement) : tant qu'un workflow qui n'est pas celui de déploiement est en file ou en cours, le déploiement peut encore démarrer,
 * donc ni WAITING ni NO_WORKFLOW ne sont conclus (RUNNING) ; une fois ces workflows terminés, une fenêtre de DEPLOY_DISCOVERY_MINUTES laisse le
 * workflow chaîné apparaître avant NO_WORKFLOW. Un succès n'est pas conclu pendant les premières minutes tant qu'un autre workflow tourne.
 * `upstreamDoneAt` : moment où les workflows amont ont été vus terminés (mémorisé par l'appelant ; `undefined` = pas de mémoire, pas de fenêtre).
 */
export function resolveDeployment(
  allRuns: WorkflowRunLive[],
  opts: { deployWorkflow: string | null; mergedAt: Date; now: Date; timeoutMinutes: number; upstreamDoneAt?: Date | null },
): { state: DeployState; url: string | null; upstreamDoneAt: Date | null } {
  const deployRuns = filterDeployRuns(allRuns, opts.deployWorkflow);
  const upstream = allRuns.filter((r) => !deployRuns.includes(r));
  const upstreamPending = upstream.find(isPending);
  const base = evaluateDeployment(deployRuns, opts);
  const elapsed = opts.now.getTime() - opts.mergedAt.getTime();
  if ((base.state === "WAITING" || base.state === "NO_WORKFLOW") && upstream.length > 0) {
    if (upstreamPending) return { state: "RUNNING", url: upstreamPending.url, upstreamDoneAt: null };
    if (opts.upstreamDoneAt !== undefined) {
      const done = opts.upstreamDoneAt ?? opts.now;
      if (opts.now.getTime() - done.getTime() < DEPLOY_DISCOVERY_MINUTES * MINUTE) return { state: "WAITING", url: null, upstreamDoneAt: done };
      return { ...base, state: "NO_WORKFLOW", upstreamDoneAt: done };
    }
  }
  if (base.state === "SUCCEEDED" && upstreamPending && elapsed < DEPLOY_DISCOVERY_MINUTES * MINUTE) {
    return { state: "RUNNING", url: upstreamPending.url, upstreamDoneAt: null };
  }
  return { ...base, upstreamDoneAt: null };
}

const errText = (e: unknown): string => maskSecrets(e instanceof Error ? e.message : String(e));
const isRace = (e: unknown) => e instanceof StatutModifieEntreTemps || e instanceof TransitionRefusee;

const WATCHED_STATES: ReadonlyArray<DeployState | null> = [null, "WAITING", "RUNNING", "NO_WORKFLOW", "TIMEOUT"];

/** Raccorde au suivi une fusion de l'autopilote restée en statut MERGED (la fusion n'a pas pu la passer en DEPLOYING). */
async function reconcileMerged(ctx: StepContext, out: StepOutcome): Promise<void> {
  const rows = await prisma.autopilotRecState.findMany({
    where: { mergedBy: "AUTOPILOT", mergedAt: { not: null }, mergeCommitSha: { not: null }, recommendation: { kind: "CODE", status: "MERGED" } },
    select: { recommendationId: true },
    orderBy: { recommendationId: "asc" },
  });
  for (const row of rows) {
    try {
      const state = await getRecState(row.recommendationId);
      if (!hasAutopilotMergeIntent(state) || !state?.mergeCommitSha) continue;
      await moveRecommendation(row.recommendationId, "DEPLOYING", {}, ctx.now);
      await patchRecState(row.recommendationId, { deployState: state.deployState ?? "WAITING", postDeployState: state.postDeployState ?? "PENDING" });
      out.notes.push(`Recommandation ${row.recommendationId} : passée en déploiement.`);
    } catch (e) {
      if (!isRace(e)) out.errors.push(`Raccordement de ${row.recommendationId} : ${errText(e)}`);
    }
  }
}

export async function runDeployWatch(ctx: StepContext, deps: AutopilotStepDeps = {}): Promise<StepOutcome> {
  const out = neutralOutcome();
  try {
    await reconcileMerged(ctx, out);
    const rows = await prisma.autopilotRecState.findMany({
      where: { mergedBy: "AUTOPILOT", mergeCommitSha: { not: null }, rollbackState: null, recommendation: { kind: "CODE", status: "DEPLOYING" } },
      select: { recommendationId: true, recommendation: { select: { id: true, siteId: true, title: true, prUrl: true } } },
      orderBy: { recommendationId: "asc" },
    });
    if (rows.length === 0) return out;
    const github = deps.github ?? createGithubPort();
    for (const row of rows) {
      try {
        const state = await getRecState(row.recommendationId);
        if (!state || !hasAutopilotMergeIntent(state) || !state.mergeCommitSha || !state.mergedAt) continue;
        if (!WATCHED_STATES.includes(state.deployState)) continue;
        if (await watchOne(ctx, github, row.recommendation, state)) out.processed += 1;
      } catch (e) {
        out.errors.push(`Suivi du déploiement de ${row.recommendationId} : ${errText(e)}`);
      }
    }
  } catch (e) {
    out.errors.push(`Suivi du déploiement : ${errText(e)}`);
  }
  return out;
}

/** Vrai si quelque chose a changé pour cette recommandation. */
async function watchOne(
  ctx: StepContext,
  github: AutopilotGithub,
  rec: { id: string; siteId: string; title: string; prUrl: string | null },
  state: AutopilotRecommendationState,
): Promise<boolean> {
  const site = await findSiteRepo(rec.siteId);
  if (!site) throw new Error("dépôt du site introuvable");
  const policy = await loadEffectivePolicy(rec.siteId);
  const branch = site.defaultBranch ?? (await github.getDefaultBranch(site.repo));
  const runs = await github.listWorkflowRuns(site.repo, { sha: state.mergeCommitSha!, branch });
  const result = resolveDeployment(runs, {
    deployWorkflow: policy.deployWorkflow,
    mergedAt: state.mergedAt!,
    now: ctx.now,
    timeoutMinutes: policy.deployTimeoutMinutes,
    // Hors états finaux, `deployFinishedAt` mémorise le moment où les workflows amont ont été vus terminés (fenêtre de découverte d'une chaîne).
    upstreamDoneAt: state.deployFinishedAt,
  });

  const base = { siteId: rec.siteId, recommendationId: rec.id, prUrl: rec.prUrl };
  const patch: RecStatePatch = {};
  let changed = false;
  if (state.deployStartedAt === null) {
    patch.deployStartedAt = ctx.now;
    changed = true;
  }
  const stateChanged = state.deployState !== result.state;
  if (stateChanged) {
    patch.deployState = result.state;
    changed = true;
  }
  if (result.url !== null && result.url !== state.deployRunUrl) {
    patch.deployRunUrl = result.url;
    changed = true;
  }
  if (stateChanged && (result.state === "SUCCEEDED" || result.state === "FAILED")) {
    patch.deployFinishedAt = ctx.now;
    changed = true;
  } else if (result.upstreamDoneAt !== null && result.upstreamDoneAt.getTime() !== state.deployFinishedAt?.getTime()) {
    patch.deployFinishedAt = result.upstreamDoneAt;
    changed = true;
  }
  if (!changed) return false;
  await patchRecState(rec.id, patch);
  if (state.deployStartedAt === null) {
    await recordEvent({ ...base, type: "DEPLOY_WATCH_STARTED", message: `Suivi du déploiement commencé pour « ${rec.title} ».` }, ctx.now);
  }
  if (!stateChanged) return true;

  const detail = result.url ? { url: result.url } : undefined;
  switch (result.state) {
    case "NO_WORKFLOW":
      await recordEvent(
        { ...base, type: "DEPLOY_WATCH_STARTED", message: "Aucun workflow de déploiement observé : le contrôle en ligne attendra le délai de grâce." },
        ctx.now,
      );
      break;
    case "SUCCEEDED":
      if (state.attentionReason === "DEPLOY_TIMEOUT") await clearAttention(rec.id);
      await recordEvent({ ...base, type: "DEPLOY_OK", message: "Déploiement réussi.", detail }, ctx.now);
      break;
    case "FAILED":
      await recordEvent({ ...base, type: "DEPLOY_FAILED", severity: "WARNING", message: "Le déploiement a échoué : retour arrière à venir.", detail }, ctx.now);
      if (await setAttention(rec.id, "DEPLOY_FAILED", ctx.now)) {
        await recordEvent({ ...base, type: "ATTENTION_RAISED", severity: "WARNING", message: "Validation demandée : le déploiement a échoué.", detail: { reason: "DEPLOY_FAILED" } }, ctx.now);
      }
      break;
    case "TIMEOUT":
      await recordEvent(
        { ...base, type: "DEPLOY_TIMEOUT", severity: "WARNING", message: "Le déploiement n'est pas terminé dans le délai : aucun retour arrière, à regarder.", detail },
        ctx.now,
      );
      if (await setAttention(rec.id, "DEPLOY_TIMEOUT", ctx.now)) {
        await recordEvent({ ...base, type: "ATTENTION_RAISED", severity: "WARNING", message: "Validation demandée : déploiement trop long.", detail: { reason: "DEPLOY_TIMEOUT" } }, ctx.now);
      }
      break;
    default:
      break;
  }
  return true;
}
