import { z } from "zod";
import type { SeoRecommendation as RecommendationRow } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { repoKey } from "@/lib/repos";
import { maskAndClip, maskSecrets } from "./masque";
import { TransitionRefusee } from "./statuts";
import { linkPullRequest, moveRecommendation, setIntegration, StatutModifieEntreTemps, toRecommendation, type MoveExtra } from "./store";
import type { CiState, FixState, IntegrationState, PrState, RecommendationStatus, ReviewState } from "./types";
import { CI_STATES, ERRORS_MAX_CHARS, FIX_STATES, PR_STATES, REVIEW_STATES, SUPERVISOR_PR_FIX_MAX_ATTEMPTS } from "./types";

/**
 * Application de l'instantané de suivi des pull requests poussé par le relais (POST /api/seo/superviseur/pr-status, contrat :
 * docs/superviseur/relais.md §9(b)). Aucune IA, aucun réseau. Tout texte reçu (titre, erreurs, noms de contrôles) est une DONNÉE :
 * masqué, borné, jamais interprété.
 */

// ── Contrat d'entrée ─────────────────────────────────────────

export const PR_SNAPSHOT_MAX_PRS = 500;
export const PR_SNAPSHOT_MAX_INTEGRATIONS = 50;
export const PR_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024;

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const HTTP_URL_RE = /^https?:\/\/[^\s]+$/i;
export const PR_STATUSES = ["OPEN", "CI_PENDING", "CI_FAILING", "CONFLICT", "CHANGES_REQUESTED", "READY_TO_MERGE", "MERGED", "CLOSED", "FAILED"] as const;
export type PrStatus = (typeof PR_STATUSES)[number];
export const INTEGRATION_VERDICTS = ["READY_TO_MERGE", "NEEDS_FIX", "FAILED"] as const;
export type IntegrationVerdict = (typeof INTEGRATION_VERDICTS)[number];

/** Texte non fiable : masqué (secrets) puis borné. */
const safeText = (max: number) => z.string({ error: "Un texte est attendu." }).transform((s) => maskAndClip(s, max));
const repoSchema = z.string({ error: "« repo » doit être un texte." }).regex(REPO_RE, "« repo » doit avoir la forme proprietaire/depot.").max(200);
const positiveInt = z.number({ error: "Un entier est attendu." }).int("Un entier est attendu.").positive("Un entier positif est attendu.");
/** Commit Git complet. Illisible = inconnu (l'entrée reste valable, mais ne prouve rien pour un commit précis). */
const shaSchema = z.string().regex(/^[0-9a-f]{40,64}$/i).transform((s) => s.toLowerCase());
const count = z.number({ error: "Un entier est attendu." }).int().min(0);

const pullRequestSchema = z.object({
  repo: repoSchema,
  number: positiveInt,
  url: z.string({ error: "« url » doit être un texte." }).max(500).regex(HTTP_URL_RE, "« url » doit être une adresse http(s)."),
  title: safeText(300).optional(),
  branch: z.string({ error: "« branch » doit être un texte." }).max(300),
  headSha: shaSchema.nullable().optional().catch(null),
  draft: z.boolean().optional(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"], { error: "« state » doit valoir OPEN, CLOSED ou MERGED." }),
  ci: z
    .object({
      state: z.enum(CI_STATES, { error: "« ci.state » inconnu." }),
      pending: count.optional(),
      failedChecks: z
        .array(z.object({ name: safeText(150), url: z.string().max(500).nullable().optional() }), { error: "« ci.failedChecks » doit être une liste." })
        .max(100)
        .optional(),
    })
    .optional(),
  hasConflicts: z.boolean().optional(),
  reviews: z.object({ decision: z.enum(REVIEW_STATES, { error: "« reviews.decision » inconnu." }) }).optional(),
  fix: z
    .object({
      attempts: count.optional(),
      maxAttempts: count.optional(),
      state: z.enum(FIX_STATES, { error: "« fix.state » inconnu." }),
      lastError: safeText(500).nullable().optional(),
    })
    .optional(),
  runId: z.string().max(100).nullable().optional(),
  issueNumber: positiveInt.nullable().optional(),
  status: z.enum(PR_STATUSES, { error: "« status » inconnu." }),
});
export type PullRequestEntry = z.infer<typeof pullRequestSchema>;

/** Extension de contrat (additive) : verdicts du test d'intégration. Chaque entrée est validée à part (une entrée invalide est ignorée). */
const integrationSchema = z.object({
  repo: repoSchema,
  branch: z.string().min(1).max(200),
  verdict: z.enum(INTEGRATION_VERDICTS, { error: "« verdict » inconnu." }),
  previewUrl: z.string().max(500).regex(HTTP_URL_RE, "« previewUrl » doit être une adresse http(s).").optional(),
  notes: z.array(safeText(300)).max(20).optional(),
  pullRequests: z.array(positiveInt).max(100).optional(),
  /** Commit de tête testé de chaque PR (« n° de PR » → sha). Absent avec un ancien relais. */
  heads: z.record(z.string().max(20), shaSchema.nullable().catch(null)).optional().catch(undefined),
});
export type IntegrationEntry = z.infer<typeof integrationSchema>;

export const prSnapshotSchema = z.object({
  version: z.literal(1, { error: "« version » doit valoir 1." }),
  generatedAt: z.string().max(100).optional(),
  source: z.string().max(100).optional(),
  pullRequests: z.array(pullRequestSchema, { error: "« pullRequests » doit être une liste." }).max(PR_SNAPSHOT_MAX_PRS, `${PR_SNAPSHOT_MAX_PRS} pull requests au plus.`),
  integrations: z.array(z.unknown(), { error: "« integrations » doit être une liste." }).max(PR_SNAPSHOT_MAX_INTEGRATIONS, `${PR_SNAPSHOT_MAX_INTEGRATIONS} intégrations au plus.`).optional(),
});
export type PrSnapshot = z.infer<typeof prSnapshotSchema>;

// ── Dépendances (injectables) ────────────────────────────────

export interface PrFixFailureInput {
  name: string;
  url: string | null;
  logTail?: string;
}
export interface PrFixInputLike {
  projectId: string;
  repo: string;
  prNumber: number;
  prUrl: string;
  branch: string;
  attempt: number;
  maxAttempts: number;
  failures: PrFixFailureInput[];
  title?: string;
}
export interface PrStatusDeps {
  createPrFixRun?: (input: PrFixInputLike) => Promise<{ id: string }>;
  countPrFixRuns?: (repo: string, prNumber: number) => Promise<{ total: number; active: number }>;
  now?: () => Date;
}

/** Liens par défaut vers claude-runs.ts (chargé à la demande : le module est lourd et inutile tant qu'aucune correction n'est à déposer). */
export async function defaultDeps(): Promise<Required<Pick<PrStatusDeps, "createPrFixRun" | "countPrFixRuns">>> {
  const m = await import("@/lib/claude-runs");
  return { createPrFixRun: (input) => m.createPrFixRun(input), countPrFixRuns: (repo, n) => m.countPrFixRuns(repo, n) };
}

export interface PrSnapshotResult {
  ok: true;
  received: number;
  matched: number;
  updated: number;
  ignored: number;
  errors?: string[];
}

// ── Constantes métier ────────────────────────────────────────

const PREFIX = "Suivi de la PR : ";
const INTEGRATION_PREFIX = "Test d'intégration : ";
export const CLOSED_MESSAGE = "La pull request a été fermée sans être fusionnée. Réessayez ou rejetez la recommandation.";
const ACTIVE: readonly RecommendationStatus[] = ["IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];
const PR_LEVEL: readonly RecommendationStatus[] = ["PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];
/** Statuts dont ce suivi ne touche jamais rien (décision humaine ou pas de PR). */
const UNTOUCHED: readonly RecommendationStatus[] = ["DISMISSED", "DONE", "PROPOSED", "APPROVED", "RESOLVED", "DEPLOYING", "ROLLED_BACK"];

const isRace = (e: unknown) => e instanceof TransitionRefusee || e instanceof StatutModifieEntreTemps;
const errMsg = (e: unknown) => maskAndClip(e instanceof Error ? e.message : "erreur inconnue", 300);

// ── Rapprochement ────────────────────────────────────────────

/** Recommandations CODE liées à une PR : runId, puis (repo, issue), puis prUrl, puis (repo, numéro de PR). Premier critère qui répond. */
async function matchRecommendations(pr: PullRequestEntry): Promise<RecommendationRow[]> {
  if (pr.runId) {
    const rows = await prisma.seoRecommendation.findMany({ where: { claudeRunId: pr.runId, kind: "CODE" } });
    if (rows.length) return rows;
  }
  const key = repoKey(pr.repo);
  const byRuns = async (where: object) => {
    const runs = await prisma.claudeRun.findMany({ where: { repo: { not: null }, ...where }, select: { id: true, repo: true } });
    const ids = runs.filter((r) => r.repo !== null && repoKey(r.repo) === key).map((r) => r.id);
    return ids.length ? prisma.seoRecommendation.findMany({ where: { claudeRunId: { in: ids }, kind: "CODE" } }) : [];
  };
  if (pr.issueNumber) {
    const rows = await byRuns({ issueNumber: pr.issueNumber });
    if (rows.length) return rows;
  }
  const byUrl = await prisma.seoRecommendation.findMany({ where: { prUrl: pr.url, kind: "CODE" } });
  if (byUrl.length) return byUrl;
  return byRuns({ OR: [{ prNumber: pr.number }, { prUrl: pr.url }] });
}

// ── Table de correspondance statut reçu → statut de recommandation ──

type Level = "PR_OK" | "PR_ALERT" | "MERGED" | "CLOSED" | "EXHAUSTED";

/** Niveau de la PR, avec l'état GitHub qui fait foi sur le statut dérivé en cas d'incohérence. */
function levelOf(pr: PullRequestEntry): Level {
  if (pr.state === "MERGED") return "MERGED";
  if (pr.state === "CLOSED") return "CLOSED";
  switch (pr.status) {
    case "MERGED":
    case "CLOSED":
    case "OPEN":
    case "CI_PENDING":
    case "READY_TO_MERGE":
      return "PR_OK";
    case "FAILED":
      return "EXHAUSTED";
    default:
      return "PR_ALERT";
  }
}

/** Suite de statuts à parcourir (transitions officielles, une à une) ; vide = le statut reste. */
function pathFor(level: Level, from: RecommendationStatus): RecommendationStatus[] {
  switch (level) {
    case "PR_OK":
      return from === "IN_PROGRESS" ? ["PR_OPEN"] : [];
    case "PR_ALERT":
      return from === "IN_PROGRESS" ? ["PR_OPEN"] : from === "INTEGRATED" || from === "READY_TO_MERGE" || from === "VERIFYING" ? ["PR_OPEN"] : [];
    case "MERGED":
      return from === "IN_PROGRESS" ? ["PR_OPEN", "MERGED"] : PR_LEVEL.includes(from) ? ["MERGED"] : [];
    case "CLOSED":
      return ACTIVE.includes(from) ? ["FAILED"] : [];
    case "EXHAUSTED":
      return [];
  }
}

function failedNames(pr: PullRequestEntry): string {
  const names = (pr.ci?.failedChecks ?? []).map((c) => c.name.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!names.length) return "";
  const shown = names.slice(0, 5).join(", ");
  return names.length > 5 ? `${shown} et ${names.length - 5} autre(s)` : shown;
}

/** Message d'alerte voulu : `string` à poser, `null` à effacer (si c'est le nôtre), `undefined` à laisser. */
function desiredError(pr: PullRequestEntry, level: Level, recStatusAfter: RecommendationStatus): string | null | undefined {
  if (level === "CLOSED") return recStatusAfter === "FAILED" ? PREFIX + CLOSED_MESSAGE : undefined;
  if (level === "EXHAUSTED") {
    const n = pr.fix?.attempts ?? 0;
    return `${PREFIX}Les contrôles restent en échec après ${n} tentative(s) de correction automatique.`;
  }
  if (level === "PR_ALERT") {
    switch (pr.status) {
      case "CI_FAILING": {
        const names = failedNames(pr);
        return `${PREFIX}les contrôles de la pull request sont en échec${names ? ` (${names})` : ""}.`;
      }
      case "CONFLICT":
        return `${PREFIX}la pull request est en conflit avec sa branche cible : résolvez le conflit (rebase).`;
      default:
        return `${PREFIX}des modifications ont été demandées sur la pull request.`;
    }
  }
  return null;
}

// ── Application sur une recommandation ───────────────────────

interface TrackingTarget {
  prUrl: string;
  prNumber: number;
  prState: PrState;
  ciState?: CiState;
  reviewState?: ReviewState;
  hasConflicts?: boolean;
  fixState?: FixState;
}

function trackingTarget(pr: PullRequestEntry, level: Level): TrackingTarget {
  const t: TrackingTarget = { prUrl: pr.url, prNumber: pr.number, prState: (PR_STATES as readonly string[]).includes(pr.state) ? pr.state : "OPEN" };
  if (level === "EXHAUSTED") {
    t.prState = "OPEN";
    t.ciState = "FAILURE";
    t.fixState = "EXHAUSTED";
  } else if (pr.fix) {
    t.fixState = pr.fix.state;
  }
  if (pr.ci && level !== "EXHAUSTED") t.ciState = pr.ci.state;
  if (pr.reviews) t.reviewState = pr.reviews.decision;
  if (pr.hasConflicts !== undefined) t.hasConflicts = pr.hasConflicts;
  return t;
}

/** Champs de suivi dont la valeur diffère de la base (idempotence : rien ne change = rien n'est écrit). */
function trackingDiff(row: RecommendationRow, t: TrackingTarget): Partial<TrackingTarget> {
  const d: Partial<TrackingTarget> = {};
  if (row.prUrl !== t.prUrl) d.prUrl = t.prUrl;
  if (row.prNumber !== t.prNumber) d.prNumber = t.prNumber;
  if (row.prState !== t.prState) d.prState = t.prState;
  if (t.ciState !== undefined && row.ciState !== t.ciState) d.ciState = t.ciState;
  if (t.reviewState !== undefined && row.reviewState !== t.reviewState) d.reviewState = t.reviewState;
  if (t.hasConflicts !== undefined && row.hasConflicts !== t.hasConflicts) d.hasConflicts = t.hasConflicts;
  if (t.fixState !== undefined && row.fixState !== t.fixState) d.fixState = t.fixState;
  return d;
}

const ownsError = (e: string | null) => e === null || e.startsWith(PREFIX) || e.startsWith(INTEGRATION_PREFIX);

/** Applique l'instantané d'une PR à une recommandation ; renvoie vrai si quelque chose a été écrit. */
async function applyToRecommendation(row: RecommendationRow, pr: PullRequestEntry, now: Date): Promise<boolean> {
  const status = toRecommendation(row).status;
  if (UNTOUCHED.includes(status)) return false;
  // Un lien de PR déjà posé sur un AUTRE numéro n'est jamais écrasé.
  if (row.prNumber !== null && row.prNumber !== pr.number) return false;

  const level = levelOf(pr);
  const allSteps = status === "FAILED" ? [] : pathFor(level, status);
  const finalStatus = allSteps.length ? allSteps[allSteps.length - 1] : status;

  const diff: MoveExtra = trackingDiff(row, trackingTarget(pr, level));
  // Nouveau commit : un nouvel essai est attendu. `integrationSha` garde le commit du dernier essai.
  if (pr.headSha && row.integrationSha && row.integrationSha !== pr.headSha && row.integrationState !== "PENDING") diff.integrationState = "PENDING";
  const wanted = status === "FAILED" ? undefined : desiredError(pr, level, finalStatus);
  let lastError: string | null | undefined;
  if (wanted === null) lastError = row.lastError?.startsWith(PREFIX) ? null : undefined;
  else if (wanted !== undefined) lastError = ownsError(row.lastError) ? (maskAndClip(wanted, ERRORS_MAX_CHARS) !== row.lastError ? wanted : undefined) : undefined;

  let wrote = false;
  const extra: MoveExtra = { ...diff, ...(lastError !== undefined ? { lastError } : {}) };
  const hasExtra = Object.keys(extra).length > 0;

  if (allSteps.length) {
    try {
      for (let i = 0; i < allSteps.length; i++) {
        const last = i === allSteps.length - 1;
        await moveRecommendation(row.id, allSteps[i], last ? extra : {}, now);
        wrote = true;
      }
    } catch (e) {
      if (!isRace(e)) throw e;
      // Course normale : le statut a bougé ailleurs. Le prochain instantané reprendra.
    }
    return wrote;
  }

  if (!hasExtra) return false;
  const { lastError: le, ...tracking } = extra;
  if (Object.keys(tracking).length) {
    await linkPullRequest(row.id, { prUrl: pr.url, prNumber: pr.number, ...(tracking as Omit<MoveExtra, "lastError">) } as Parameters<typeof linkPullRequest>[1]);
    wrote = true;
  }
  if (le !== undefined) {
    await prisma.seoRecommendation.updateMany({ where: { id: row.id }, data: { lastError: le === null ? null : maskAndClip(le, ERRORS_MAX_CHARS) } });
    wrote = true;
  }
  return wrote;
}

/** Complète (sans jamais écraser) le lien PR / la branche du run Claude qui a ouvert la PR. */
async function completeRun(runId: string | null, pr: PullRequestEntry): Promise<void> {
  if (!runId) return;
  const run = await prisma.claudeRun.findUnique({ where: { id: runId }, select: { prUrl: true, branch: true, prNumber: true } });
  if (!run) return;
  const data: { prUrl?: string; branch?: string; prNumber?: number } = {};
  if (!run.prUrl) data.prUrl = pr.url;
  if (!run.branch && pr.branch) data.branch = pr.branch;
  if (run.prNumber === null) data.prNumber = pr.number;
  if (Object.keys(data).length) await prisma.claudeRun.update({ where: { id: runId }, data });
}

// ── File de correction PR_FIX ────────────────────────────────

async function maybeQueueFix(
  pr: PullRequestEntry,
  recStatus: RecommendationStatus,
  ctx: { deps: PrStatusDeps; projects: () => Promise<Map<string, string>> },
): Promise<void> {
  if (pr.state !== "OPEN" || pr.draft === true) return;
  if (!pr.ci || pr.ci.state !== "FAILURE" || (pr.ci.pending ?? 0) !== 0) return;
  if (!pr.branch.startsWith("claude/")) return;
  if (!ACTIVE.includes(recStatus)) return;
  // Le relais corrige lui-même (maxAttempts > 0) : le dashboard ne double pas ses tentatives.
  if (pr.fix && (pr.fix.maxAttempts ?? 0) > 0) return;
  const failures = (pr.ci.failedChecks ?? []).map((c) => ({ name: c.name, url: c.url ?? null }));
  if (!failures.length) return;
  const projectId = (await ctx.projects()).get(repoKey(pr.repo));
  if (!projectId) return;
  const d = ctx.deps.createPrFixRun && ctx.deps.countPrFixRuns ? { createPrFixRun: ctx.deps.createPrFixRun, countPrFixRuns: ctx.deps.countPrFixRuns } : { ...(await defaultDeps()), ...definedOnly(ctx.deps) };
  const { total, active } = await d.countPrFixRuns(pr.repo, pr.number);
  if (active > 0 || total >= SUPERVISOR_PR_FIX_MAX_ATTEMPTS) return;
  await d.createPrFixRun({
    projectId,
    repo: pr.repo,
    prNumber: pr.number,
    prUrl: pr.url,
    branch: pr.branch,
    attempt: total + 1,
    maxAttempts: SUPERVISOR_PR_FIX_MAX_ATTEMPTS,
    failures,
  });
}

const definedOnly = (deps: PrStatusDeps) => ({
  ...(deps.createPrFixRun ? { createPrFixRun: deps.createPrFixRun } : {}),
  ...(deps.countPrFixRuns ? { countPrFixRuns: deps.countPrFixRuns } : {}),
});

// ── Verdicts d'intégration ───────────────────────────────────

/**
 * États d'intégration retenus (d'après scripts/integration/core.mjs, computeVerdict) :
 * READY_TO_MERGE → PREVIEW_READY ; FAILED (installation, build, démarrage, test de fumée impossible, erreur fatale) → BUILD_FAILED ;
 * NEEDS_FIX → PREVIEW_FAILED (branche non intégrée, poussée en échec, nouvelles erreurs SEO), sauf si une note parle de conflit sans aucune
 * note « SEO : » → CONFLICT. Les PR d'une fiche sont celles qui ONT été intégrées : la note de conflit vise une autre branche et ne doit pas
 * cacher une page cassée.
 */
export function integrationStateFor(entry: IntegrationEntry): IntegrationState {
  if (entry.verdict === "READY_TO_MERGE") return "PREVIEW_READY";
  if (entry.verdict === "FAILED") return "BUILD_FAILED";
  const notes = entry.notes ?? [];
  if (notes.some((n) => /^\s*SEO\s*:/i.test(n))) return "PREVIEW_FAILED";
  return notes.some((n) => /conflit/i.test(n)) ? "CONFLICT" : "PREVIEW_FAILED";
}

async function applyIntegration(entry: IntegrationEntry, now: Date, touched: Set<string>): Promise<{ matched: number }> {
  const numbers = [...new Set(entry.pullRequests ?? [])];
  if (!numbers.length) return { matched: 0 };
  const state = integrationStateFor(entry);
  const summary = entry.notes?.length ? maskAndClip(INTEGRATION_PREFIX + entry.notes.join(" ; "), ERRORS_MAX_CHARS) : `${INTEGRATION_PREFIX}le verdict est « ${entry.verdict} ».`;
  let matched = 0;
  for (const n of numbers) {
    const rows = await prisma.seoRecommendation.findMany({ where: { kind: "CODE", prNumber: n, prUrl: { contains: `${entry.repo}/pull/${n}` } } });
    for (const row of rows) {
      const rec = toRecommendation(row);
      if (!PR_LEVEL.includes(rec.status)) continue;
      matched++;
      const ready = entry.verdict === "READY_TO_MERGE";
      const promote = ready && rec.prState === "OPEN" && rec.ciState !== "FAILURE";
      let changed = false;
      const integ: Parameters<typeof setIntegration>[1] = { integrationState: state };
      if (entry.previewUrl !== undefined) integ.previewUrl = entry.previewUrl;
      integ.integrationBranch = entry.branch;
      // Toujours écrit avec le verdict : sans commit transmis, le verdict ne vaut pour aucun commit précis.
      integ.integrationSha = entry.heads?.[String(n)] ?? null;
      if (rec.integrationSha !== integ.integrationSha || rec.integrationState !== state || (integ.previewUrl !== undefined && integ.previewUrl !== rec.previewUrl) || rec.integrationBranch !== entry.branch.trim().slice(0, 200)) {
        await setIntegration(rec.id, integ);
        changed = true;
      }
      try {
        if (promote) {
          const path: RecommendationStatus[] = rec.status === "PR_OPEN" ? ["INTEGRATED", "READY_TO_MERGE"] : rec.status === "INTEGRATED" ? ["READY_TO_MERGE"] : [];
          for (let i = 0; i < path.length; i++) {
            const last = i === path.length - 1;
            await moveRecommendation(rec.id, path[i], last && row.lastError?.startsWith(INTEGRATION_PREFIX) ? { lastError: null } : {}, now);
            changed = true;
          }
          if (!path.length && row.lastError?.startsWith(INTEGRATION_PREFIX)) {
            await prisma.seoRecommendation.updateMany({ where: { id: rec.id }, data: { lastError: null } });
            changed = true;
          }
        } else if (!ready) {
          const extra: MoveExtra | null = row.lastError !== maskAndClip(summary, ERRORS_MAX_CHARS) && ownsError(row.lastError) ? { lastError: summary } : null;
          if (rec.status === "INTEGRATED" || rec.status === "READY_TO_MERGE" || rec.status === "VERIFYING") {
            await moveRecommendation(rec.id, "PR_OPEN", extra ?? {}, now);
            changed = true;
          } else if (extra) {
            await prisma.seoRecommendation.updateMany({ where: { id: rec.id }, data: { lastError: maskAndClip(summary, ERRORS_MAX_CHARS) } });
            changed = true;
          }
        }
      } catch (e) {
        if (!isRace(e)) throw e;
      }
      if (changed) touched.add(rec.id);
    }
  }
  return { matched };
}

// ── Point d'entrée ───────────────────────────────────────────

export async function applyPrSnapshot(snapshot: PrSnapshot, deps: PrStatusDeps = {}): Promise<PrSnapshotResult> {
  const now = (deps.now ?? (() => new Date()))();
  const errors: string[] = [];
  const touched = new Set<string>();
  let matched = 0;
  let ignored = 0;

  let projectsCache: Map<string, string> | null = null;
  const projects = async () => {
    if (!projectsCache) {
      const repos = await prisma.projectRepo.findMany({ select: { fullName: true, projectId: true } });
      projectsCache = new Map(repos.map((r) => [repoKey(r.fullName), r.projectId]));
    }
    return projectsCache;
  };
  const queued = new Set<string>();

  for (const pr of snapshot.pullRequests) {
    const label = `${pr.repo}#${pr.number}`;
    try {
      const rows = await matchRecommendations(pr);
      if (!rows.length) {
        ignored++;
        continue;
      }
      matched++;
      for (const row of rows) {
        try {
          await completeRun(row.claudeRunId, pr);
          if (await applyToRecommendation(row, pr, now)) touched.add(row.id);
        } catch (e) {
          errors.push(`${label} : ${errMsg(e)}`);
        }
      }
      if (!queued.has(label)) {
        queued.add(label);
        for (const row of rows) {
          const fresh = await prisma.seoRecommendation.findUnique({ where: { id: row.id }, select: { status: true } });
          if (!fresh) continue;
          try {
            await maybeQueueFix(pr, fresh.status as RecommendationStatus, { deps, projects });
          } catch (e) {
            errors.push(`${label} : correction non déposée (${errMsg(e)})`);
          }
          break;
        }
      }
    } catch (e) {
      errors.push(`${label} : ${errMsg(e)}`);
    }
  }

  let index = 0;
  for (const raw of snapshot.integrations ?? []) {
    index++;
    const parsed = integrationSchema.safeParse(raw);
    if (!parsed.success) {
      errors.push(`Intégration n°${index} ignorée : ${maskSecrets(parsed.error.issues[0]?.message ?? "entrée invalide")}`);
      continue;
    }
    try {
      await applyIntegration(parsed.data, now, touched);
    } catch (e) {
      errors.push(`Intégration ${parsed.data.repo} : ${errMsg(e)}`);
    }
  }

  return { ok: true, received: snapshot.pullRequests.length, matched, updated: touched.size, ignored, ...(errors.length ? { errors } : {}) };
}
