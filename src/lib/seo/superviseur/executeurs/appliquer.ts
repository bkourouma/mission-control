import { redactSecrets } from "@/lib/claude-run-events";
import { prisma } from "@/lib/db";
import { captureOutcomeBaseline } from "../../operations/effets";
import { appendActionLog, finishActionRun, listActionRuns, startActionRun, type ActionRun } from "../journal";
import { TransitionRefusee } from "../statuts";
import { getRecommendation, markFailed, moveRecommendation, RecommendationIntrouvable, StatutModifieEntreTemps } from "../store";
import { ERRORS_MAX_CHARS, KIND_LABELS, STATUS_LABELS, type Recommendation, type RecommendationKind } from "../types";
import { defaultExecutors } from "./registre";
import {
  APPLICABLE_STATUSES,
  ApplyError,
  DejaEnCours,
  PlafondAtteint,
  PrerequisManquant,
  type ApplyOptions,
  type ApplyResult,
  type ExecContext,
  type ExecOutcome,
  type ExecSite,
  type Executor,
} from "./types";

/**
 * Orchestration de « Appliquer » : une seule porte d'entrée pour tous les types de recommandation.
 * Ordre : lecture et contrôle du statut -> approbation -> contrôles de l'exécuteur (prérequis, plafonds) -> prise du verrou
 * (APPROVED -> IN_PROGRESS, contrôle optimiste du store : un double clic ne lance qu'une exécution) -> ouverture du journal ->
 * exécution -> clôture. Rien n'est publié en ligne, rien n'est poussé, rien n'est déployé : ces règles sont celles des exécuteurs.
 */

/** Message d'erreur sûr à stocker et à montrer : masqué (secrets) et borné. */
function safeMessage(err: unknown): string {
  const raw = err instanceof Error && err.message.trim() ? err.message : "Erreur inattendue.";
  return redactSecrets(raw).slice(0, ERRORS_MAX_CHARS);
}

async function loadSite(siteId: string): Promise<ExecSite | null> {
  return prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, domain: true, umamiWebsiteId: true, gscProperty: true, archivedAt: true },
  });
}

const introuvable = () => new ApplyError(404, "INTROUVABLE", "Recommandation introuvable.");

/** Les erreurs de concurrence et de transition du store deviennent des refus 409 propres. */
function conflictOf(err: unknown, alreadyRunning = false): ApplyError | null {
  if (err instanceof RecommendationIntrouvable) return introuvable();
  if (err instanceof StatutModifieEntreTemps) {
    return new ApplyError(409, "DEJA_EN_COURS", "Cette recommandation vient d'être modifiée ou est déjà en cours d'exécution : rechargez la page.");
  }
  if (err instanceof TransitionRefusee) {
    return alreadyRunning
      ? new ApplyError(409, "DEJA_EN_COURS", "Cette recommandation est déjà en cours d'exécution.")
      : new ApplyError(409, "STATUT_REFUSE", err.message);
  }
  return null;
}

/** Trace un refus sans exécution (plafond, prérequis) dans le journal des exécutions. */
async function journaliserRefus(rec: Recommendation, status: "FAILED" | "CANCELLED", message: string, now: Date): Promise<ActionRun> {
  const run = await startActionRun(rec.id, rec.kind, now);
  return finishActionRun(run.id, { status, log: message }, now);
}

/**
 * Relâche le verrou pris par cette exécution et non utilisé : IN_PROGRESS -> APPROVED par la transition officielle (decidedAt conservé).
 * Course (statut changé entre-temps, transition refusée, recommandation disparue) : on n'y touche plus. Erreur de base : UNE nouvelle
 * tentative, puis à défaut FAILED (jamais de recommandation laissée « en cours » sans exécution) ; si tout échoue, la reprise
 * (`closeStaleExecutions`) la rattrapera.
 */
async function releaseLock(id: string, now: Date): Promise<void> {
  const isRace = (err: unknown) => err instanceof StatutModifieEntreTemps || err instanceof TransitionRefusee || err instanceof RecommendationIntrouvable;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await moveRecommendation(id, "APPROVED", {}, now);
      return;
    } catch (err) {
      if (isRace(err)) return;
    }
  }
  try {
    await markFailed(id, "Le verrou d'exécution n'a pas pu être relâché : relancez l'application.", now);
  } catch (err) {
    if (isRace(err)) return;
    console.error("[superviseur] verrou non relâché, laissé à la reprise :", safeMessage(err));
  }
}

/** Passe en FAILED seulement si le statut est encore celui attendu (sinon une autre action l'a fait évoluer : on n'y touche pas). */
async function markFailedIfStatus(id: string, expected: Recommendation["status"], message: string, now: Date): Promise<void> {
  const current = await getRecommendation(id);
  if (!current || current.status !== expected) return;
  try {
    await markFailed(id, message, now);
  } catch (err) {
    if (!conflictOf(err)) throw err;
  }
}

/**
 * Traduit une erreur de `check` en refus propre (et le journalise) : plafond (CANCELLED, la recommandation reste APPROVED), déjà en
 * cours (409, rien d'écrit), prérequis manquant (FAILED), autre erreur (FAILED, relancée). `expected` = statut attendu pour FAILED.
 */
async function refusDeControle(err: unknown, rec: Recommendation, expected: Recommendation["status"], now: Date): Promise<unknown> {
  if (err instanceof DejaEnCours) return new ApplyError(409, "DEJA_EN_COURS", err.message);
  if (err instanceof PlafondAtteint) {
    const run = await journaliserRefus(rec, "CANCELLED", `Non lancée : ${err.message}`, now);
    return new ApplyError(422, "PLAFOND_ATTEINT", err.message, run.id);
  }
  const message = err instanceof PrerequisManquant ? err.message : `Vérification impossible : ${safeMessage(err)}`;
  const run = await journaliserRefus(rec, "FAILED", `Non lancée : ${message}`, now);
  await markFailedIfStatus(rec.id, expected, message, now);
  return err instanceof PrerequisManquant ? new ApplyError(422, "PREREQUIS_MANQUANT", message, run.id) : err;
}

/**
 * Applique une recommandation. Lève `ApplyError` (404 introuvable, 409 déjà en cours ou statut refusé, 422 prérequis manquant ou
 * plafond atteint). Pour un exécuteur `background`, rend la main une fois l'exécution ouverte (IN_PROGRESS) ; sinon attend la fin.
 */
export async function applyRecommendation(id: string, opts: ApplyOptions = {}): Promise<ApplyResult> {
  const now = opts.now ?? (() => new Date());
  let rec = await getRecommendation(id);
  if (!rec) throw introuvable();

  if (rec.status === "IN_PROGRESS") throw new ApplyError(409, "DEJA_EN_COURS", "Cette recommandation est déjà en cours d'exécution.");
  if (!APPLICABLE_STATUSES.includes(rec.status)) {
    throw new ApplyError(409, "STATUT_REFUSE", `Cette recommandation est « ${STATUS_LABELS[rec.status]} » : elle ne peut pas être appliquée.`);
  }
  const site = await loadSite(rec.siteId);
  if (!site) throw introuvable();
  if (site.archivedAt) {
    throw new ApplyError(422, "PREREQUIS_MANQUANT", "Ce site est archivé : aucune action ne peut plus être lancée. Désarchivez-le dans Paramètres › Zone sensible.");
  }
  const kind: RecommendationKind = rec.kind;
  const executor: Executor = opts.executors?.[kind] ?? defaultExecutors()[kind];

  // 1. Approbation (PROPOSED ou, pour une nouvelle tentative, FAILED -> APPROVED). Une exécution concurrente fait échouer l'une des deux.
  if (rec.status !== "APPROVED") {
    try {
      rec = await moveRecommendation(rec.id, "APPROVED", {}, now());
    } catch (err) {
      throw conflictOf(err, true) ?? err;
    }
  }

  // 2. Prérequis et plafonds, avant tout verrou : en cas de plafond la recommandation reste APPROVED, rien n'est perdu.
  try {
    await executor.check(rec, site);
  } catch (err) {
    throw await refusDeControle(err, rec, "APPROVED", now());
  }

  // 3. Verrou : APPROVED -> IN_PROGRESS. Le contrôle optimiste du store garantit qu'une seule exécution l'obtient.
  try {
    rec = await moveRecommendation(rec.id, "IN_PROGRESS", {}, now());
  } catch (err) {
    throw conflictOf(err, true) ?? err;
  }

  // 3 bis. Les plafonds sont rejoués juste après le verrou : deux recommandations lancées ensemble ont pu passer le premier contrôle.
  // Si l'un est dépassé, le verrou est relâché (retour APPROVED) et rien n'est exécuté.
  try {
    await executor.check(rec, site);
  } catch (err) {
    if (err instanceof PlafondAtteint || err instanceof DejaEnCours) await releaseLock(rec.id, now());
    throw await refusDeControle(err, rec, "IN_PROGRESS", now());
  }

  // 4. Journal de l'exécution.
  let actionRunId: string;
  try {
    actionRunId = (await startActionRun(rec.id, kind, now())).id;
  } catch (err) {
    await markFailedIfStatus(rec.id, "IN_PROGRESS", `Le journal de l'exécution n'a pas pu être ouvert : ${safeMessage(err)}`, now()).catch(() => undefined);
    throw err;
  }
  const log = (line: string) => appendActionLog(actionRunId, line, now());
  const origin = opts.origin ?? "HUMAN";
  await log(`Application demandée${origin === "AUTOPILOT" ? " par l'autopilote" : ""} : « ${rec.title} » (${KIND_LABELS[kind]}).`);

  const ctx: ExecContext = { rec, site, actionRunId, log, now, origin };
  try {
    await captureOutcomeBaseline(rec.id, now());
  } catch (error) {
    await finishActionRun(actionRunId, { status: "FAILED", log: `Référence de mesure indisponible : ${safeMessage(error)}` }, now());
    await releaseLock(rec.id, now());
    throw error;
  }
  const completion = execute(executor, ctx);

  if (executor.background) return { ok: true, recommendation: rec, status: rec.status, actionRunId, completion };
  await completion;
  const after = (await getRecommendation(rec.id)) ?? rec;
  return { ok: true, recommendation: after, status: after.status, actionRunId, completion };
}

/** Exécute et clôt. Ne rejette jamais : un échec passe la recommandation en FAILED avec le message. */
async function execute(executor: Executor, ctx: ExecContext): Promise<void> {
  const { rec, actionRunId } = ctx;
  try {
    const outcome = await executor.run(ctx);
    await marquerRunAutomatique(ctx);
    await conclure(ctx, outcome);
  } catch (err) {
    const message = safeMessage(err);
    try {
      await finishActionRun(actionRunId, { status: "FAILED", log: `Échec : ${message}` }, ctx.now());
      await markFailedIfStatus(rec.id, "IN_PROGRESS", message, ctx.now());
    } catch (inner) {
      // Recommandation rejetée ou modifiée pendant l'exécution : le journal est déjà clos, il n'y a rien de plus à écrire.
      console.error("[superviseur] clôture d'une exécution en échec impossible :", safeMessage(inner));
    }
  }
}

/**
 * Modification du site demandée par l'autopilote : son run Claude est marqué automatique (`ClaudeRun.auto`), ce que le contrôle du budget
 * et le relais lisent pour distinguer ces runs de ceux lancés à la main. Sans effet pour une demande humaine, un autre type, ou si l'exécuteur
 * n'a créé aucun run. Une erreur ici n'annule pas l'exécution : elle est notée dans le journal.
 */
async function marquerRunAutomatique(ctx: ExecContext): Promise<void> {
  if (ctx.origin !== "AUTOPILOT" || ctx.rec.kind !== "CODE") return;
  try {
    const current = await getRecommendation(ctx.rec.id);
    if (!current?.claudeRunId) return;
    await prisma.claudeRun.update({ where: { id: current.claudeRunId }, data: { auto: true } });
  } catch (err) {
    await ctx.log(`Le run Claude n'a pas pu être marqué comme automatique : ${safeMessage(err)}`).catch(() => undefined);
  }
}

async function conclure(ctx: ExecContext, outcome: ExecOutcome): Promise<void> {
  const { rec, actionRunId } = ctx;
  if (outcome.type === "done") {
    await finishActionRun(actionRunId, { status: "SUCCEEDED", log: outcome.summary, costUsd: outcome.costUsd ?? undefined }, ctx.now());
    await moveRecommendation(rec.id, "DONE", { lastError: null }, ctx.now());
    return;
  }
  if (outcome.keepActionRunOpen) {
    await ctx.log(outcome.summary);
    return;
  }
  await finishActionRun(actionRunId, { status: "SUCCEEDED", log: outcome.summary, costUsd: outcome.costUsd ?? undefined }, ctx.now());
}

/** Types dont l'utilisateur peut déclarer l'action faite à la main. */
const MARQUABLES: readonly RecommendationKind[] = ["EXTERNAL_MANUAL", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"];

/**
 * « Marquer comme fait » : l'utilisateur a réalisé l'action lui-même (EXTERNAL_MANUAL), constate qu'un relevé qui ne se relance pas à la demande a eu lieu (EXTERNAL_AUTO, positions), ou termine à la main un brouillon WordPress
 * resté en cours (document pré-rempli). APPROVED ou IN_PROGRESS -> DONE.
 */
export async function markRecommendationDone(id: string, now: () => Date = () => new Date()): Promise<{ recommendation: Recommendation; actionRunId: string }> {
  const rec = await getRecommendation(id);
  if (!rec) throw introuvable();
  if (!MARQUABLES.includes(rec.kind)) {
    throw new ApplyError(409, "TYPE_REFUSE", "Cette modification du site ne se marque pas comme faite à la main : elle suit son propre cycle (pull request, test, fusion par vos soins).");
  }
  if (rec.status !== "APPROVED" && rec.status !== "IN_PROGRESS") {
    throw new ApplyError(409, "STATUT_REFUSE", `Cette recommandation est « ${STATUS_LABELS[rec.status]} » : elle ne peut pas être marquée comme faite.`);
  }
  if ((await listActionRuns(rec.id)).some((r) => r.status === "RUNNING")) {
    throw new ApplyError(409, "DEJA_EN_COURS", "Une exécution est encore en cours pour cette recommandation : attendez sa fin avant de la marquer comme faite.");
  }
  let updated: Recommendation;
  try {
    updated = await moveRecommendation(rec.id, "DONE", { lastError: null }, now());
  } catch (err) {
    throw conflictOf(err) ?? err;
  }
  const run = await startActionRun(rec.id, rec.kind, now());
  await finishActionRun(run.id, { status: "SUCCEEDED", log: "Marquée comme faite par vous." }, now());
  return { recommendation: updated, actionRunId: run.id };
}

/** Exécutions d'une recommandation et leurs journaux, de la plus récente à la plus ancienne. */
export async function getRecommendationJournal(id: string): Promise<{ recommendation: Recommendation; runs: ActionRun[] }> {
  const recommendation = await getRecommendation(id);
  if (!recommendation) throw introuvable();
  return { recommendation, runs: await listActionRuns(id) };
}
