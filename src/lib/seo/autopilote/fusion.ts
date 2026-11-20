/**
 * Fusion automatique des pull requests vérifiées : décision pure d'éligibilité (`evaluateMergeEligibility`), puis étape du cycle
 * (`runAutoMerge`) qui réconcilie les fusions restées sans confirmation, évalue chaque candidat sur l'état LU SUR GITHUB et fusionne en
 * trois temps (instantané de référence, intention en base, appel GitHub épinglé sur le commit vérifié).
 *
 * Principe : dans le doute, on ne fusionne pas. Une fusion faite à la main (mergedBy différent de AUTOPILOT) n'est jamais touchée.
 */
import { prisma } from "@/lib/db";
import { maskSecrets } from "../superviseur/masque";
import { TransitionRefusee } from "../superviseur/statuts";
import { settleManualMerge } from "../superviseur/suivi-pr";
import { getRecommendation, moveRecommendation, StatutModifieEntreTemps } from "../superviseur/store";
import type { Recommendation, RecommendationStatus } from "../superviseur/types";
import { findProtectedPathViolations } from "./chemins-proteges";
import { isAutoMergeEnabledByEnv, isAutopilotCycleEnabled, mergeToken } from "./config";
import { captureSiteSnapshot, pathsToCheck, siteOrigin } from "./controle-en-ligne";
import { findSiteRepo, type SiteRepoInfo } from "./depot-site";
import { clearAttention, countMergesToday, getRecState, hasMergeInFlight, patchRecState, setAttention } from "./etat-reco";
import { hasAutopilotMergeIntent, isVerdictUsable, mergeCancelPatch, mergeConfirmPatch, mergeIntentPatch } from "./garde-etat";
import { hasEventSince, listEvents, recordEvent } from "./journal";
import { neutralOutcome } from "./neutre";
import { capabilityExtentBlock } from "../operations/capacites";
import { verificationKnowledgeProblem } from "../operations/connaissances";
import { evidenceApprovalGate } from "../operations/preuves";
import { editorialPullRequestProblem } from "../operations/editorial-plan";
import { loadEffectivePolicy } from "./politique";
import { createGithubPort, type AutopilotGithub, type AutopilotStepDeps } from "./ports";
import {
  MERGE_METHOD,
  type AttentionReason,
  type AutopilotRecommendationState,
  type AutopilotRule,
  type EffectiveAutopilotPolicy,
  type MergeCheckInput,
  type MergeDecision,
  type PullRequestLive,
  type StepContext,
  type StepOutcome,
} from "./types";

// ── Décision pure ────────────────────────────────────────────

function block(rule: AutopilotRule, message: string, attention: AttentionReason | null = null): MergeDecision {
  return { merge: false, rule, message, attention };
}

const INACTIVE_MESSAGES: Partial<Record<AutopilotRule, string>> = {
  KILL_SWITCH: "L'autopilote est coupé : aucune fusion automatique.",
  SITE_DISABLED: "L'autopilote est désactivé pour ce site : aucune fusion automatique.",
  REPO_NOT_LINKED: "Aucun dépôt n'est relié à ce site : aucune fusion automatique.",
  MERGE_DISABLED: "Les fusions automatiques sont désactivées.",
  SITE_PAUSED: "Les fusions automatiques de ce site sont suspendues.",
};

/**
 * Peut-on fusionner cette pull request maintenant ? Pure : tout ce dont elle a besoin lui est donné. La première règle qui échoue bloque.
 * `attention` non nulle = une personne doit intervenir (WhatsApp) ; nulle = simple attente ou blocage déjà connu.
 */
export function evaluateMergeEligibility(input: MergeCheckInput, env: NodeJS.ProcessEnv = process.env): MergeDecision {
  const { rec, state, policy, live } = input;

  // 1. Interrupteurs et politique.
  if (!isAutopilotCycleEnabled(env)) return block("KILL_SWITCH", INACTIVE_MESSAGES.KILL_SWITCH as string);
  if (!policy.active) {
    const rule = policy.inactiveReason ?? "KILL_SWITCH";
    return block(rule, INACTIVE_MESSAGES[rule] ?? "L'autopilote n'est pas actif pour ce site : aucune fusion automatique.");
  }
  if (!isAutoMergeEnabledByEnv(env)) return block("MERGE_DISABLED", INACTIVE_MESSAGES.MERGE_DISABLED as string);
  if (!policy.mergeActive) {
    const rule: AutopilotRule = policy.mergeInactiveReason === "SITE_PAUSED" ? "SITE_PAUSED" : "MERGE_DISABLED";
    const reason = rule === "SITE_PAUSED" && policy.pauseReason ? ` (${policy.pauseReason})` : "";
    return block(rule, `${INACTIVE_MESSAGES[rule] as string}${reason}`);
  }

  // 2. La recommandation.
  if (rec.kind !== "CODE" || rec.status !== "READY_TO_MERGE") {
    return block("NOT_MERGEABLE", "La recommandation n'est pas une modification de code prête à être fusionnée.");
  }
  if (state?.attentionReason) {
    const attention = state.attentionReason;
    if (attention === "VERIFIER_REFUSED") return block("VERIFIER_REFUSED", "Le vérificateur a refusé cette modification : elle attend une décision de votre part.");
    if (attention === "PROTECTED_PATH") return block("PROTECTED_PATH", "Cette modification touche un chemin protégé : elle attend votre validation.");
    return block("NOT_MERGEABLE", "Cette modification attend une intervention de votre part avant toute fusion automatique.");
  }

  // 3. La pull request (état lu sur GitHub ; `rec.hasConflicts` n'est qu'indicatif).
  if (live.state !== "OPEN") return block("NOT_MERGEABLE", "La proposition de modification (PR) n'est plus ouverte.");
  if (live.draft) return block("NOT_MERGEABLE", "La proposition de modification (PR) est encore un brouillon.");
  if (live.changesRequested) return block("NOT_MERGEABLE", "Des modifications ont été demandées sur la proposition de modification (PR).");
  if (live.mergeable === false) return block("NOT_MERGEABLE", "La proposition de modification (PR) est en conflit avec sa branche cible.", "MERGE_CONFLICT");
  if (live.mergeable === null) return block("NOT_MERGEABLE", "GitHub calcule encore si la proposition de modification (PR) est fusionnable : nouvel essai au prochain passage.");

  // 4. Les contrôles de GitHub.
  if (live.checks !== "SUCCESS") {
    if (live.checks === "FAILURE") return block("CI_NOT_GREEN", "Des contrôles de la proposition de modification (PR) sont en échec.", "CI_FAILING");
    if (live.checks === "NONE") return block("CI_NOT_GREEN", "Aucun contrôle sur le dépôt : pas de fusion automatique.");
    return block("CI_NOT_GREEN", "Les contrôles de la proposition de modification (PR) ne sont pas terminés.");
  }

  // 5. Chemins protégés, puis liens symboliques et sous-modules (jamais fusionnés sans une personne : leur contenu échappe au contrôle des chemins).
  if (live.specialFiles.length > 0) {
    const shown = live.specialFiles.slice(0, 3).join(", ");
    const more = live.specialFiles.length > 3 ? ` et ${live.specialFiles.length - 3} autre(s)` : "";
    return block("PROTECTED_PATH", `La proposition de modification (PR) ajoute ou modifie un lien symbolique ou un sous-module (${shown}${more}) : elle attend votre validation.`, "PROTECTED_PATH");
  }
  if (input.protectedViolations.length > 0) {
    const shown = input.protectedViolations.slice(0, 3).join(", ");
    const more = input.protectedViolations.length > 3 ? ` et ${input.protectedViolations.length - 3} autre(s)` : "";
    return block("PROTECTED_PATH", `La proposition de modification (PR) touche un chemin protégé (${shown}${more}) : elle attend votre validation.`, "PROTECTED_PATH");
  }

  // 6. Le verdict du vérificateur, pour exactement le commit de tête.
  if (!isVerdictUsable(state, live.headSha)) {
    if (state && state.verifyState === "DONE" && state.verifyVerdict === "REFUS" && state.verifiedHeadSha === live.headSha) {
      return block("VERIFIER_REFUSED", "Le vérificateur a refusé cette modification : elle attend une décision de votre part.", "VERIFIER_REFUSED");
    }
    return block("VERIFIER_REQUIRED", "Aucun verdict favorable du vérificateur pour le commit actuel de la proposition de modification (PR).");
  }

  // 7 à 10. Plafonds, fusion en cours, déploiement précédent, jeton.
  if (input.mergesToday >= policy.maxMergesPerDay) {
    return block("CAP_MERGES_PER_DAY", `Le plafond de ${policy.maxMergesPerDay} fusion(s) automatique(s) par jour est atteint pour ce site.`);
  }
  if (input.mergeInFlight) return block("MERGE_IN_FLIGHT", "Une autre fusion de ce dépôt n'est pas encore en ligne et contrôlée.");
  if (!input.previousDeploymentHealthy) return block("DEPLOY_UNHEALTHY", "Le déploiement précédent du dépôt n'est pas sain : aucune fusion tant qu'il n'est pas rétabli.");
  if (!input.mergeTokenPresent) return block("MERGE_TOKEN_MISSING", "Aucun jeton de fusion n'est configuré côté serveur (GITHUB_MERGE_TOKEN).", "MERGE_TOKEN_MISSING");

  return { merge: true, headSha: live.headSha };
}

// ── Étape du cycle ───────────────────────────────────────────

const messageOf = (err: unknown): string => maskSecrets(err instanceof Error ? err.message : String(err));

function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Chemin d'une adresse de page (absolue ou relative), « / » pour l'accueil. */
function pathOf(url: string): string {
  try {
    return new URL(url, "https://site.invalid").pathname || "/";
  } catch {
    return url;
  }
}

type Candidate = { rec: Recommendation; info: SiteRepoInfo };
type Blocked = Extract<MergeDecision, { merge: false }>;

interface Run {
  ctx: StepContext;
  deps: AutopilotStepDeps;
  env: NodeJS.ProcessEnv;
  github: AutopilotGithub;
  outcome: StepOutcome;
}

/**
 * Passe une recommandation au statut `target` en suivant les transitions officielles, depuis son statut RÉEL (le suivi des pull requests
 * peut l'avoir déjà avancée). Tolère un changement de statut concurrent.
 */
async function advanceTo(id: string, target: RecommendationStatus, extra: { prState?: "MERGED" }, now: Date): Promise<Recommendation | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await getRecommendation(id);
    if (!current) return null;
    if (current.status === target) return current;
    try {
      return await moveRecommendation(id, target, extra, now);
    } catch (err) {
      if (err instanceof StatutModifieEntreTemps) continue;
      throw err;
    }
  }
  return getRecommendation(id);
}

/** Suites d'une fusion confirmée : commit enregistré, statut MERGED puis DEPLOYING, attente du déploiement. */
async function finalizeMerge(run: Run, rec: Recommendation, commitSha: string): Promise<void> {
  const { now } = run.ctx;
  await patchRecState(rec.id, mergeConfirmPatch(commitSha));
  try {
    const merged = await advanceTo(rec.id, "MERGED", { prState: "MERGED" }, now);
    if (merged && merged.status === "MERGED") await advanceTo(rec.id, "DEPLOYING", {}, now);
  } catch (err) {
    if (!(err instanceof TransitionRefusee)) throw err;
    run.outcome.errors.push(`Recommandation ${rec.id} : ${messageOf(err)}`);
  }
  const state = await getRecState(rec.id);
  if (state && state.deployState === null) await patchRecState(rec.id, { deployState: "WAITING", postDeployState: "PENDING" });
}

// ── Réconciliation ───────────────────────────────────────────

/** Écart d'horloge toléré entre la date de fusion lue sur GitHub et l'intention posée localement (voir `reconcile`). */
export const INTENT_CLOCK_TOLERANCE_MS = 120_000;

/**
 * Reprend les fusions dont l'intention a été posée mais pas confirmée (arrêt du processus, réponse perdue), ou confirmée sans que le statut
 * ait suivi : on relit l'état réel de la pull request sur GitHub.
 */
async function reconcile(run: Run): Promise<void> {
  const rows = await prisma.autopilotRecState.findMany({
    where: {
      mergedBy: "AUTOPILOT",
      mergedAt: { not: null },
      recommendation: { kind: "CODE", prNumber: { not: null }, status: { in: ["READY_TO_MERGE", "VERIFYING", "MERGED"] } },
    },
    select: { recommendationId: true, mergeCommitSha: true, deployState: true, recommendation: { select: { status: true } } },
  });
  for (const row of rows) {
    const incomplete = row.mergeCommitSha === null || row.recommendation.status !== "MERGED" || row.deployState === null;
    if (!incomplete) continue;
    try {
      const rec = await getRecommendation(row.recommendationId);
      const state = await getRecState(row.recommendationId);
      if (!rec || !state || rec.prNumber === null || !hasAutopilotMergeIntent(state)) continue;
      const info = await findSiteRepo(rec.siteId);
      if (!info) continue;
      const merge = await run.github.getMergeInfo(info.repo, rec.prNumber);
      if (merge.merged) {
        // La fusion n'est celle de l'autopilote que si elle ne date pas de plus de INTENT_CLOCK_TOLERANCE_MS AVANT l'intention : l'intention est
        // posée avec l'horloge de ce serveur, la fusion datée par GitHub (sans millisecondes) ; un écart d'horloge de quelques secondes ne doit
        // pas faire passer notre propre fusion pour une fusion manuelle. Dans la tolérance, elle est traitée comme la nôtre (déploiement et
        // contrôle en ligne suivis). Plus tôt, la pull request a été fusionnée avant par une personne : l'intention est annulée.
        if (!merge.mergedAt) {
          run.outcome.errors.push(`Recommandation ${rec.id} : date de fusion inconnue, attribution impossible pour l'instant.`);
          await flagStaleIntent(run, rec, state);
          continue;
        }
        if (state.mergedAt && merge.mergedAt.getTime() < state.mergedAt.getTime() - INTENT_CLOCK_TOLERANCE_MS) {
          await patchRecState(rec.id, mergeCancelPatch());
          await clearUncertainAttention(run, rec, state);
          run.outcome.notes.push(`Recommandation ${rec.id} : la proposition de modification (PR) avait été fusionnée avant l'intention de l'autopilote, elle n'est pas prise en charge.`);
          continue;
        }
        const commitSha = state.mergeCommitSha ?? merge.commitSha;
        if (!commitSha) {
          run.outcome.errors.push(`Recommandation ${rec.id} : la proposition de modification (PR) est fusionnée mais son commit de fusion est inconnu.`);
          await flagStaleIntent(run, rec, state);
          continue;
        }
        await finalizeMerge(run, rec, commitSha);
        await clearUncertainAttention(run, rec, state);
        const alreadyLogged = (await listEvents({ recommendationId: rec.id, types: ["MERGED"], limit: 1 })).total > 0;
        if (!alreadyLogged) {
          await recordEvent(
            {
              type: "MERGED",
              siteId: rec.siteId,
              recommendationId: rec.id,
              message: `La PR n°${rec.prNumber} a été fusionnée automatiquement (confirmation reprise après interruption).`,
              prUrl: rec.prUrl,
            },
            run.ctx.now,
          );
        }
        run.outcome.processed += 1;
        run.outcome.notes.push(`Fusion reprise pour la recommandation ${rec.id}.`);
      } else if (state.mergeCommitSha === null) {
        // Pas fusionnée (toujours ouverte ou fermée) : l'intention est annulée, la fusion sera réévaluée normalement.
        await patchRecState(rec.id, mergeCancelPatch());
        await clearUncertainAttention(run, rec, state);
        run.outcome.notes.push(`Intention de fusion annulée pour la recommandation ${rec.id} : la proposition de modification (PR) n'est pas fusionnée.`);
      }
    } catch (err) {
      run.outcome.errors.push(`Réconciliation de ${row.recommendationId} : ${messageOf(err)}`);
      try {
        const rec = await getRecommendation(row.recommendationId);
        const state = await getRecState(row.recommendationId);
        if (rec && state) await flagStaleIntent(run, rec, state);
      } catch {
        /* la panne est déjà notée */
      }
    }
  }
}

/** Délai au-delà duquel une intention de fusion sans confirmation appelle une personne. */
const STALE_INTENT_MS = 30 * 60_000;

/** Intention impossible à réconcilier depuis plus de 30 minutes : une personne doit vérifier la pull request (une seule fois). */
async function flagStaleIntent(run: Run, rec: Recommendation, state: AutopilotRecommendationState): Promise<void> {
  if (!hasAutopilotMergeIntent(state) || !state.mergedAt) return;
  if (run.ctx.now.getTime() - state.mergedAt.getTime() <= STALE_INTENT_MS) return;
  const isNew = await setAttention(rec.id, "MERGE_REFUSED", run.ctx.now);
  if (isNew) {
    await recordEvent(
      {
        type: "ATTENTION_RAISED",
        siteId: rec.siteId,
        recommendationId: rec.id,
        severity: "WARNING",
        message: `La fusion de la PR n°${rec.prNumber} est restée sans confirmation depuis plus de 30 minutes : vérifiez la PR sur GitHub.`,
        detail: { attention: "MERGE_REFUSED", cause: "INTENT_UNRESOLVED" },
        prUrl: rec.prUrl,
      },
      run.ctx.now,
    );
  }
}

/** La réconciliation a abouti (confirmée ou annulée) : l'attente « fusion incertaine » n'a plus lieu d'être. */
async function clearUncertainAttention(run: Run, rec: Recommendation, state: AutopilotRecommendationState): Promise<void> {
  if (state.attentionReason !== "MERGE_REFUSED") return;
  await clearAttention(rec.id);
  await recordEvent({ type: "ATTENTION_CLEARED", siteId: rec.siteId, recommendationId: rec.id, message: "La fusion incertaine est maintenant éclaircie : l'attente est levée.", prUrl: rec.prUrl }, run.ctx.now);
}

// ── Blocages et journal ──────────────────────────────────────

async function raiseAttention(run: Run, cand: Candidate, reason: AttentionReason, rule: AutopilotRule | null, message: string, detail?: unknown): Promise<void> {
  const isNew = await setAttention(cand.rec.id, reason, run.ctx.now);
  if (isNew) {
    await recordEvent(
      { type: "ATTENTION_RAISED", siteId: cand.info.siteId, recommendationId: cand.rec.id, rule, severity: "WARNING", message, detail, prUrl: cand.rec.prUrl },
      run.ctx.now,
    );
  }
}

/** Journalise le blocage (une entrée par jour UTC, site et règle) et, s'il appelle une personne, pose l'attention (une seule fois). */
async function journalBlock(run: Run, cand: Candidate, decision: Blocked, message: string): Promise<void> {
  const { now } = run.ctx;
  const alreadyLogged = await hasEventSince({ siteId: cand.info.siteId, type: "MERGE_BLOCKED", rule: decision.rule, since: startOfUtcDay(now) });
  if (!alreadyLogged) {
    await recordEvent(
      {
        type: "MERGE_BLOCKED",
        siteId: cand.info.siteId,
        recommendationId: cand.rec.id,
        rule: decision.rule,
        severity: decision.attention ? "WARNING" : "INFO",
        message,
        prUrl: cand.rec.prUrl,
      },
      now,
    );
  }
  if (decision.attention) await raiseAttention(run, cand, decision.attention, decision.rule, message);
}

// ── Candidats ────────────────────────────────────────────────

/** Recommandations CODE prêtes à fusionner, groupées par dépôt, la plus ancienne d'abord. Un site sans dépôt relié est ignoré. */
async function listCandidates(): Promise<Map<string, Candidate[]>> {
  const rows = await prisma.seoRecommendation.findMany({
    where: { kind: "CODE", status: "READY_TO_MERGE", prNumber: { not: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const sites = new Map<string, SiteRepoInfo | null>();
  const byRepo = new Map<string, Candidate[]>();
  for (const row of rows) {
    const rec = await getRecommendation(row.id);
    if (!rec || rec.prNumber === null) continue;
    if (!sites.has(rec.siteId)) sites.set(rec.siteId, await findSiteRepo(rec.siteId).catch(() => null));
    const info = sites.get(rec.siteId);
    if (!info) continue;
    const list = byRepo.get(info.repo) ?? [];
    list.push({ rec, info });
    byRepo.set(info.repo, list);
  }
  return byRepo;
}

/** Aucune recommandation du site n'est en cours de déploiement ou de retour arrière. */
async function noPendingRollbackOrDeploy(siteId: string): Promise<boolean> {
  const deploying = await prisma.seoRecommendation.count({ where: { siteId, status: "DEPLOYING" } });
  if (deploying > 0) return false;
  const rollbacks = await prisma.autopilotRecState.count({ where: { rollbackState: { in: ["PR_OPEN", "MERGED"] }, recommendation: { siteId } } });
  return rollbacks === 0;
}

interface Counters {
  mergesToday: number;
  mergeInFlight: boolean;
  tokenPresent: boolean;
}

function buildInput(
  cand: Candidate,
  state: AutopilotRecommendationState | null,
  policy: EffectiveAutopilotPolicy,
  counters: Counters,
  live: PullRequestLive,
  extra: { protectedViolations: string[]; previousDeploymentHealthy: boolean },
): MergeCheckInput {
  return {
    rec: cand.rec,
    state,
    policy,
    live,
    mergesToday: counters.mergesToday,
    mergeInFlight: counters.mergeInFlight,
    previousDeploymentHealthy: extra.previousDeploymentHealthy,
    mergeTokenPresent: counters.tokenPresent,
    protectedViolations: extra.protectedViolations,
  };
}

/** Vue optimiste de la pull request (sans GitHub) : ne sert qu'à repérer un blocage qui ne dépend pas de ce que GitHub dirait. */
function optimisticLive(cand: Candidate, state: AutopilotRecommendationState | null): PullRequestLive {
  return {
    number: cand.rec.prNumber ?? 0,
    state: "OPEN",
    draft: false,
    headSha: state?.verifiedHeadSha ?? "",
    baseRef: "",
    headRef: "claude/optimiste",
    headRepoFullName: cand.info.repo,
    mergeable: true,
    checks: "SUCCESS",
    changesRequested: false,
    files: [],
    specialFiles: [],
  };
}

/** Chemins et anciens chemins (renommages) de la pull request, à plat : un fichier protégé renommé vers un chemin libre reste vu. */
function flattenPaths(files: PullRequestLive["files"]): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (typeof f === "string") out.push(f);
    else {
      out.push(f.path);
      if (f.previousPath) out.push(f.previousPath);
    }
  }
  return out;
}

/** Commit de tête de la pull request au moment du dernier refus de GitHub (lu dans le détail du journal), ou null s'il n'est pas connu. */
async function refusedHeadSha(recommendationId: string): Promise<string | null> {
  const row = await prisma.autopilotEvent.findFirst({ where: { recommendationId, type: "ATTENTION_RAISED" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
  if (!row?.detail) return null;
  try {
    const parsed: unknown = JSON.parse(row.detail);
    const sha = typeof parsed === "object" && parsed !== null ? (parsed as { headSha?: unknown }).headSha : null;
    return typeof sha === "string" && sha !== "" ? sha : null;
  } catch {
    return null;
  }
}

/** Ce qui rend la pull request inéligible quel que soit le verdict : liste de fichiers incomplète, mauvaise branche cible, fork, branche étrangère. */
async function provenanceProblem(run: Run, info: SiteRepoInfo, live: PullRequestLive): Promise<string | null> {
  if (live.filesTruncated) return "La liste des fichiers de la proposition de modification (PR) est incomplète : les chemins protégés ne peuvent pas être contrôlés, aucune fusion automatique.";
  // GitHub fait foi : la valeur stockée peut être périmée (branche par défaut renommée ou changée).
  const defaultBranch = await run.github.getDefaultBranch(info.repo);
  if (info.defaultBranch && info.defaultBranch !== defaultBranch) {
    run.outcome.notes.push(`La branche par défaut de ${info.repo} est « ${defaultBranch} » sur GitHub alors que le dashboard a enregistré « ${info.defaultBranch} ».`);
  }
  if (live.baseRef !== defaultBranch) return `La proposition de modification (PR) ne vise pas la branche par défaut (${defaultBranch}) mais « ${live.baseRef || "inconnue"} » : aucune fusion automatique.`;
  if (live.headRepoFullName.toLowerCase() !== info.repo.toLowerCase()) return "La branche de la proposition de modification (PR) vient d'un autre dépôt (fork) : aucune fusion automatique.";
  if (!live.headRef.startsWith("claude/")) return "La branche de la proposition de modification (PR) ne commence pas par « claude/ » : aucune fusion automatique.";
  return null;
}

/** Traite un candidat. Renvoie vrai si une fusion a eu lieu (ou a peut-être eu lieu) : le dépôt n'en accepte alors pas d'autre ce cycle. */
async function processCandidate(run: Run, cand: Candidate, policies: Map<string, EffectiveAutopilotPolicy>): Promise<boolean> {
  const { now } = run.ctx;
  const { rec, info } = cand;
  const prNumber = rec.prNumber as number;
  const token = mergeToken(run.env);

  let state = await getRecState(rec.id);
  // Fusion faite à la main, ou intention encore à réconcilier : on n'y touche pas.
  if (state?.mergedBy === "USER" || hasAutopilotMergeIntent(state)) return false;

  let policy = policies.get(info.siteId);
  if (!policy) {
    policy = await loadEffectivePolicy(info.siteId);
    policies.set(info.siteId, policy);
  }

  // Une attention posée par la fusion elle-même se lève quand sa cause a disparu (jeton revenu, contrôles verts, conflit résolu).
  let live: PullRequestLive | null = null;
  if (state?.attentionReason === "MERGE_TOKEN_MISSING" && token) {
    await clearAttention(rec.id);
    state = { ...state, attentionReason: null };
    await recordEvent({ type: "ATTENTION_CLEARED", siteId: info.siteId, recommendationId: rec.id, message: "Le jeton de fusion est de nouveau présent : l'attente est levée.", prUrl: rec.prUrl }, now);
  } else if (state && (state.attentionReason === "CI_FAILING" || state.attentionReason === "MERGE_CONFLICT" || state.attentionReason === "MERGE_REFUSED") && token) {
    live = await run.github.getPullRequest(info.repo, prNumber);
    const refusedSha = state.attentionReason === "MERGE_REFUSED" ? await refusedHeadSha(rec.id) : null;
    const solved =
      !!live &&
      ((state.attentionReason === "CI_FAILING" && live.checks === "SUCCESS") ||
        (state.attentionReason === "MERGE_CONFLICT" && live.mergeable === true) ||
        // Refus de GitHub : on ne retente que si la pull request a reçu un nouveau commit depuis (sinon le même refus reviendrait à chaque passage).
        (state.attentionReason === "MERGE_REFUSED" && refusedSha !== null && refusedSha !== live.headSha));
    if (solved) {
      await clearAttention(rec.id);
      state = { ...state, attentionReason: null };
      await recordEvent({ type: "ATTENTION_CLEARED", siteId: info.siteId, recommendationId: rec.id, message: "Le motif d'attente de la fusion a disparu.", prUrl: rec.prUrl }, now);
    }
  }

  const counters: Counters = {
    mergesToday: await countMergesToday(info.siteId, now),
    mergeInFlight: await hasMergeInFlight(info.siteId, now, rec.id),
    tokenPresent: token !== null,
  };
  const noPending = await noPendingRollbackOrDeploy(info.siteId);

  // Premier examen, sans GitHub : un blocage qui n'en dépend pas vaut pour ce passage.
  const pre = evaluateMergeEligibility(buildInput(cand, state, policy, counters, optimisticLive(cand, state), { protectedViolations: [], previousDeploymentHealthy: noPending }), run.env);
  if (!pre.merge) {
    await journalBlock(run, cand, pre, `${pre.message} (PR n°${prNumber})`);
    return false;
  }

  // Second examen, sur l'état lu maintenant sur GitHub.
  live = live ?? (await run.github.getPullRequest(info.repo, prNumber));
  if (!live) {
    run.outcome.errors.push(`Recommandation ${rec.id} : la PR n°${prNumber} est introuvable sur GitHub.`);
    return false;
  }
  if (live.state === "MERGED") {
    // Fusionnée à la main (aucune intention de l'autopilote, vérifié plus haut) : jamais bloquée en « prête à fusionner » ; elle est terminée.
    try {
      const moved = await advanceTo(rec.id, "MERGED", { prState: "MERGED" }, now);
      if (moved?.status === "MERGED" && (await settleManualMerge(rec.id, now))) {
        run.outcome.notes.push(`PR n°${prNumber} fusionnée à la main : recommandation ${rec.id} terminée.`);
      }
    } catch (err) {
      if (!(err instanceof TransitionRefusee)) throw err;
      run.outcome.errors.push(`Recommandation ${rec.id} : ${messageOf(err)}`);
    }
    return false;
  }
  const extentProblem = await capabilityExtentBlock(rec.siteId, live, now);
  if (extentProblem) {
    await journalBlock(run, cand, { merge: false, rule: "NOT_MERGEABLE", message: extentProblem, attention: null }, `${extentProblem} (PR n°${prNumber})`);
    return false;
  }
  // Les anciens dossiers approuvés par une personne, sans preuve structurée, restent compatibles.
  // Dès qu'un dossier existe, sa révocation ou sa péremption vaut aussi pour une approbation humaine.
  const requiresEvidence = state?.approvedBy === "AUTOPILOT" || Boolean(await prisma.seoEvidence.findFirst({ where: { recommendationId: rec.id }, select: { id: true } }));
  if (requiresEvidence) {
    const proof = await evidenceApprovalGate(rec.id, now);
    if (!proof.ok) {
      const message = `Fusion suspendue : les preuves source de l'action autonome sont absentes, périmées ou ne confirment plus le constat.`;
      await journalBlock(run, cand, { merge: false, rule: "VERIFIER_REQUIRED", message, attention: null }, `${message} (PR n°${prNumber})`);
      return false;
    }
  }
  const knowledgeProblem = await verificationKnowledgeProblem(rec.id, rec.siteId, now);
  if (knowledgeProblem) {
    await patchRecState(rec.id, { verifyState: null, verifyVerdict: null, verifiedHeadSha: null, verifiedAt: null });
    await journalBlock(run, cand, { merge: false, rule: "VERIFIER_REQUIRED", message: knowledgeProblem, attention: null }, `${knowledgeProblem} (PR n°${prNumber})`);
    return false;
  }
  const provenance = await provenanceProblem(run, info, live);
  if (provenance) {
    await journalBlock(run, cand, { merge: false, rule: "NOT_MERGEABLE", message: `${provenance} (PR n°${prNumber})`, attention: null }, `${provenance} (PR n°${prNumber})`);
    return false;
  }
  const editorialProblem = await editorialPullRequestProblem(rec, info.repo, live, now, { github: { token: mergeToken(run.env) } });
  if (editorialProblem) {
    await journalBlock(run, cand, { merge: false, rule: "VERIFIER_REQUIRED", message: editorialProblem, attention: null }, `${editorialProblem} (PR n°${prNumber})`);
    return false;
  }
  let protectedViolations: string[];
  try {
    protectedViolations = findProtectedPathViolations(flattenPaths(live.files), policy.protectedPaths);
  } catch (err) {
    // Violation indéterminée : on ne fusionne jamais dans le doute.
    run.outcome.errors.push(`Recommandation ${rec.id} : contrôle des chemins protégés impossible, aucune fusion (${messageOf(err)}).`);
    return false;
  }
  const health = await run.github.getDefaultBranchHealth(info.repo);
  const decision = evaluateMergeEligibility(buildInput(cand, state, policy, counters, live, { protectedViolations, previousDeploymentHealthy: noPending && health.healthy }), run.env);
  if (!decision.merge) {
    let message = `${decision.message} (PR n°${prNumber})`;
    if (decision.rule === "DEPLOY_UNHEALTHY" && !health.healthy) message += ` ${health.detail}`;
    await journalBlock(run, cand, decision, message);
    return false;
  }
  return mergeNow(run, cand, policy, decision.headSha);
}

/** Fusion en trois temps. Renvoie vrai si une fusion a eu lieu ou a peut-être eu lieu (résultat incertain). */
async function mergeNow(run: Run, cand: Candidate, policy: EffectiveAutopilotPolicy, headSha: string): Promise<boolean> {
  const { now } = run.ctx;
  const { rec, info } = cand;
  const prNumber = rec.prNumber as number;

  // (a) Instantané de référence du site en ligne (encore l'ancienne version).
  try {
    const baseline = await captureSiteSnapshot(siteOrigin(info.domain, run.deps.allowLocalSites === true), pathsToCheck(info.domain, policy.keyPages, rec.pageUrl), {
      fetch: run.deps.fetch,
      allowLocalSites: run.deps.allowLocalSites,
      now,
    });
    const home = baseline.pages.find((pg) => pathOf(pg.url) === "/");
    if (!home || home.status !== 200) {
      const message = `La page d'accueil du site ne répond pas 200 avant la fusion (${home?.status ?? "absente"}) : aucune fusion ce passage.`;
      run.outcome.errors.push(`Recommandation ${rec.id} : ${message}`);
      await journalBlock(run, cand, { merge: false, rule: "NOT_MERGEABLE", message: `${message} (PR n°${prNumber})`, attention: null }, `${message} (PR n°${prNumber})`);
      return false;
    }
    await patchRecState(rec.id, { baselineSnapshot: baseline });
  } catch (err) {
    run.outcome.errors.push(`Recommandation ${rec.id} : instantané du site impossible, aucune fusion ce passage (${messageOf(err)}).`);
    return false;
  }

  // (b) La recommandation est-elle toujours prête ? Puis l'intention, AVANT l'appel à GitHub.
  const fresh = await getRecommendation(rec.id);
  if (!fresh || fresh.status !== "READY_TO_MERGE" || fresh.prNumber !== prNumber) return false;
  await patchRecState(rec.id, mergeIntentPatch(now));

  // (c) La fusion, épinglée sur le commit vérifié.
  let result: Awaited<ReturnType<AutopilotGithub["mergePullRequest"]>>;
  try {
    result = await run.github.mergePullRequest(info.repo, prNumber, { sha: headSha, method: MERGE_METHOD });
  } catch (err) {
    // Résultat incertain : l'intention est conservée, le prochain passage relira l'état réel de la pull request.
    run.outcome.errors.push(`Recommandation ${rec.id} : résultat de la fusion incertain, vérification au prochain passage (${messageOf(err)}).`);
    return true;
  }

  if (result.merged) {
    const commitSha = result.commitSha ?? (await run.github.getMergeInfo(info.repo, prNumber).catch(() => null))?.commitSha ?? null;
    if (!commitSha) {
      run.outcome.errors.push(`Recommandation ${rec.id} : fusion réussie mais commit de fusion inconnu, confirmation au prochain passage.`);
      return true;
    }
    await finalizeMerge(run, rec, commitSha);
    await recordEvent(
      { type: "MERGED", siteId: info.siteId, recommendationId: rec.id, message: `La PR n°${prNumber} a été fusionnée automatiquement (« ${rec.title} »).`, prUrl: rec.prUrl },
      now,
    );
    run.outcome.processed += 1;
    run.outcome.notes.push(`PR n°${prNumber} fusionnée (${info.repo}).`);
    return true;
  }

  await patchRecState(rec.id, mergeCancelPatch());
  if (result.reason === "STALE_SHA") {
    await recordEvent(
      {
        type: "MERGE_BLOCKED",
        siteId: info.siteId,
        recommendationId: rec.id,
        rule: "VERIFIER_REQUIRED",
        message: `Le commit de la PR n°${prNumber} a changé depuis la vérification : nouvelle vérification nécessaire.`,
        prUrl: rec.prUrl,
      },
      now,
    );
    return false;
  }
  if (result.reason === "CONFLICT") {
    const message = `La PR n°${prNumber} est en conflit : elle est renvoyée en correction.`;
    await recordEvent({ type: "MERGE_BLOCKED", siteId: info.siteId, recommendationId: rec.id, rule: "NOT_MERGEABLE", severity: "WARNING", message, prUrl: rec.prUrl }, now);
    await raiseAttention(run, cand, "MERGE_CONFLICT", "NOT_MERGEABLE", message);
    try {
      await advanceTo(rec.id, "PR_OPEN", {}, now);
    } catch (err) {
      run.outcome.errors.push(`Recommandation ${rec.id} : ${messageOf(err)}`);
    }
    return false;
  }
  const message = `GitHub a refusé la fusion de la PR n°${prNumber} : ${result.message}`;
  await recordEvent({ type: "MERGE_BLOCKED", siteId: info.siteId, recommendationId: rec.id, rule: "NOT_MERGEABLE", severity: "WARNING", message, prUrl: rec.prUrl }, now);
  await raiseAttention(run, cand, "MERGE_REFUSED", "NOT_MERGEABLE", message, { attention: "MERGE_REFUSED", headSha });
  return false;
}

/**
 * Étape « fusion » du cycle : réconcilie d'abord les fusions restées sans confirmation, puis fusionne, au plus une pull request par dépôt et
 * par cycle (la plus ancienne d'abord). Ne lève jamais : les erreurs vont dans `errors`.
 */
export async function runAutoMerge(ctx: StepContext, deps: AutopilotStepDeps = {}): Promise<StepOutcome> {
  const outcome: StepOutcome = neutralOutcome();
  const env = deps.env ?? process.env;
  try {
    if (!isAutopilotCycleEnabled(env)) return { ...outcome, skipped: "KILL_SWITCH" };
    const run: Run = { ctx, deps, env, github: deps.github ?? createGithubPort({ token: mergeToken(env) }), outcome };

    if (mergeToken(env)) await reconcile(run);

    if (!isAutoMergeEnabledByEnv(env)) {
      outcome.notes.push("Les fusions automatiques sont désactivées (variable d'environnement).");
      outcome.skipped = "MERGE_DISABLED";
      return outcome;
    }
    if (!mergeToken(env)) {
      outcome.notes.push("Aucun jeton de fusion (GITHUB_MERGE_TOKEN) : aucune fusion automatique.");
      outcome.skipped = "MERGE_TOKEN_MISSING";
    }

    const policies = new Map<string, EffectiveAutopilotPolicy>();
    for (const candidates of (await listCandidates()).values()) {
      let merged = false;
      for (const cand of candidates) {
        if (merged) break; // une seule fusion par dépôt et par cycle : les suivantes attendent le cycle suivant
        try {
          merged = await processCandidate(run, cand, policies);
        } catch (err) {
          outcome.errors.push(`Recommandation ${cand.rec.id} : ${messageOf(err)}`);
        }
      }
    }
  } catch (err) {
    outcome.errors.push(messageOf(err));
  }
  return outcome;
}
