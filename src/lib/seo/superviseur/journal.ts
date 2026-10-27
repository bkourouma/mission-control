import { prisma } from "@/lib/db";
import { redactSecrets } from "@/lib/claude-run-events";
import {
  ACTION_LOG_MAX_CHARS,
  ACTION_RUN_STATUSES,
  ERRORS_MAX_CHARS,
  PASS_TRIGGERS,
  type ActionRunStatus,
  type PassTrigger,
  type RecommendationKind,
} from "./types";

/**
 * Journaux du superviseur : exécutions d'une recommandation (SeoActionRun) et passages (SeoSupervisorPass).
 * Tout texte stocké est masqué (secrets) et borné.
 */

export interface ActionRun {
  id: string;
  recommendationId: string;
  kind: RecommendationKind;
  status: ActionRunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  log: string;
  costUsd: number | null;
}

export interface SupervisorPass {
  id: string;
  startedAt: Date;
  finishedAt: Date | null;
  sitesChecked: number;
  newRecommendations: number;
  updatedRecommendations: number;
  errors: string;
  trigger: PassTrigger;
}

export const LOG_TRUNCATED_MARK = "[… début du journal tronqué …]";

type FinalStatus = Exclude<ActionRunStatus, "RUNNING">;

// ── Utilitaires ──────────────────────────────────────────────

// Complète le masquage commun (redactSecrets) avec le nom français « MOT_DE_PASSE ».
const FRENCH_PASSWORD = /\b(MOT[_ ]DE[_ ]PASSE)(\s*[=:]\s*)(["']?)[^\s"']+\3/gi;

function mask(text: string): string {
  return redactSecrets(text).replace(FRENCH_PASSWORD, (_m, name: string, sep: string, quote: string) => `${name}${sep}${quote}[masqué]${quote}`);
}

/** Conserve la fin du texte et place la marque en tête quand il dépasse `max`. */
function boundTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const room = max - LOG_TRUNCATED_MARK.length - 1;
  return `${LOG_TRUNCATED_MARK}\n${text.slice(text.length - room)}`;
}

function isIn<T extends string>(list: readonly T[], value: string, fallback: T): T {
  return (list as readonly string[]).includes(value) ? (value as T) : fallback;
}

const isoShort = (d: Date) => d.toISOString().slice(0, 19) + "Z";

interface RunRow {
  id: string;
  recommendationId: string;
  kind: string;
  status: string;
  startedAt: Date;
  finishedAt: Date | null;
  log: string;
  costUsd: number | null;
}

function toRun(r: RunRow): ActionRun {
  return {
    id: r.id,
    recommendationId: r.recommendationId,
    kind: r.kind as RecommendationKind,
    status: isIn(ACTION_RUN_STATUSES, r.status, "FAILED"),
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    log: r.log,
    costUsd: r.costUsd,
  };
}

interface PassRow {
  id: string;
  startedAt: Date;
  finishedAt: Date | null;
  sitesChecked: number;
  newRecommendations: number;
  updatedRecommendations: number;
  errors: string;
  trigger: string;
}

function toPass(r: PassRow): SupervisorPass {
  return { ...r, trigger: isIn(PASS_TRIGGERS, r.trigger, "AUTO") };
}

// ── Exécutions ───────────────────────────────────────────────

export async function startActionRun(recommendationId: string, kind: RecommendationKind, now: Date = new Date()): Promise<ActionRun> {
  const row = await prisma.seoActionRun.create({ data: { recommendationId, kind, status: "RUNNING", startedAt: now, log: "" } });
  return toRun(row);
}

/** Ajoute une ligne horodatée au journal ; sans effet si l'exécution est terminée ou introuvable. */
export async function appendActionLog(id: string, line: string, now: Date = new Date()): Promise<void> {
  const current = await prisma.seoActionRun.findUnique({ where: { id }, select: { log: true, status: true } });
  if (!current || current.status !== "RUNNING") return;
  const entry = `${isoShort(now)} ${mask(line)}`;
  const log = boundTail(current.log ? `${current.log}\n${entry}` : entry, ACTION_LOG_MAX_CHARS);
  await prisma.seoActionRun.updateMany({ where: { id, status: "RUNNING" }, data: { log } });
}

export async function finishActionRun(
  id: string,
  result: { status: FinalStatus; log?: string; costUsd?: number | null },
  now: Date = new Date(),
): Promise<ActionRun> {
  if (result.status === ("RUNNING" as string) || !(ACTION_RUN_STATUSES as readonly string[]).includes(result.status)) {
    throw new Error("Une exécution ne peut se terminer qu'avec le statut Réussie, Échouée ou Annulée.");
  }
  const cost = result.costUsd;
  if (cost !== undefined && cost !== null && (!Number.isFinite(cost) || cost < 0)) {
    throw new Error("Le coût d'une exécution doit être un nombre positif ou nul.");
  }
  const current = await prisma.seoActionRun.findUnique({ where: { id } });
  if (!current) throw new Error("Exécution introuvable.");
  if (current.status !== "RUNNING") return toRun(current);

  let log = current.log;
  if (result.log) {
    const entry = `${isoShort(now)} ${mask(result.log)}`;
    log = boundTail(log ? `${log}\n${entry}` : entry, ACTION_LOG_MAX_CHARS);
  }
  // Garde sur le statut : une fin concurrente ne sera pas écrasée.
  await prisma.seoActionRun.updateMany({
    where: { id, status: "RUNNING" },
    data: { status: result.status, finishedAt: now, log, ...(cost !== undefined ? { costUsd: cost } : {}) },
  });
  const after = await prisma.seoActionRun.findUnique({ where: { id } });
  if (!after) throw new Error("Exécution introuvable.");
  return toRun(after);
}

export async function listActionRuns(recommendationId: string): Promise<ActionRun[]> {
  const rows = await prisma.seoActionRun.findMany({ where: { recommendationId }, orderBy: [{ startedAt: "desc" }, { id: "desc" }] });
  return rows.map(toRun);
}

/** Passe en échec les exécutions « en cours » démarrées avant `now - olderThanMs` ; renvoie leur nombre. */
export async function closeStaleActionRuns(olderThanMs: number, now: Date = new Date()): Promise<number> {
  if (!Number.isFinite(olderThanMs) || olderThanMs < 0) throw new Error("La durée d'abandon doit être un nombre positif ou nul.");
  const limit = new Date(now.getTime() - olderThanMs);
  const stale = await prisma.seoActionRun.findMany({ where: { status: "RUNNING", startedAt: { lt: limit } }, select: { id: true, log: true } });
  let closed = 0;
  for (const run of stale) {
    const entry = `${isoShort(now)} abandonnée : aucun signe de vie`;
    const log = boundTail(run.log ? `${run.log}\n${entry}` : entry, ACTION_LOG_MAX_CHARS);
    const res = await prisma.seoActionRun.updateMany({ where: { id: run.id, status: "RUNNING" }, data: { status: "FAILED", finishedAt: now, log } });
    closed += res.count;
  }
  return closed;
}

// ── Passages ─────────────────────────────────────────────────

export async function startPass(trigger: PassTrigger, now: Date = new Date()): Promise<SupervisorPass> {
  const row = await prisma.seoSupervisorPass.create({ data: { trigger, startedAt: now } });
  return toPass(row);
}

export async function finishPass(
  id: string,
  result: { sitesChecked: number; newRecommendations: number; updatedRecommendations: number; errors: readonly string[] },
  now: Date = new Date(),
): Promise<SupervisorPass> {
  for (const n of [result.sitesChecked, result.newRecommendations, result.updatedRecommendations]) {
    if (!Number.isInteger(n) || n < 0) throw new Error("Les compteurs d'un passage doivent être des entiers positifs ou nuls.");
  }
  const lines = result.errors.map((e) => mask(e).replace(/\s*\r?\n\s*/g, " ").trim()).filter((e) => e.length > 0);
  const errors = lines.join("\n").slice(0, ERRORS_MAX_CHARS);
  const row = await prisma.seoSupervisorPass.update({
    where: { id },
    data: {
      finishedAt: now,
      sitesChecked: result.sitesChecked,
      newRecommendations: result.newRecommendations,
      updatedRecommendations: result.updatedRecommendations,
      errors,
    },
  });
  return toPass(row);
}

/** Passages, du plus récent au plus ancien (20 par défaut, 100 au plus). */
export async function listPasses(limit = 20): Promise<SupervisorPass[]> {
  const take = Math.min(100, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 20)));
  const rows = await prisma.seoSupervisorPass.findMany({ orderBy: [{ startedAt: "desc" }, { id: "desc" }], take });
  return rows.map(toPass);
}

export async function lastPass(): Promise<SupervisorPass | null> {
  const [first] = await listPasses(1);
  return first ?? null;
}
