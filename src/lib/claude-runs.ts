import type { ClaudeRun, ClaudeRunEvent } from "@/generated/prisma/client";
import {
  extractRunInfo,
  MAX_EVENTS_PER_RUN,
  nextRunStatus,
  normalizeStreamEvent,
  redactSecrets,
  stopOutcome,
  type EventRow,
  type RunStatus,
} from "@/lib/claude-run-events";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { repoKey } from "@/lib/repos";
import { checkPullRequestBranch, GithubIndisponible } from "@/lib/seo/superviseur/github";
import type { RunCreate, RunReport } from "@/lib/schemas";
import { buildSeoPrompt, dossierFiles, seoReportSchema, type SeoDossier, type SeoReport } from "@/lib/seo";
import { saveProposals } from "@/lib/seo-keywords";
import type { RunDetailDto, RunDto, RunEventDto } from "@/lib/types";

/** Événements rendus par requête au navigateur (il rappelle avec `after` tant qu'il en reste). */
export const EVENTS_PAGE_SIZE = 500;
/** Runs listés sur la page d'un projet. */
export const RUNS_LIST_SIZE = 20;

type RunRow = ClaudeRun & { project: { name: string } | null };
const runInclude = { project: { select: { name: true } } } as const;

export function toRunDto(r: RunRow): RunDto {
  return {
    id: r.id,
    kind: r.kind,
    projectId: r.projectId,
    projectName: r.project?.name ?? null,
    repo: r.repo,
    siteId: r.siteId,
    siteDomain: r.siteDomain,
    title: r.title,
    body: r.body,
    issueNumber: r.issueNumber,
    issueUrl: r.issueUrl,
    status: r.status,
    stopRequested: r.stopRequested,
    branch: r.branch,
    prUrl: r.prUrl,
    summary: r.summary,
    error: r.error,
    costUsd: r.costUsd,
    turns: r.turns,
    model: r.model,
    eventCount: r.eventCount,
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

const toEventDto = (e: ClaudeRunEvent): RunEventDto => ({
  seq: e.seq,
  kind: e.kind as RunEventDto["kind"],
  tool: e.tool,
  toolUseId: e.toolUseId,
  title: e.title,
  detail: e.detail,
  isError: e.isError,
  at: e.createdAt.toISOString(),
});

// ── Côté dashboard ────────────────────────────────────────────

/** Dépose une demande : le relais du VPS la prendra. Le dépôt doit appartenir au projet (on ne lance pas Claude sur n'importe quoi). */
export async function createRun(projectId: string, input: RunCreate, opts: { kind?: "ISSUE" | "SUPERVISEUR" } = {}): Promise<RunDto> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, include: { repos: true } });
  if (!project) throw notFound("Projet");
  const repo = project.repos.find((r) => repoKey(r.fullName) === repoKey(input.repo));
  if (!repo) throw new HttpError(400, `Le dépôt « ${input.repo} » n'est pas relié à ce projet.`);

  const run = await prisma.claudeRun.create({
    data: {
      kind: opts.kind ?? "ISSUE",
      projectId,
      repo: repo.fullName,
      title: input.title || `Issue n°${input.issueNumber}`,
      body: input.body || null,
      issueNumber: input.issueNumber ?? null,
    },
    include: runInclude,
  });
  return toRunDto(run);
}

/** Limites des échecs de CI rangés dans le run (le reste n'aide pas Claude et alourdit la base). */
const FIX_MAX_FAILURES = 20;
const FIX_NAME_MAX = 200;
const FIX_LOG_MAX = 8000;

export interface PrFixFailure {
  name: string;
  url: string | null;
  logTail?: string;
}

export interface PrFixInput {
  projectId: string;
  repo: string;
  prNumber: number;
  prUrl: string;
  branch: string;
  attempt: number;
  maxAttempts: number;
  failures: PrFixFailure[];
  title?: string;
}

/** Corrections déjà demandées pour une PR (`active` : en attente ou en cours). Dépôt comparé sans tenir compte de la casse. */
export async function countPrFixRuns(repo: string, prNumber: number): Promise<{ total: number; active: number }> {
  const rows = await prisma.claudeRun.findMany({ where: { kind: "PR_FIX", prNumber }, select: { repo: true, status: true } });
  const mine = rows.filter((r) => r.repo && repoKey(r.repo) === repoKey(repo));
  return { total: mine.length, active: mine.filter((r) => r.status === "QUEUED" || r.status === "RUNNING").length };
}

/**
 * Dépose une correction de CI pour une pull request d'un robot (`claude/…`). Tous les contrôles sont faits ici, côté serveur,
 * y compris la vérification auprès de GitHub : si elle est impossible, rien n'est créé (option la plus prudente).
 */
export async function createPrFixRun(
  input: PrFixInput,
  deps: { check?: (repo: string, number: number, branch: string) => Promise<string | null> } = {},
): Promise<{ id: string }> {
  const project = await prisma.project.findUnique({ where: { id: input.projectId }, include: { repos: true } });
  if (!project) throw notFound("Projet");
  const repo = project.repos.find((r) => repoKey(r.fullName) === repoKey(input.repo));
  if (!repo) throw new HttpError(400, `Le dépôt « ${input.repo} » n'est pas relié à ce projet.`);

  const branch = input.branch.trim();
  if (!branch.startsWith("claude/")) throw new HttpError(400, "Seules les branches « claude/… » sont corrigées automatiquement.");
  if (repo.defaultBranch && branch === repo.defaultBranch) throw new HttpError(400, "La branche par défaut du dépôt n'est jamais corrigée automatiquement.");

  const counts = await countPrFixRuns(repo.fullName, input.prNumber);
  if (counts.active > 0) throw new HttpError(409, `Une correction est déjà en cours ou en attente pour la pull request n°${input.prNumber}.`);
  if (counts.total >= input.maxAttempts) throw new HttpError(409, `Le nombre maximal de corrections (${input.maxAttempts}) est atteint pour la pull request n°${input.prNumber}.`);

  const check = deps.check ?? ((r: string, n: number, b: string) => checkPullRequestBranch(r, n, b));
  let reason: string | null;
  try {
    reason = await check(repo.fullName, input.prNumber, branch);
  } catch (err) {
    if (err instanceof GithubIndisponible) throw new HttpError(503, `Impossible de vérifier la pull request auprès de GitHub : ${err.message}`);
    throw err;
  }
  if (reason) throw new HttpError(422, reason);

  const failures = input.failures.slice(0, FIX_MAX_FAILURES).map((f) => ({
    name: redactSecrets(f.name.slice(0, FIX_NAME_MAX)),
    url: f.url,
    ...(f.logTail ? { logTail: redactSecrets(f.logTail.slice(-FIX_LOG_MAX)) } : {}),
  }));
  const run = await prisma.claudeRun.create({
    data: {
      kind: "PR_FIX",
      status: "QUEUED",
      projectId: project.id,
      repo: repo.fullName,
      title: input.title?.trim() || `Corriger la CI de la PR n°${input.prNumber}`,
      body: null,
      branch,
      prUrl: input.prUrl,
      prNumber: input.prNumber,
      fixAttempt: input.attempt,
      fixMaxAttempts: input.maxAttempts,
      fixFailures: JSON.stringify(failures),
    },
    select: { id: true },
  });
  return { id: run.id };
}

export async function listRuns(projectId: string): Promise<RunDto[]> {
  const runs = await prisma.claudeRun.findMany({ where: { projectId }, include: runInclude, orderBy: { createdAt: "desc" }, take: RUNS_LIST_SIZE });
  return runs.map(toRunDto);
}

/** Rapport SEO enregistré (déjà validé à l'écriture ; relu avec le même schéma pour rester tolérant aux anciennes versions). */
export function readReport(raw: string | null): SeoReport | null {
  if (!raw) return null;
  try {
    const parsed = seoReportSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Un run et ses événements après `after` (0 = depuis le début). */
export async function getRun(id: string, after = 0): Promise<RunDetailDto> {
  const run = await prisma.claudeRun.findUnique({ where: { id }, include: runInclude });
  if (!run) throw notFound("Run");
  const events = await prisma.claudeRunEvent.findMany({ where: { runId: id, seq: { gt: after } }, orderBy: { seq: "asc" }, take: EVENTS_PAGE_SIZE });
  return { run: toRunDto(run), events: events.map(toEventDto), report: readReport(run.report) };
}

/** Arrêt demandé depuis le dashboard (voir stopOutcome). */
export async function requestStop(id: string): Promise<RunDto> {
  const run = await prisma.claudeRun.findUnique({ where: { id } });
  if (!run) throw notFound("Run");
  const outcome = stopOutcome(run.status, run.updatedAt);
  if (outcome === "already-final") throw new HttpError(409, "Ce run est déjà terminé.");

  const updated = await prisma.claudeRun.update({
    where: { id },
    data: outcome === "stop-now" ? { status: "STOPPED", stopRequested: true, finishedAt: new Date() } : { stopRequested: true },
    include: runInclude,
  });
  return toRunDto(updated);
}

// ── Côté relais (OpenClaw, jeton d'ingestion) ─────────────────

export interface ClaimedIssueRun {
  id: string;
  kind: "ISSUE";
  repo: string;
  title: string;
  body: string | null;
  issueNumber: number | null;
  defaultBranch: string | null;
}

/** Analyse SEO : pas de dépôt ; le relais écrit `files` dans un dossier vide, lance Claude avec `prompt`, et renvoie le rapport (dernier message de Claude). */
export interface ClaimedSeoRun {
  id: string;
  kind: "SEO_AUDIT";
  title: string;
  siteDomain: string;
  prompt: string;
  /** Chemin relatif → contenu (dossier.json, pages/NN.md). */
  files: Record<string, string>;
}

/** Mission du superviseur : même forme qu'une issue (`issueNumber` nul : le relais crée l'issue). */
export interface ClaimedSupervisorRun extends Omit<ClaimedIssueRun, "kind"> {
  kind: "SUPERVISEUR";
}

/** Correction de la CI d'une pull request d'un robot (branche `claude/…`). */
export interface ClaimedPrFixRun {
  id: string;
  kind: "PR_FIX";
  repo: string;
  title: string;
  branch: string;
  prNumber: number;
  prUrl: string | null;
  defaultBranch: string | null;
  attempt: number;
  maxAttempts: number;
  failures: PrFixFailure[];
}

export type ClaimedRun = ClaimedIssueRun | ClaimedSupervisorRun | ClaimedPrFixRun | ClaimedSeoRun;

function parseFailures(raw: string | null): PrFixFailure[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v.flatMap((f): PrFixFailure[] => {
      if (!f || typeof f !== "object" || typeof (f as { name?: unknown }).name !== "string") return [];
      const { name, url, logTail } = f as { name: string; url?: unknown; logTail?: unknown };
      return [{ name, url: typeof url === "string" ? url : null, ...(typeof logTail === "string" && logTail ? { logTail } : {}) }];
    });
  } catch {
    return [];
  }
}

/** Types de run que la prise sert aujourd'hui ; tout autre type est refusé (fail-closed). */
const CLAIMABLE_KINDS: readonly string[] = ["ISSUE", "SEO_AUDIT", "SUPERVISEUR", "PR_FIX"];

/** Ce qui ne doit tourner qu'une fois à la fois : un dépôt, ou l'analyse d'un site. */
const busyKey = (r: { repo: string | null; siteId: string | null; id: string }) => (r.repo ? repoKey(r.repo) : r.siteId ? `site:${r.siteId}` : `run:${r.id}`);

/**
 * Le relais prend la prochaine demande en attente : d'abord les corrections de CI (PR_FIX), puis les autres par ancienneté.
 * Un seul run à la fois par dépôt, tous types confondus : si l'un tourne déjà sur ce dépôt, on passe à la demande suivante.
 * La prise est atomique (`updateMany` conditionnel) ; une garde relit ensuite les runs actifs du dépôt et rend la demande
 * si un run plus ancien y tourne déjà (deux relais simultanés ne lancent jamais deux runs sur un même dépôt).
 */
export async function claimNextRun(): Promise<ClaimedRun | null> {
  const busy = await prisma.claudeRun.findMany({ where: { status: "RUNNING" }, select: { id: true, repo: true, siteId: true } });
  const busyKeys = new Set(busy.map(busyKey));
  // Les corrections sont cherchées à part : elles ne doivent pas être noyées derrière 20 demandes plus anciennes.
  const fixes = await prisma.claudeRun.findMany({ where: { status: "QUEUED", kind: "PR_FIX" }, orderBy: { createdAt: "asc" }, take: 20 });
  // Refus par défaut : seuls les types que ce relais sait traiter sont servis. Un type inconnu (PR_REVIEW tant que le relais ne le gère pas)
  // reste en file, jamais servi comme un run d'écriture.
  const others = await prisma.claudeRun.findMany({ where: { status: "QUEUED", kind: { in: ["ISSUE", "SEO_AUDIT", "SUPERVISEUR"] } }, orderBy: { createdAt: "asc" }, take: 20 });

  for (const run of [...fixes, ...others]) {
    if (!CLAIMABLE_KINDS.includes(run.kind)) continue; // fail-closed : jamais de type inconnu
    if (busyKeys.has(busyKey(run))) continue;

    let defaultBranch: string | null = null;
    if (run.kind !== "SEO_AUDIT") {
      if (!run.repo) continue; // impossible (createRun exige un dépôt), mais on ne lance jamais Claude sans dépôt
      defaultBranch = (await prisma.projectRepo.findFirst({ where: { fullName: run.repo }, select: { defaultBranch: true } }))?.defaultBranch ?? null;
    }
    const fixBranch = (run.branch ?? "").trim();
    if (run.kind === "PR_FIX") {
      if (!run.prNumber) continue; // jamais de correction sans numéro de PR
      if (!fixBranch.startsWith("claude/") || (defaultBranch && fixBranch === defaultBranch)) {
        await prisma.claudeRun.updateMany({
          where: { id: run.id, status: "QUEUED" },
          data: { status: "FAILED", error: "Branche refusée : seules les branches « claude/… » (autres que la branche par défaut) sont corrigées automatiquement.", finishedAt: new Date() },
        });
        continue;
      }
    }

    const startedAt = new Date();
    const { count } = await prisma.claudeRun.updateMany({ where: { id: run.id, status: "QUEUED" }, data: { status: "RUNNING", startedAt } });
    if (!count) continue; // pris entre-temps par un autre appel

    // Garde de course : un run plus ancien déjà actif sur le même dépôt (ou site) ? Alors on rend celui-ci.
    const key = busyKey(run);
    const active = await prisma.claudeRun.findMany({ where: { status: "RUNNING", id: { not: run.id } }, select: { id: true, repo: true, siteId: true, startedAt: true } });
    const olderActive = active.some((o) => {
      if (busyKey(o) !== key) return false;
      const t = o.startedAt?.getTime() ?? 0;
      return t < startedAt.getTime() || (t === startedAt.getTime() && o.id < run.id);
    });
    if (olderActive) {
      await prisma.claudeRun.updateMany({ where: { id: run.id, status: "RUNNING" }, data: { status: "QUEUED", startedAt: null } });
      continue;
    }

    if (run.kind === "SEO_AUDIT") {
      let dossier: SeoDossier;
      try {
        dossier = JSON.parse(run.dossier ?? "");
      } catch {
        await prisma.claudeRun.update({ where: { id: run.id }, data: { status: "FAILED", error: "Dossier de l'analyse illisible.", finishedAt: new Date() } });
        continue;
      }
      return { id: run.id, kind: "SEO_AUDIT", title: run.title, siteDomain: run.siteDomain ?? dossier.site.domain, prompt: buildSeoPrompt(dossier), files: dossierFiles(dossier) };
    }
    const repo = run.repo as string;
    if (run.kind === "PR_FIX") {
      return {
        id: run.id,
        kind: "PR_FIX",
        repo,
        title: run.title,
        branch: fixBranch,
        prNumber: run.prNumber as number,
        prUrl: run.prUrl,
        defaultBranch,
        attempt: run.fixAttempt ?? 1,
        maxAttempts: run.fixMaxAttempts ?? 2,
        failures: parseFailures(run.fixFailures),
      };
    }
    return { id: run.id, kind: run.kind === "SUPERVISEUR" ? "SUPERVISEUR" : "ISSUE", repo, title: run.title, body: run.body, issueNumber: run.issueNumber, defaultBranch };
  }
  return null;
}

export interface ReportResult {
  status: RunStatus;
  /** Le relais doit tuer Claude. */
  stop: boolean;
}

/**
 * Rapport du relais : ajoute les événements (numérotés ici, jamais par le relais), met à jour le statut et les liens.
 * Le tout en une transaction ; les événements au-delà de MAX_EVENTS_PER_RUN sont ignorés.
 */
export async function recordReport(id: string, report: RunReport): Promise<ReportResult> {
  return prisma.$transaction(async (tx) => {
    const run = await tx.claudeRun.findUnique({ where: { id } });
    if (!run) throw notFound("Run");

    let rows: EventRow[] = [];
    let info: ReturnType<typeof extractRunInfo> = {};
    // Pour une analyse SEO, les chemins sont rendus relatifs au dossier de travail « seo-<id> » du relais.
    const workDir = run.repo ?? `_/seo-${run.id}`;
    for (const raw of report.events) {
      rows = rows.concat(normalizeStreamEvent(raw, workDir));
      info = { ...info, ...Object.fromEntries(Object.entries(extractRunInfo(raw)).filter(([, v]) => v !== undefined)) };
    }

    const room = Math.max(0, MAX_EVENTS_PER_RUN - run.eventCount);
    if (rows.length > room) {
      rows = rows.slice(0, room);
      if (room > 0) rows[room - 1] = { kind: "log", title: `Limite de ${MAX_EVENTS_PER_RUN} événements atteinte : la suite n'est plus enregistrée.`, isError: true };
    }
    if (rows.length) {
      await tx.claudeRunEvent.createMany({
        data: rows.map((r, i) => ({
          runId: id,
          seq: run.eventCount + i + 1,
          kind: r.kind,
          tool: r.tool ?? null,
          toolUseId: r.toolUseId ?? null,
          title: r.title,
          detail: r.detail ?? null,
          isError: r.isError,
        })),
      });
    }

    // Rapport SEO : validé ici ; illisible, ou absent à la fin = échec (Claude a travaillé, mais rien d'exploitable).
    let seoReport: string | undefined;
    let reportError: string | undefined;
    let seoSummary: string | undefined; // le dernier message de Claude est le JSON : on affiche plutôt sa synthèse
    if (run.kind === "SEO_AUDIT" && report.report !== undefined && report.report !== null) {
      const parsed = seoReportSchema.safeParse(report.report);
      if (parsed.success) {
        seoReport = JSON.stringify(parsed.data);
        seoSummary = parsed.data.summary;
        // Les mots-clés objectifs proposés par Claude attendent ta décision sur la page du site (une seule fois par run).
        if (!run.report && (run.status === "QUEUED" || run.status === "RUNNING") && run.siteId && run.siteDomain) await saveProposals(tx, { id: run.id, siteId: run.siteId, siteDomain: run.siteDomain }, parsed.data.keywordTargets);
      }
      else reportError = `Rapport de Claude illisible (${parsed.error.issues[0]?.path.join(".") || "format"} : ${parsed.error.issues[0]?.message ?? "invalide"}).`.slice(0, 500);
    }
    if (run.kind === "SEO_AUDIT" && report.status === "SUCCESS" && !seoReport && !run.report) reportError ??= "Claude n'a pas rendu de rapport (rapport.json absent).";

    // Un événement `result` en échec compte comme un échec si le relais n'a pas dit autre chose.
    const reported = reportError && report.status === "SUCCESS" ? "FAILED" : (report.status ?? (info.failed ? "FAILED" : undefined));
    const status = nextRunStatus(run.status, reported, run.stopRequested);
    const becameFinal = status !== run.status && status !== "RUNNING" && status !== "QUEUED";
    const final = run.status === "SUCCESS" || run.status === "FAILED" || run.status === "STOPPED";

    await tx.claudeRun.update({
      where: { id },
      data: {
        status,
        eventCount: run.eventCount + rows.length,
        // Les liens, le coût et le message final se corrigent tant que le run n'est pas terminé.
        ...(final
          ? // Analyse SEO réussie : la pull request du rapport (versé dans le dépôt du site) arrive après la fin.
            run.kind === "SEO_AUDIT" && run.status === "SUCCESS" && !run.prUrl && report.prUrl
            ? { prUrl: report.prUrl, branch: report.branch ?? undefined }
            : {}
          : {
              title: report.title,
              issueNumber: report.issueNumber ?? undefined,
              issueUrl: report.issueUrl ?? undefined,
              branch: report.branch ?? undefined,
              // Une correction de CI ne crée pas de PR : on garde l'adresse du run (le numéro n'est jamais touché).
              prUrl: run.kind === "PR_FIX" ? undefined : (report.prUrl ?? undefined),
              error: reportError ?? (report.error ? redactSecrets(report.error) : undefined),
              report: seoReport,
              costUsd: info.costUsd,
              turns: info.turns,
              model: info.model,
              summary: seoSummary ?? (run.kind === "SEO_AUDIT" ? undefined : info.summary),
              startedAt: run.startedAt ?? new Date(),
              ...(becameFinal ? { finishedAt: new Date() } : {}),
            }),
      },
    });
    // Un run marqué « arrêté » par le dashboard (relais silencieux) répond toujours « stop » : si le relais est en réalité vivant, il tue Claude.
    return { status, stop: run.stopRequested && (!final || run.status === "STOPPED") };
  });
}
