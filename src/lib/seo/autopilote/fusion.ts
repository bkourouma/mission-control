/**
 * Fusion automatique des pull requests vérifiées : décision pure d'éligibilité (`evaluateMergeEligibility`), puis étape du cycle
 * (`runAutoMerge`) qui réconcilie les fusions restées sans confirmation, évalue chaque candidat sur l'état LU SUR GITHUB et fusionne en
 * trois temps (instantané de référence, intention en base, appel GitHub épinglé sur le commit vérifié).
 *
 * Principe : dans le doute, on ne fusionne pas. Une fusion faite à la main (mergedBy différent de AUTOPILOT) n'est jamais touchée.
 */
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { annoterPrFusionnee, raisonSansEffet } from "../annotations/deploiement-pr";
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
import {
  evaluateRecommendationPublicationGate,
  formatPublicationBlockersMessage,
  TRIAL_DEFECT_MESSAGES,
} from "../publication/recommendation-gate";
import type { PublicationOverride } from "../publication/types";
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
  // « La page bloque la fusion » ne clôt pas l'examen : un conflit ou des contrôles en échec survenus depuis doivent rester visibles.
  if (state?.attentionReason && state.attentionReason !== "PUBLICATION_BLOCKED") {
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
  /** Présent seulement pour une fusion demandée par une personne (`mergeRecommendationNow`) : `runAutoMerge` ne le pose jamais. */
  human?: HumanRun;
}

/** État d'une fusion demandée par une personne : ce que `mergeNow` en a fait, lu par `mergeRecommendationNow`. */
interface HumanRun {
  /** Garde-fous qui auraient bloqué l'autopilote et que la personne a acceptés de passer (pour le journal). */
  ignoredGuardrails: string[];
  result: HumanMergeOutcome | null;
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
async function finalizeMerge(run: Run, rec: Recommendation, commitSha: string, mergedAt: Date | null = null): Promise<void> {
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
  await annoterFusion(run, rec, commitSha, mergedAt);
}

/**
 * Annotation « Mise en ligne » de la courbe à la fusion (date : `mergedAt` lue par la réconciliation, sinon l'instant du passage, la fusion
 * venant d'avoir lieu ; aucun appel GitHub de plus pour la date ; meilleur effort, idempotente : une réconciliation ne la double pas).
 * Ne fait JAMAIS échouer ni retarder la fusion : toute erreur est seulement ajoutée (masquée) aux erreurs du passage.
 */
async function annoterFusion(run: Run, rec: Recommendation, commitSha: string | null, mergedAt: Date | null, deja?: PullRequestLive | null): Promise<void> {
  try {
    if (rec.prNumber === null) return;
    const info = await findSiteRepo(rec.siteId);
    if (!info) return;
    const live = deja ?? (await run.github.getPullRequest(info.repo, rec.prNumber).catch(() => null));
    const fichiers = (live?.files ?? []).map((f) => (typeof f === "string" ? f : f.path));
    // Une PR qui ne change aucune page (rapport, documentation, dépendances) ne marque pas la courbe : même règle que la reconstitution.
    // Les anciens chemins des renommages comptent : une page déplacée vers docs/ reste un changement de page.
    const chemins = (live?.files ?? []).flatMap((f) => (typeof f === "string" ? [f] : [f.path, ...(f.previousPath ? [f.previousPath] : [])]));
    // Liste coupée ou plus courte que le total annoncé par GitHub : dans le doute, la PR est annotée.
    const coupee = live?.filesTruncated === true || (typeof live?.changedFiles === "number" && live.changedFiles > (live.files ?? []).length);
    if (raisonSansEffet({ brancheTete: live?.headRef ?? null, fichiers: chemins, fichiersTronques: coupee })) return;
    await annoterPrFusionnee({
      siteId: rec.siteId,
      depot: info.repo,
      numero: rec.prNumber,
      titre: rec.title,
      url: rec.prUrl ?? `https://github.com/${info.repo}/pull/${rec.prNumber}`,
      mergedAt: mergedAt ?? run.ctx.now,
      commitSha,
      fichiers,
      pageUrl: rec.pageUrl ?? null,
      origine: "FUSION",
    });
  } catch (err) {
    run.outcome.errors.push(`Recommandation ${rec.id} : annotation de la courbe non écrite (${maskSecrets(messageOf(err))}).`);
  }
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
        await finalizeMerge(run, rec, commitSha, merge.mergedAt);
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

/** Blocage continu par un problème de la page au-delà duquel une personne est appelée. */
export const PUBLICATION_BLOCK_ATTENTION_MS = 3 * 86_400_000;
/** Écart maximal entre deux lignes du journal (une par jour UTC) pour que le blocage soit considéré comme continu. */
const PUBLICATION_BLOCK_GAP_MS = 2 * 86_400_000;

/** Début du blocage continu en cours d'après le journal (`now` s'il commence). Une attente levée remet le compteur à zéro. */
async function publicationBlockedSince(recommendationId: string, now: Date): Promise<Date> {
  const rule: AutopilotRule = "PUBLICATION_BLOCKED";
  const cleared = await prisma.autopilotEvent.findFirst({ where: { recommendationId, rule, type: "ATTENTION_CLEARED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  const rows = await prisma.autopilotEvent.findMany({
    where: { recommendationId, rule, type: "MERGE_BLOCKED", createdAt: { lte: now, ...(cleared ? { gt: cleared.createdAt } : {}) } },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { createdAt: true },
  });
  let since = now;
  for (const { createdAt } of rows) {
    if (since.getTime() - createdAt.getTime() > PUBLICATION_BLOCK_GAP_MS) break;
    since = createdAt;
  }
  return since;
}

/**
 * Journalise un blocage par un problème de la page : une ligne par jour UTC et par RECOMMANDATION (celui d'une PR n'en cache pas un
 * autre). Après trois jours sans interruption, une personne est appelée, une seule fois.
 */
async function journalPublicationBlock(run: Run, cand: Candidate, message: string): Promise<void> {
  const { now } = run.ctx;
  const rule: AutopilotRule = "PUBLICATION_BLOCKED";
  const base = { siteId: cand.info.siteId, recommendationId: cand.rec.id, rule, prUrl: cand.rec.prUrl };
  const since = await publicationBlockedSince(cand.rec.id, now);
  if (!(await hasEventSince({ recommendationId: cand.rec.id, type: "MERGE_BLOCKED", rule, since: startOfUtcDay(now) }))) {
    await recordEvent({ ...base, type: "MERGE_BLOCKED", severity: "INFO", message }, now);
  }
  if (now.getTime() - since.getTime() < PUBLICATION_BLOCK_ATTENTION_MS) return;
  await raiseAttention(run, cand, rule, rule, `Bloquée depuis le ${since.toLocaleDateString("fr-FR", { timeZone: "UTC" })}. ${message}`);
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
  } else if (state?.attentionReason === "PUBLICATION_BLOCKED" && token) {
    live = await run.github.getPullRequest(info.repo, prNumber);
    if (live?.state === "OPEN" && !(await evaluateRecommendationPublicationGate(rec, { now, headSha: live.headSha }))?.blocked) {
      await clearAttention(rec.id);
      state = { ...state, attentionReason: null };
      await recordEvent(
        { type: "ATTENTION_CLEARED", siteId: info.siteId, recommendationId: rec.id, rule: "PUBLICATION_BLOCKED", message: "Plus aucun problème de la page ou du site d'essai ne bloque la fusion : l'attente est levée.", prUrl: rec.prUrl },
        now,
      );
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
        // Fusion à la main détectée : annotation « Mise en ligne » (idempotente, meilleur effort ; date réelle lue sur GitHub si possible).
        const merge = await run.github.getMergeInfo(info.repo, prNumber).catch(() => null);
        await annoterFusion(run, rec, merge?.commitSha ?? null, merge?.mergedAt ?? null, live);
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
  // En dernier : un conflit ou des contrôles en échec sont signalés pour ce qu'ils sont, jamais cachés par un problème de la page.
  const publicationGate = await evaluateRecommendationPublicationGate(rec, { now, headSha: decision.headSha });
  if (publicationGate?.blocked) {
    await journalPublicationBlock(run, cand, formatPublicationBlockersMessage(publicationGate, prNumber));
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
      if (run.human) run.human.result = { merged: false, code: "BLOQUE", message };
      await journalBlock(run, cand, { merge: false, rule: "NOT_MERGEABLE", message: `${message} (PR n°${prNumber})`, attention: null }, `${message} (PR n°${prNumber})`);
      return false;
    }
    await patchRecState(rec.id, { baselineSnapshot: baseline });
  } catch (err) {
    run.outcome.errors.push(`Recommandation ${rec.id} : instantané du site impossible, aucune fusion ce passage (${messageOf(err)}).`);
    if (run.human) run.human.result = { merged: false, code: "BLOQUE", message: "L'instantané du site avant la fusion est impossible (le site ne répond pas ?) : rien n'a été fusionné." };
    return false;
  }

  // (b) La recommandation est-elle toujours prête ? Puis l'intention, AVANT l'appel à GitHub.
  const fresh = await getRecommendation(rec.id);
  const statusOk = run.human ? HUMAN_MERGE_STATUSES.includes(fresh?.status as RecommendationStatus) : fresh?.status === "READY_TO_MERGE";
  if (!fresh || !statusOk || fresh.prNumber !== prNumber) {
    if (run.human) run.human.result = { merged: false, code: "CHANGE", message: "La recommandation a changé pendant l'opération : rien n'a été fusionné, relisez son état." };
    return false;
  }
  // Une autre fusion de la même recommandation a posé son intention entre-temps : jamais deux fois.
  if (run.human && hasAutopilotMergeIntent(await getRecState(rec.id))) {
    run.human.result = { merged: false, code: "DEJA_FUSIONNEE", message: "Cette PR est déjà en cours de fusion ou fusionnée." };
    return false;
  }
  await patchRecState(rec.id, mergeIntentPatch(now));

  // (c) La fusion, épinglée sur le commit vérifié.
  let result: Awaited<ReturnType<AutopilotGithub["mergePullRequest"]>>;
  try {
    result = await run.github.mergePullRequest(info.repo, prNumber, { sha: headSha, method: MERGE_METHOD });
  } catch (err) {
    // Résultat incertain : l'intention est conservée, le prochain passage relira l'état réel de la pull request.
    run.outcome.errors.push(`Recommandation ${rec.id} : résultat de la fusion incertain, vérification au prochain passage (${messageOf(err)}).`);
    if (run.human) run.human.result = { merged: false, code: "INCERTAIN", message: "Le résultat de la fusion est incertain (GitHub n'a pas répondu) : le suivi relira l'état réel de la PR, ne relancez pas la fusion." };
    return true;
  }

  if (result.merged) {
    const commitSha = result.commitSha ?? (await run.github.getMergeInfo(info.repo, prNumber).catch(() => null))?.commitSha ?? null;
    if (!commitSha) {
      run.outcome.errors.push(`Recommandation ${rec.id} : fusion réussie mais commit de fusion inconnu, confirmation au prochain passage.`);
      if (run.human) run.human.result = { merged: false, code: "INCERTAIN", message: "La PR a été fusionnée mais son commit de fusion est inconnu : le suivi le confirmera, ne relancez pas la fusion." };
      return true;
    }
    await finalizeMerge(run, rec, commitSha);
    if (run.human) {
      await recordEvent(
        {
          type: "MERGED",
          siteId: info.siteId,
          recommendationId: rec.id,
          actor: "USER",
          message: `La PR n°${prNumber} a été fusionnée à la demande de l'utilisateur, via le chat (« ${rec.title} »).`,
          detail: { via: "chat", commitSha, headSha, gardeFousIgnores: run.human.ignoredGuardrails },
          prUrl: rec.prUrl,
        },
        now,
      );
      run.human.result = { merged: true, commitSha, headSha, repo: info.repo, prNumber, title: rec.title, prUrl: rec.prUrl };
    } else {
      await recordEvent(
        { type: "MERGED", siteId: info.siteId, recommendationId: rec.id, message: `La PR n°${prNumber} a été fusionnée automatiquement (« ${rec.title} »).`, prUrl: rec.prUrl },
        now,
      );
    }
    run.outcome.processed += 1;
    run.outcome.notes.push(`PR n°${prNumber} fusionnée (${info.repo}).`);
    return true;
  }

  await patchRecState(rec.id, mergeCancelPatch());
  if (run.human) {
    run.human.result = {
      merged: false,
      code: result.reason === "STALE_SHA" ? "COMMIT_CHANGE" : result.reason === "CONFLICT" ? "CONFLIT" : "REFUSEE_PAR_GITHUB",
      message:
        result.reason === "STALE_SHA"
          ? "Le commit de la PR a changé pendant l'opération : rien n'a été fusionné, relancez la vérification de la PR."
          : result.reason === "CONFLICT"
            ? "La PR est en conflit avec sa branche cible : rien n'a été fusionné, elle est renvoyée en correction."
            : `GitHub a refusé la fusion : ${maskSecrets(result.message)}`,
    };
  }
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

// ── Fusion demandée par une personne (chat du superviseur) ───

/**
 * Statuts d'une recommandation CODE dont la PR peut être fusionnée à la demande d'une personne : le chemin normal (prête à fusionner) et les
 * statuts d'avant (la personne n'attend pas le verdict, c'est alors un garde-fou qu'elle accepte de passer). Une vérification en cours est exclue.
 */
export const HUMAN_MERGE_STATUSES: readonly RecommendationStatus[] = ["PR_OPEN", "INTEGRATED", "READY_TO_MERGE"];

/**
 * Motifs distincts : une confirmation donnée pour l'un ne vaut jamais pour un autre (« aucun verdict » ne couvre pas un REFUS rendu ensuite).
 * ABSENT : aucun verdict pour ce commit ; PERIME : verdict sur un autre commit ; REFUSE : le vérificateur a refusé ce commit.
 * PREVIEW_MANQUANTE : le dernier essai porte sur un autre commit ou signale un conflit dans le lot, ou la PR corrige un problème de la page sans essai connu pour ce commit.
 * PAGE_EN_ERREUR : la PR, née d'un audit ou d'une alerte, ne corrige aucune des erreurs ouvertes de la page (jamais avec PREVIEW_MANQUANTE).
 */
export const MERGE_GUARDRAIL_CODES = ["VERIFIER_ABSENT", "VERIFIER_PERIME", "VERIFIER_REFUSE", "VERIFIER_KNOWLEDGE", "SOURCE_EVIDENCE", "PREVIEW_MANQUANTE", "PAGE_EN_ERREUR"] as const;
export type MergeGuardrailCode = (typeof MERGE_GUARDRAIL_CODES)[number];

/** Longueur minimale d'un début de commit pour l'épinglage d'une fusion (12 caractères hexadécimaux ou le commit complet). */
export const PIN_COMMIT_MIN_CHARS = 12;

/**
 * Débuts des deux commits assez longs pour montrer où ils diffèrent (12 caractères au moins) : jamais deux préfixes identiques dans un message
 * qui dit qu'ils diffèrent.
 */
export function commitPrefixesThatDiffer(actual: string, expected: string): { actual: string; expected: string } {
  const a = actual.toLowerCase();
  const b = expected.toLowerCase();
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  const n = Math.max(PIN_COMMIT_MIN_CHARS, i + 1);
  return { actual: a.slice(0, n), expected: b.slice(0, n) };
}

/** Un garde-fou qui bloque l'autopilote mais qu'une personne peut décider de passer, après confirmation. */
export interface MergeGuardrail {
  code: MergeGuardrailCode;
  /** Ce qui est constaté, et pourquoi ce garde-fou existe. */
  message: string;
  /** Erreurs déjà en ligne sur la page que l'accord laisserait passer (déjà citées dans `message`). */
  liveErrors?: string[];
  /** Empreinte du motif et de TOUTES les erreurs en ligne : un accord ne vaut que pour elle. Présente sur les garde-fous de la page. */
  fingerprint?: string;
}

/** Erreurs citées au plus dans un garde-fou. */
const LIVE_ERRORS_SHOWN = 3;

/** Garde-fou franchissable d'une page encore en erreur : il nomme ce que la personne laisserait passer. */
function publicationGuardrail(override: PublicationOverride): MergeGuardrail {
  const { reason, previewChecked } = override;
  const errors = [...new Set(override.errors.map((b) => maskSecrets(b.message).replace(/\s+/g, " ").replace(/\.$/, "").trim()))];
  const fingerprint = createHash("sha256").update(JSON.stringify([reason, previewChecked, [...errors].sort()])).digest("hex").slice(0, 12);
  const labels = errors.map((m) => (m.length > 100 ? `${m.slice(0, 99)}…` : m));
  const more = labels.length - LIVE_ERRORS_SHOWN;
  const list = `${labels.slice(0, LIVE_ERRORS_SHOWN).join(" ; ")}${more > 0 ? ` et ${more} autre(s)` : ""}`;
  const pinned = { fingerprint, ...(labels.length ? { liveErrors: labels } : {}) };
  if (reason === "unrelated_errors") {
    const preview = previewChecked ? "" : " Aucun site d'essai n'a contrôlé cette version de la PR.";
    return { code: "PAGE_EN_ERREUR", message: `La page a des erreurs en ligne que cette PR ne corrige pas : ${list}.${preview}`, ...pinned };
  }
  const others = labels.length ? ` Erreurs en ligne qu'elle ne corrige pas : ${list}.` : "";
  if (reason === "preview_outdated" || reason === "integration_conflict") {
    return { code: "PREVIEW_MANQUANTE", message: `${TRIAL_DEFECT_MESSAGES[reason]}${others}`, ...pinned };
  }
  const why = reason === "preview_unproven" ? "rien ne prouve que son site d'essai porte sur son commit actuel" : "aucun site d'essai n'a contrôlé cette version";
  return { code: "PREVIEW_MANQUANTE", message: `La PR doit corriger un problème de la page, mais ${why}.${others}`, ...pinned };
}

export type HumanMergeRefusalCode = "INTROUVABLE" | "NON_FUSIONNABLE" | "DEJA_FUSIONNEE" | "BLOQUE";

export type HumanMergeAssessment =
  | { ok: false; code: HumanMergeRefusalCode; message: string }
  | {
      ok: true;
      siteId: string;
      repo: string;
      prNumber: number;
      prUrl: string | null;
      title: string;
      /** Commit de tête lu sur GitHub à l'instant : celui sur lequel la fusion serait épinglée. */
      headSha: string;
      /** Garde-fous à passer. Vide : verdict favorable et preuves en règle, la fusion peut partir sans autre accord que la demande. */
      guardrails: MergeGuardrail[];
    };

export type HumanMergeOutcome =
  | { merged: true; commitSha: string; headSha: string; repo: string; prNumber: number; title: string; prUrl: string | null }
  | { merged: false; code: "BLOQUE" | "CHANGE" | "DEJA_FUSIONNEE" | "INCERTAIN" | "COMMIT_CHANGE" | "CONFLIT" | "REFUSEE_PAR_GITHUB"; message: string };

export type HumanMergeResult =
  | HumanMergeOutcome
  | { merged: false; code: HumanMergeRefusalCode | "CONFIRMATION_REQUISE"; message: string };

export interface HumanMergeDeps extends AutopilotStepDeps {
  now?: Date;
  /** Seule origine admise : la fusion est demandée par une personne. */
  origine: "HUMAN";
}

function humanRun(deps: HumanMergeDeps): Run {
  const env = deps.env ?? process.env;
  return {
    ctx: { now: deps.now ?? new Date() },
    deps,
    env,
    github: deps.github ?? createGithubPort({ token: mergeToken(env) }),
    outcome: neutralOutcome(),
  };
}

const refuse = (code: HumanMergeRefusalCode, message: string): HumanMergeAssessment => ({ ok: false, code, message });

/**
 * Examine, SANS RIEN FUSIONNER, si la PR d'une recommandation peut être fusionnée à la demande d'une personne. Relit la PR sur GitHub.
 *
 * Bloque toujours (jamais contourné, même confirmé) : PR ouverte, hors brouillon, sans modification demandée, fusionnable, contrôles verts, branche cible
 * attendue, branche de dépôt et non d'un fork, chemins protégés (et liens symboliques), qualification et étendue du site, plan éditorial, fusion ou
 * déploiement précédent non terminé, jeton de fusion présent. Ignorés (ils ne gouvernent que la fusion SANS personne) : interrupteur des fusions
 * automatiques, suspension du site, autopilote coupé, plafond de fusions par jour. Verdict du vérificateur et preuves source : s'ils manquent, la
 * fusion reste possible mais la liste `guardrails` n'est pas vide (l'appelant doit alors obtenir l'accord explicite de la personne). De même
 * pour une PR qui a reçu un commit depuis son dernier essai, et pour une PR née d'un audit ou d'une alerte, s'il ne lui manque qu'un site d'essai à jour ou si la page a d'autres erreurs qu'elle ne corrige
 * pas. Un site d'essai en échec sur le commit actuel, un site entièrement fermé à Google ou une page en erreur pour une PR de contenu bloquent toujours.
 * Ne lève jamais : une lecture impossible (base, GitHub) est un refus.
 * Aucune écriture dans le journal, aucune attention posée (hors preuves, que le service des preuves met à jour à la lecture).
 */
export async function assessRecommendationMerge(recommendationId: string, deps: HumanMergeDeps): Promise<HumanMergeAssessment> {
  try {
    return await assessMerge(recommendationId, deps);
  } catch (err) {
    console.error(`Examen de la fusion impossible : ${messageOf(err).slice(0, 300)}`);
    return refuse("BLOQUE", CHECK_IMPOSSIBLE);
  }
}

const CHECK_IMPOSSIBLE = "Contrôle impossible pour l'instant : réessayez dans une minute. Rien n'a été fusionné.";

async function assessMerge(recommendationId: string, deps: HumanMergeDeps): Promise<HumanMergeAssessment> {
  const run = humanRun(deps);
  const { now } = run.ctx;
  const rec = await getRecommendation(recommendationId);
  if (!rec) return refuse("INTROUVABLE", "Recommandation introuvable.");
  if (rec.kind !== "CODE" || rec.prNumber === null) return refuse("NON_FUSIONNABLE", "Cette recommandation n'a pas de pull request (PR) à fusionner.");
  const prNumber = rec.prNumber;
  const state = await getRecState(rec.id);
  if (rec.status === "MERGED" || rec.status === "DEPLOYING" || rec.status === "DONE" || hasAutopilotMergeIntent(state) || state?.mergedBy === "USER") {
    return refuse("DEJA_FUSIONNEE", `La PR n°${prNumber} est déjà fusionnée (ou en cours de fusion) : rien à faire.`);
  }
  if (!HUMAN_MERGE_STATUSES.includes(rec.status)) {
    return refuse("NON_FUSIONNABLE", `La recommandation est « ${rec.status} » : sa PR ne peut pas être fusionnée dans cet état (statuts admis : ${HUMAN_MERGE_STATUSES.join(", ")}).`);
  }
  const info = await findSiteRepo(rec.siteId).catch(() => null);
  if (!info) return refuse("BLOQUE", "Aucun dépôt n'est relié à ce site : la PR ne peut pas être fusionnée d'ici.");
  if (!mergeToken(run.env)) return refuse("BLOQUE", "Aucun jeton de fusion n'est configuré côté serveur (GITHUB_MERGE_TOKEN) : la PR ne peut pas être fusionnée d'ici.");

  let live: PullRequestLive | null;
  try {
    live = await run.github.getPullRequest(info.repo, prNumber);
  } catch (err) {
    return refuse("BLOQUE", `GitHub n'a pas pu être interrogé (${messageOf(err)}) : rien n'a été fusionné.`);
  }
  if (!live) return refuse("BLOQUE", `La PR n°${prNumber} est introuvable sur GitHub.`);
  if (live.state === "MERGED") return refuse("DEJA_FUSIONNEE", `La PR n°${prNumber} est déjà fusionnée sur GitHub : rien à faire (le suivi mettra la recommandation à jour).`);
  if (live.state !== "OPEN") return refuse("BLOQUE", `La PR n°${prNumber} n'est plus ouverte : elle ne peut pas être fusionnée.`);
  if (live.draft) return refuse("BLOQUE", `La PR n°${prNumber} est encore un brouillon : sortez-la de l'état de brouillon sur GitHub, puis redemandez.`);
  if (live.changesRequested) return refuse("BLOQUE", `Des modifications ont été demandées sur la PR n°${prNumber} : elles doivent être traitées avant la fusion.`);
  if (live.mergeable === false) return refuse("BLOQUE", `La PR n°${prNumber} est en conflit avec sa branche cible : il faut d'abord la faire corriger.`);
  if (live.mergeable === null) return refuse("BLOQUE", `GitHub calcule encore si la PR n°${prNumber} est fusionnable : réessayez dans une minute.`);
  if (live.checks !== "SUCCESS") {
    const etat = live.checks === "FAILURE" ? "sont en échec" : live.checks === "NONE" ? "n'existent pas sur ce dépôt" : "ne sont pas terminés";
    return refuse("BLOQUE", `Les contrôles (CI) de la PR n°${prNumber} ${etat} : la fusion n'est possible que contrôles verts.`);
  }
  if (live.specialFiles.length > 0) {
    return refuse("BLOQUE", `La PR n°${prNumber} ajoute ou modifie un lien symbolique ou un sous-module (${live.specialFiles.slice(0, 3).join(", ")}) : leur contenu échappe au contrôle des chemins, fusion refusée.`);
  }
  const provenance = await provenanceProblem(run, info, live);
  if (provenance) return refuse("BLOQUE", provenance.replace("aucune fusion automatique.", "fusion refusée."));
  const policy = await loadEffectivePolicy(info.siteId);
  let violations: string[];
  try {
    violations = findProtectedPathViolations(flattenPaths(live.files), policy.protectedPaths);
  } catch (err) {
    return refuse("BLOQUE", `Le contrôle des chemins protégés est impossible (${messageOf(err)}) : rien n'a été fusionné.`);
  }
  if (violations.length > 0) {
    const more = violations.length > 3 ? ` et ${violations.length - 3} autre(s)` : "";
    return refuse("BLOQUE", `La PR n°${prNumber} touche un chemin protégé (${violations.slice(0, 3).join(", ")}${more}) : fusion refusée. Les chemins protégés se règlent dans les réglages de l'autopilote.`);
  }
  const extent = await capabilityExtentBlock(rec.siteId, live, now);
  if (extent) return refuse("BLOQUE", `${extent} : fusion refusée.`);
  const editorial = await editorialPullRequestProblem(rec, info.repo, live, now, { github: { token: mergeToken(run.env) } });
  if (editorial) return refuse("BLOQUE", `${editorial} Fusion refusée.`);
  const publicationGate = await evaluateRecommendationPublicationGate(rec, { now, headSha: live.headSha });
  if (publicationGate?.blocked && !publicationGate.override) {
    return refuse("BLOQUE", formatPublicationBlockersMessage(publicationGate, prNumber));
  }
  if (await hasMergeInFlight(info.siteId, now, rec.id)) return refuse("BLOQUE", "Une autre fusion de ce site n'est pas encore en ligne et contrôlée : attendez qu'elle le soit.");
  const health = await run.github.getDefaultBranchHealth(info.repo);
  if (!(await noPendingRollbackOrDeploy(info.siteId)) || !health.healthy) {
    return refuse("BLOQUE", `Le déploiement précédent du dépôt n'est pas sain ou n'est pas terminé : aucune fusion tant qu'il n'est pas rétabli.${health.healthy ? "" : ` ${health.detail}`}`);
  }

  // Garde-fous franchissables, avec l'accord explicite de la personne.
  const guardrails: MergeGuardrail[] = [];
  if (publicationGate?.blocked && publicationGate.override) guardrails.push(publicationGuardrail(publicationGate.override));
  if (!isVerdictUsable(state, live.headSha)) {
    const refused = !!state && state.verifyState === "DONE" && state.verifyVerdict === "REFUS" && state.verifiedHeadSha === live.headSha;
    const stale = !!state && state.verifyState === "DONE" && !!state.verifiedHeadSha && state.verifiedHeadSha !== live.headSha;
    if (refused) guardrails.push({ code: "VERIFIER_REFUSE", message: "Le vérificateur indépendant a REFUSÉ cette modification (le verdict existe pour exactement ce commit)." });
    else if (stale) guardrails.push({ code: "VERIFIER_PERIME", message: "Le verdict du vérificateur porte sur un commit plus ancien : la PR a changé depuis sa relecture." });
    else guardrails.push({ code: "VERIFIER_ABSENT", message: "Aucun verdict favorable du vérificateur pour cette PR (pas relue, ou relecture en attente)." });
  } else {
    const knowledge = await verificationKnowledgeProblem(rec.id, rec.siteId, now);
    if (knowledge) guardrails.push({ code: "VERIFIER_KNOWLEDGE", message: `Le verdict du vérificateur n'est plus valable : ${knowledge}` });
  }
  const requiresEvidence = state?.approvedBy === "AUTOPILOT" || Boolean(await prisma.seoEvidence.findFirst({ where: { recommendationId: rec.id }, select: { id: true } }));
  if (requiresEvidence) {
    const proof = await evidenceApprovalGate(rec.id, now);
    if (!proof.ok) guardrails.push({ code: "SOURCE_EVIDENCE", message: "Les preuves source du constat sont absentes, périmées ou ne le confirment plus." });
  }
  return { ok: true, siteId: info.siteId, repo: info.repo, prNumber, prUrl: rec.prUrl, title: rec.title, headSha: live.headSha, guardrails };
}

/**
 * Fusionne tout de suite la PR d'une recommandation, à la demande d'une personne (chat). Réutilise la fusion de l'autopilote (instantané du site,
 * intention en base, appel GitHub épinglé sur le commit lu à l'instant, statut MERGED puis DEPLOYING, suivi du déploiement), mais l'événement
 * `MERGED` a pour acteur `USER`.
 *
 * Revérifie tout (`assessRecommendationMerge`). Ce que la personne a VU et accepté est épinglé :
 * - `expectedHeadSha` (début du commit, 7 caractères au moins) : si le commit de tête lu maintenant sur GitHub ne commence pas par lui, rien n'est fusionné ;
 * - `acceptedGuardrails` (codes des garde-fous montrés) : tout garde-fou actuel (verdict, preuves) doit en faire partie, sinon `CONFIRMATION_REQUISE` ;
 * - `acceptedFingerprint` (empreinte des erreurs montrées) : une autre liste d'erreurs en ligne demande une nouvelle confirmation.
 * Ne fusionne jamais deux fois : une PR dont l'intention est posée ou qui est fusionnée répond `DEJA_FUSIONNEE`. Ne lève pas pour un refus.
 */
export async function mergeRecommendationNow(
  recommendationId: string,
  deps: HumanMergeDeps & { expectedHeadSha?: string | null; acceptedGuardrails?: readonly MergeGuardrail["code"][] | null; acceptedFingerprint?: string | null },
): Promise<HumanMergeResult> {
  if (deps.origine !== "HUMAN") return { merged: false, code: "NON_FUSIONNABLE", message: "Seule une demande d'une personne peut fusionner par ce chemin." };
  const assessment = await assessRecommendationMerge(recommendationId, deps);
  if (!assessment.ok) return { merged: false, code: assessment.code, message: assessment.message };
  const expected = deps.expectedHeadSha?.trim().toLowerCase();
  if (expected !== undefined && expected !== "" && !/^[0-9a-f]+$/.test(expected)) {
    return { merged: false, code: "COMMIT_CHANGE", message: "Le commit attendu n'est pas un commit valide : rien n'a été fusionné." };
  }
  if (expected && expected.length < PIN_COMMIT_MIN_CHARS && assessment.headSha.length > expected.length) {
    return { merged: false, code: "COMMIT_CHANGE", message: `Le commit attendu est trop court (${PIN_COMMIT_MIN_CHARS} caractères au moins) : rien n'a été fusionné.` };
  }
  if (expected && !assessment.headSha.toLowerCase().startsWith(expected)) {
    const diff = commitPrefixesThatDiffer(assessment.headSha, expected);
    return { merged: false, code: "COMMIT_CHANGE", message: `Le commit de tête de la PR est maintenant ${diff.actual} et non ${diff.expected} : rien n'a été fusionné, redemandez la fusion.` };
  }
  const accepted = new Set(deps.acceptedGuardrails ?? []);
  const notAccepted = assessment.guardrails.filter((g) => !accepted.has(g.code));
  if (notAccepted.length > 0) {
    return {
      merged: false,
      code: "CONFIRMATION_REQUISE",
      message: `Garde-fous à passer, accord explicite requis : ${notAccepted.map((g) => g.message).join(" ")}`,
    };
  }
  const changed = assessment.guardrails.find((g) => g.fingerprint !== undefined && g.fingerprint !== deps.acceptedFingerprint);
  if (changed) {
    return { merged: false, code: "CONFIRMATION_REQUISE", message: `L'état de la page n'est plus celui qui a été accepté : ${changed.message}` };
  }
  const run = humanRun(deps);
  run.human = { ignoredGuardrails: assessment.guardrails.map((g) => g.message), result: null };
  let rec: Recommendation | null;
  let info: SiteRepoInfo | null;
  let policy: EffectiveAutopilotPolicy;
  try {
    rec = await getRecommendation(recommendationId);
    info = await findSiteRepo(assessment.siteId);
    policy = await loadEffectivePolicy(assessment.siteId);
  } catch (err) {
    console.error(`Fusion demandée impossible : ${messageOf(err).slice(0, 300)}`);
    return { merged: false, code: "BLOQUE", message: CHECK_IMPOSSIBLE };
  }
  if (!rec || !info) return { merged: false, code: "BLOQUE", message: "La recommandation ou son dépôt a changé : rien n'a été fusionné." };
  try {
    await mergeNow(run, { rec, info }, policy, assessment.headSha);
  } catch (err) {
    return { merged: false, code: "INCERTAIN", message: `La fusion a été interrompue (${messageOf(err)}) : l'état réel de la PR sera relu par le suivi, ne relancez pas la fusion.` };
  }
  return run.human.result ?? { merged: false, code: "BLOQUE", message: "La fusion n'a pas eu lieu." };
}
