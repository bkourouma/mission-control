/**
 * Fusion de la proposition de modification (PR) d'un état des lieux hebdomadaire.
 *
 * `runWeeklyStatusReports` (etat-des-lieux.ts) ouvre une PR `claude/etat-des-lieux-AAAA-MM-JJ` qui ajoute UN seul fichier Markdown dans
 * `docs/seo/rapports/`. Ce module la fusionne quand tout est sain, ou constate qu'elle l'a été / fermée :
 *
 *  - fusionnée par GitHub (par nous, ou à la main) : le rapport passe à « fusionné » ;
 *  - fermée sans fusion : le rapport passe à « échec » (marqueur existant, repris par la logique de nouvelle tentative) ;
 *  - ouverte : fusion squash épinglée sur le commit de tête, SEULEMENT si les fusions automatiques sont actives pour le site (mêmes interrupteur,
 *    jeton et suspension que `fusion.ts`) ET que la PR ne contient que le fichier attendu, sur la bonne branche, sans fork, vers la branche par
 *    défaut lue sur GitHub, avec des contrôles verts (ou aucun contrôle) et sans autre fusion en cours sur le site.
 *
 * Plafond quotidien : une fusion de rapport ne compte PAS dans « fusions automatiques par jour » des recommandations. Ce plafond compte les
 * lignes `AutopilotRecState.mergedBy = AUTOPILOT` ; un rapport n'en écrit aucune. Un rapport ne consomme donc jamais la place d'une recommandation.
 *
 * Idempotent et sans état propre : chaque passage relit la PR sur GitHub. Un résultat de fusion incertain (réponse perdue) se règle au passage
 * suivant, quand GitHub répond « fusionnée ». Les blocages qui appellent une personne sont journalisés UNE seule fois par PR et par cause.
 */
import { prisma } from "@/lib/db";
import { maskAndClip, maskSecrets } from "../superviseur/masque";
import { isAutoMergeEnabledByEnv, isAutopilotCycleEnabled, mergeToken } from "./config";
import { findSiteRepo } from "./depot-site";
import { hasMergeInFlight } from "./etat-reco";
import {
  loadPublishFailureLog,
  logPublishAbandoned,
  markStatusReportMerged,
  MAX_PUBLISH_ATTEMPTS,
  PUBLISH_FAILED_MESSAGE_PREFIX,
  runWeeklyStatusReports,
  type WeeklyStatusReportDeps,
} from "./etat-des-lieux";
import { recordEvent } from "./journal";
import { neutralOutcome } from "./neutre";
import { loadEffectivePolicy } from "./politique";
import { createGithubPort, type AutopilotGithub, type AutopilotStepDeps } from "./ports";
import { MERGE_METHOD, SITE_REPORTS_DIR, type PullRequestLive, type StepContext, type StepOutcome } from "./types";

/** Préfixe de la branche de tête d'une PR d'état des lieux. */
export const STATUS_REPORT_BRANCH_PREFIX = "claude/etat-des-lieux-";
/** Chemin d'un état des lieux : `docs/seo/rapports/AAAA-MM-JJ-etat-des-lieux.md` (défense en profondeur en plus du nom attendu pour ce rapport). */
const STATUS_REPORT_PATH_RE = /^docs\/seo\/rapports\/\d{4}-\d{2}-\d{2}-etat-des-lieux\.md$/;
/** Début du message d'un blocage de fusion de rapport (sert à ne l'écrire qu'une fois). */
export const REPORT_MERGE_BLOCKED_PREFIX = "Fusion de l'état des lieux en attente";

const messageOf = (err: unknown): string => maskSecrets(err instanceof Error ? err.message : String(err));

/** Numéro d'une PR GitHub d'après son adresse (`https://github.com/proprietaire/depot/pull/12`, fragment éventuel ignoré). */
export function prNumberFromUrl(url: string | null): number | null {
  const m = /\/pull\/(\d+)(?:[/?#]|$)/.exec(url ?? "");
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Cause d'un blocage qui appelle une personne : code stable (pour ne pas répéter) et phrase pour le journal. */
interface Problem {
  code: string;
  message: string;
}

/**
 * Ce qui rend la PR d'un état des lieux non fusionnable automatiquement, d'après l'état LU sur GitHub. Vide = rien à redire. Pur : la branche par
 * défaut est donnée. Ne couvre pas les attentes passagères (contrôles en cours, calcul de GitHub, brouillon), traitées à part.
 */
export function reportMergeProblems(live: PullRequestLive, expected: { repo: string; path: string; defaultBranch: string }): Problem[] {
  const out: Problem[] = [];
  if (live.filesTruncated === true || (typeof live.changedFiles === "number" && live.changedFiles !== live.files.length)) {
    out.push({ code: "FILES_INCOMPLETE", message: "la liste des fichiers de la proposition de modification est incomplète" });
  } else {
    const paths = live.files.map((f) => (typeof f === "string" ? { path: f, previousPath: null } : { path: f.path, previousPath: f.previousPath ?? null }));
    if (paths.length !== 1 || paths[0].path !== expected.path || paths[0].previousPath !== null || !STATUS_REPORT_PATH_RE.test(paths[0].path)) {
      out.push({ code: "FILES_UNEXPECTED", message: `elle ne contient pas uniquement le fichier attendu (${expected.path})` });
    }
  }
  if ((live.removedFiles?.length ?? 0) > 0) {
    out.push({ code: "FILE_REMOVED", message: "elle supprime un fichier au lieu d'en ajouter un" });
  }
  if (live.specialFiles.length > 0) {
    out.push({ code: "SPECIAL_FILES", message: "elle touche des fichiers à traitement particulier (liens, sous-modules ou assimilés)" });
  }
  if (!live.headRef.startsWith(STATUS_REPORT_BRANCH_PREFIX)) {
    out.push({ code: "HEAD_BRANCH", message: `sa branche n'est pas une branche « ${STATUS_REPORT_BRANCH_PREFIX}… »` });
  }
  if (live.headRepoFullName.toLowerCase() !== expected.repo.toLowerCase()) {
    out.push({ code: "FORK", message: "sa branche vient d'un autre dépôt (fork)" });
  }
  if (live.baseRef !== expected.defaultBranch) {
    out.push({ code: "BASE_BRANCH", message: `elle ne vise pas la branche par défaut (${expected.defaultBranch})` });
  }
  if (live.changesRequested) out.push({ code: "CHANGES_REQUESTED", message: "des modifications ont été demandées" });
  if (live.mergeable === false) out.push({ code: "CONFLICT", message: "elle est en conflit avec sa branche cible" });
  if (live.checks === "FAILURE") out.push({ code: "CI_FAILING", message: "des contrôles sont en échec" });
  return out;
}

interface ReportRow {
  id: string;
  siteId: string;
  weekKey: string;
  fileName: string;
  publishPrUrl: string | null;
}

interface Run {
  ctx: StepContext;
  env: NodeJS.ProcessEnv;
  outcome: StepOutcome;
  github: () => AutopilotGithub;
}

/** Vrai si ce blocage (même PR, même commit de tête, mêmes causes) est déjà dans le journal. */
async function alreadyWarned(prUrl: string, headSha: string, codes: string): Promise<boolean> {
  const rows = await prisma.autopilotEvent.findMany({
    where: { type: "REPORT_PUBLISHED", severity: "WARNING", prUrl, message: { startsWith: REPORT_MERGE_BLOCKED_PREFIX } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
    select: { detail: true },
  });
  return rows.some((r) => {
    try {
      const d = JSON.parse(r.detail ?? "null") as { headSha?: unknown; codes?: unknown } | null;
      return d?.headSha === headSha && d?.codes === codes;
    } catch {
      return false;
    }
  });
}

async function warnOnce(run: Run, row: ReportRow, label: string, live: PullRequestLive, problems: Problem[]): Promise<void> {
  const prUrl = row.publishPrUrl as string;
  const codes = problems.map((p) => p.code).sort().join(",");
  if (await alreadyWarned(prUrl, live.headSha, codes)) return;
  await recordEvent(
    {
      type: "REPORT_PUBLISHED",
      siteId: row.siteId,
      severity: "WARNING",
      message: `${REPORT_MERGE_BLOCKED_PREFIX} (${label}, ${row.weekKey}) : ${problems.map((p) => p.message).join(" ; ")}. Elle reste ouverte, vérifiez-la sur GitHub.`,
      detail: { weekKey: row.weekKey, kind: "MERGE_BLOCKED", headSha: live.headSha, codes },
      prUrl,
    },
    run.ctx.now,
  );
}

/** PR fermée sans fusion : le rapport passe à « échec » (marqueur existant), avec le décompte des tentatives repris par la nouvelle tentative. */
async function markClosed(run: Run, row: ReportRow, label: string): Promise<void> {
  const failures = await loadPublishFailureLog(row.siteId);
  const attempt = Math.max(1, (failures.get(row.weekKey)?.attempts ?? 0) + 1);
  const reason = "La proposition de modification a été fermée sans être fusionnée.";
  const res = await prisma.autopilotStatusReport.updateMany({
    where: { id: row.id, publishState: "PR_OPEN" },
    data: { publishState: "FAILED", publishError: maskAndClip(`Tentative ${attempt}/${MAX_PUBLISH_ATTEMPTS} : ${reason}`, 300) },
  });
  if (res.count === 0) return;
  await recordEvent(
    {
      type: "REPORT_PUBLISHED",
      siteId: row.siteId,
      severity: "WARNING",
      message: `${PUBLISH_FAILED_MESSAGE_PREFIX} (tentative ${attempt}/${MAX_PUBLISH_ATTEMPTS}) : ${reason}`,
      detail: { weekKey: row.weekKey, attempt },
      prUrl: row.publishPrUrl,
    },
    run.ctx.now,
  );
  if (attempt >= MAX_PUBLISH_ATTEMPTS) await logPublishAbandoned(row.siteId, label, row.weekKey, attempt, run.ctx.now);
  run.outcome.notes.push(`État des lieux ${row.weekKey} de ${label} : proposition de modification fermée sans fusion.`);
}

async function markMerged(run: Run, row: ReportRow, label: string, how: "AUTO" | "MANUAL"): Promise<void> {
  const changed = await markStatusReportMerged(row.siteId, row.weekKey, run.ctx.now);
  if (!changed) return;
  await recordEvent(
    {
      type: "REPORT_PUBLISHED",
      siteId: row.siteId,
      message:
        how === "AUTO"
          ? `L'état des lieux ${row.weekKey} a été fusionné automatiquement dans le dépôt de ${label}.`
          : `L'état des lieux ${row.weekKey} a été fusionné dans le dépôt de ${label}.`,
      detail: { weekKey: row.weekKey, kind: "MERGED", how },
      prUrl: row.publishPrUrl,
    },
    run.ctx.now,
  );
  run.outcome.processed += 1;
  run.outcome.notes.push(`État des lieux ${row.weekKey} de ${label} : fusionné.`);
}

/** Traite un rapport. Renvoie vrai si une fusion a eu lieu (ou a peut-être eu lieu) : le site n'en accepte pas d'autre ce passage. */
async function processReport(run: Run, row: ReportRow, mergedSites: Set<string>): Promise<boolean> {
  const prNumber = prNumberFromUrl(row.publishPrUrl);
  if (prNumber === null) return false;
  const info = await findSiteRepo(row.siteId);
  if (!info) return false;
  const label = maskAndClip(info.domain, 80);
  const github = run.github();

  const live = await github.getPullRequest(info.repo, prNumber);
  if (!live) {
    run.outcome.errors.push(`État des lieux ${row.weekKey} de ${label} : la proposition de modification n°${prNumber} est introuvable sur GitHub.`);
    return false;
  }
  if (live.state === "MERGED") {
    await markMerged(run, row, label, "MANUAL");
    return false;
  }
  if (live.state === "CLOSED") {
    await markClosed(run, row, label);
    return false;
  }

  // Ouverte. Les fusions automatiques doivent être actives pour ce site (mêmes règles que les recommandations).
  const policy = await loadEffectivePolicy(row.siteId);
  if (!isAutopilotCycleEnabled(run.env) || !policy.active || !isAutoMergeEnabledByEnv(run.env) || !policy.mergeActive || !mergeToken(run.env)) return false;
  if (mergedSites.has(row.siteId)) return false;

  // Attentes passagères : on réessaiera au prochain passage, sans bruit.
  if (live.draft || live.mergeable === null || live.checks === "PENDING") return false;

  const defaultBranch = await github.getDefaultBranch(info.repo); // GitHub fait foi, pas la valeur enregistrée
  const problems = reportMergeProblems(live, { repo: info.repo, path: `${SITE_REPORTS_DIR}/${row.fileName}`, defaultBranch });
  if (problems.length > 0) {
    await warnOnce(run, row, label, live, problems);
    return false;
  }
  if (live.headSha === "") return false;
  if (await hasMergeInFlight(row.siteId, run.ctx.now)) return false; // une recommandation fusionnée n'est pas encore en ligne et contrôlée

  let result: Awaited<ReturnType<AutopilotGithub["mergePullRequest"]>>;
  try {
    result = await github.mergePullRequest(info.repo, prNumber, { sha: live.headSha, method: MERGE_METHOD });
  } catch (err) {
    // Résultat incertain : le passage suivant relira la PR (fusionnée ou non).
    run.outcome.errors.push(`État des lieux ${row.weekKey} de ${label} : résultat de la fusion incertain, vérification au prochain passage (${messageOf(err)}).`);
    return true;
  }
  if (!result.merged) {
    await warnOnce(run, row, label, live, [{ code: `REFUSED_${result.reason ?? "OTHER"}`, message: `GitHub a refusé la fusion (${maskAndClip(result.message, 200)})` }]);
    return false;
  }
  await markMerged(run, row, label, "AUTO");
  return true;
}

/**
 * Sous-étape de « reports » : relit les propositions de modification d'états des lieux ouvertes et les règle. Ne lève jamais : les erreurs vont
 * dans `errors`, une erreur sur un rapport n'arrête pas les autres.
 */
export async function runStatusReportMerges(ctx: StepContext, deps: AutopilotStepDeps = {}): Promise<StepOutcome> {
  const outcome = neutralOutcome();
  const env = deps.env ?? process.env;
  try {
    if (!isAutopilotCycleEnabled(env)) return { ...outcome, skipped: "KILL_SWITCH" };
    const rows = await prisma.autopilotStatusReport.findMany({
      where: { publishState: "PR_OPEN", publishPrUrl: { not: null } },
      orderBy: [{ generatedAt: "asc" }, { id: "asc" }],
      select: { id: true, siteId: true, weekKey: true, fileName: true, publishPrUrl: true },
    });
    if (rows.length === 0) return outcome;
    if (!deps.github && !mergeToken(env)) {
      // Sans jeton, GitHub ne peut pas être lu : rien à constater.
      outcome.notes.push("Aucun jeton de fusion (GITHUB_MERGE_TOKEN) : les propositions de modification des états des lieux ne sont pas relues.");
      return outcome;
    }
    let github: AutopilotGithub | undefined;
    const run: Run = { ctx, env, outcome, github: () => (github ??= deps.github ?? createGithubPort({ token: mergeToken(env) })) };
    const mergedSites = new Set<string>();
    for (const row of rows) {
      try {
        if (await processReport(run, row, mergedSites)) mergedSites.add(row.siteId);
      } catch (err) {
        outcome.errors.push(`État des lieux ${row.weekKey} (${row.siteId}) : ${messageOf(err)}`);
      }
    }
  } catch (err) {
    outcome.errors.push(messageOf(err));
  }
  return outcome;
}

/**
 * Étape « reports » du cycle : règle d'abord les propositions de modification d'états des lieux déjà ouvertes (fusion, fusionnée à la main,
 * fermée), puis produit et verse les états des lieux de la semaine. Chaque moitié est isolée : l'échec de l'une n'empêche pas l'autre.
 */
export async function runStatusReportsStep(ctx: StepContext, deps: AutopilotStepDeps & WeeklyStatusReportDeps = {}): Promise<StepOutcome> {
  const merges = await runStatusReportMerges(ctx, deps).catch((err): StepOutcome => ({ ...neutralOutcome(), errors: [messageOf(err)] }));
  const weekly = await runWeeklyStatusReports(ctx, deps.github || deps.generate ? { github: deps.github, generate: deps.generate } : {}).catch(
    (err): StepOutcome => ({ ...neutralOutcome(), errors: [messageOf(err)] }),
  );
  const skipped = merges.skipped !== undefined && merges.skipped === weekly.skipped ? merges.skipped : (weekly.skipped ?? undefined);
  return {
    processed: merges.processed + weekly.processed,
    notes: [...merges.notes, ...weekly.notes],
    errors: [...merges.errors, ...weekly.errors],
    ...(skipped !== undefined ? { skipped } : {}),
  };
}
