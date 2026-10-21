import type { Prisma, SiteAudit } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { isRunAlive } from "@/lib/seo/sync-liveness";
import type { AuditRunDetail, AuditRunListItem, AuditRunProgress, CancelResult, EnqueueResult } from "./job-types";
import { CHROMIUM_MISSING_MESSAGE, resolveChromiumPath } from "./render-path";
import { AUDIT_INTERRUPTED_PREFIX, isAuditDue, type RecentAudit } from "./schedule";
import { buildSettingsSnapshot, settingsRowToDto } from "./schedule-settings";
import { parseSiteFacts } from "./site-facts";
import type { AuditRunSummary, AuditTriggerValue } from "./types";
import { DEFAULT_AUDIT_SETTINGS, type AuditSettingsDto } from "./types-settings";

/**
 * File des audits (bibliothèque appelée par le worker ET par les routes). Règles :
 * - un seul audit en file ou en cours par site ; un seul audit EN COURS sur toute l'instance ;
 * - le robot lit le statut en base entre deux pages : une annulation passe l'audit en CANCELED, le robot s'arrête sans réécrire ce statut ;
 * - un audit sans signe de vie depuis 30 minutes (règle de sync-liveness.ts) est clos en échec « interrompu » ;
 * - les passages d'état sont des `updateMany` conditionnels au statut attendu (pas de course entre processus).
 */

/** Colonnes nécessaires à un résumé (le JSON des faits du site, parfois volumineux, n'en fait pas partie). */
type RunRow = Pick<
  SiteAudit,
  | "id"
  | "status"
  | "trigger"
  | "queuedAt"
  | "startedAt"
  | "finishedAt"
  | "pagesDiscovered"
  | "pagesCrawled"
  | "errorCount"
  | "warningCount"
  | "noticeCount"
  | "healthScore"
  | "error"
  | "detailsPurgedAt"
  | "settingsSnapshot"
>;

const RUN_OMIT = { siteFacts: true } as const;

const DAY_MS = 24 * 3_600_000;
const RECENT_DAYS = 3;
const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

export const STALE_AUDIT_MESSAGE = `${AUDIT_INTERRUPTED_PREFIX} : aucun signe de vie depuis 30 minutes (le serveur a probablement été arrêté). Relancez l'audit.`;

// ───────────── Conversions ─────────────

function parseObject(json: string | null | undefined): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json ?? "");
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0) return v as Record<string, unknown>;
  } catch {
    // JSON illisible : traité comme absent
  }
  return null;
}

/** Plafond de pages lu dans le snapshot des réglages, ou null. */
function maxPagesOf(snapshotJson: string): number | null {
  const v = parseObject(snapshotJson)?.maxPages;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Progression d'un audit : compteurs, plafond de pages et pourcentage (null en file, 100 si réussi, 99 au plus sinon). */
export function progressOf(row: Pick<RunRow, "status" | "pagesDiscovered" | "pagesCrawled" | "settingsSnapshot">, maxPages?: number | null): AuditRunProgress {
  const max = maxPages !== undefined ? maxPages : maxPagesOf(row.settingsSnapshot);
  let percent: number | null;
  if (row.status === "SUCCESS") percent = 100;
  else if (row.status === "QUEUED") percent = null;
  else percent = Math.min(99, Math.round((100 * row.pagesCrawled) / Math.max(row.pagesDiscovered, 1)));
  return { pagesDiscovered: row.pagesDiscovered, pagesCrawled: row.pagesCrawled, maxPages: max, percent };
}

/** Ligne de base → résumé. */
export function toRunSummary(row: RunRow): AuditRunSummary {
  return {
    id: row.id,
    status: row.status,
    trigger: row.trigger,
    queuedAt: row.queuedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    pagesDiscovered: row.pagesDiscovered,
    pagesCrawled: row.pagesCrawled,
    errorCount: row.errorCount,
    warningCount: row.warningCount,
    noticeCount: row.noticeCount,
    healthScore: row.healthScore,
    error: row.error,
    detailsPurged: row.detailsPurgedAt !== null,
  };
}

const toListItem = (row: RunRow): AuditRunListItem => ({ ...toRunSummary(row), progress: progressOf(row) });

// ───────────── Mise en file ─────────────

type Tx = Prisma.TransactionClient;

const hasActiveAudit = async (tx: Tx, siteId: string) => (await tx.siteAudit.count({ where: { siteId, status: { in: ["QUEUED", "RUNNING"] } } })) > 0;

async function createQueued(tx: Tx, siteId: string, trigger: AuditTriggerValue, now: Date, settings: AuditSettingsDto): Promise<RunRow> {
  return tx.siteAudit.create({
    data: { siteId, trigger, status: "QUEUED", queuedAt: now, settingsSnapshot: JSON.stringify(buildSettingsSnapshot(settings)) },
    omit: RUN_OMIT,
  });
}

export interface EnqueueDeps {
  chromiumPath?: () => string | null;
}

/**
 * Met un audit en file (atomique : deux appels simultanés n'en créent qu'un). Refus : 404 site inconnu, 409 site archivé,
 * 409 audit déjà en file ou en cours pour ce site, 400 rendu JavaScript demandé sans Chromium.
 */
export async function enqueueAudit(siteId: string, trigger: AuditTriggerValue, now: Date = new Date(), deps?: EnqueueDeps): Promise<EnqueueResult> {
  const chromium = deps?.chromiumPath ?? (() => resolveChromiumPath());
  return prisma.$transaction(async (tx): Promise<EnqueueResult> => {
    const site = await tx.site.findUnique({ where: { id: siteId }, select: { archivedAt: true, auditSettings: true } });
    if (!site) return { ok: false, status: 404, message: "Site introuvable." };
    if (site.archivedAt) return { ok: false, status: 409, message: "Ce site est archivé : aucun audit ne peut être lancé.", code: "SITE_ARCHIVED" };
    if (await hasActiveAudit(tx, siteId)) return { ok: false, status: 409, message: "Un audit est déjà en cours ou en file pour ce site.", code: "AUDIT_ALREADY_RUNNING" };
    const settings = site.auditSettings ? settingsRowToDto(site.auditSettings) : { ...DEFAULT_AUDIT_SETTINGS };
    if (settings.renderJs && chromium() === null) return { ok: false, status: 400, message: CHROMIUM_MISSING_MESSAGE };
    return { ok: true, audit: toListItem(await createQueued(tx, siteId, trigger, now, settings)) };
  });
}

/** Annule un audit en file ou en cours. 404 s'il n'est pas à ce site, 409 s'il est déjà terminé. */
export async function cancelAudit(siteId: string, auditId: string, now: Date = new Date()): Promise<CancelResult> {
  const current = await prisma.siteAudit.findFirst({ where: { id: auditId, siteId }, select: { status: true } });
  if (!current) return { ok: false, status: 404, message: "Audit introuvable." };
  const alreadyDone = { ok: false, status: 409, message: "Cet audit est déjà terminé." } as const;
  if (current.status !== "QUEUED" && current.status !== "RUNNING") return alreadyDone;

  const { count } = await prisma.siteAudit.updateMany({
    where: { id: auditId, siteId, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "CANCELED", finishedAt: now, error: null },
  });
  if (count === 0) return alreadyDone; // terminé entre-temps
  const row = await prisma.siteAudit.findUniqueOrThrow({ where: { id: auditId }, omit: RUN_OMIT });
  return { ok: true, audit: toListItem(row) };
}

// ───────────── Lectures ─────────────

/** Audits d'un site, du plus récent au plus ancien (50 par défaut, 200 au plus). */
export async function listAudits(siteId: string, opts: { limit?: number } = {}): Promise<AuditRunListItem[]> {
  const asked = opts.limit !== undefined && Number.isFinite(opts.limit) ? Math.floor(opts.limit) : DEFAULT_LIST_LIMIT;
  const limit = Math.min(MAX_LIST_LIMIT, Math.max(1, asked));
  const rows = await prisma.siteAudit.findMany({ where: { siteId }, orderBy: [{ queuedAt: "desc" }, { id: "desc" }], take: limit, omit: RUN_OMIT });
  return rows.map(toListItem);
}

/** Détail d'un audit (faits du site, réglages utilisés sans identifiants), ou null s'il n'est pas à ce site. */
export async function getAudit(siteId: string, auditId: string): Promise<AuditRunDetail | null> {
  const row = await prisma.siteAudit.findFirst({ where: { id: auditId, siteId } });
  if (!row) return null;
  return {
    ...toListItem(row),
    heartbeatAt: row.heartbeatAt,
    siteFacts: parseObject(row.siteFacts) ? parseSiteFacts(row.siteFacts) : null,
    settings: parseObject(row.settingsSnapshot),
  };
}

/** L'audit est-il encore en cours (RUNNING) ? Faux s'il a été annulé ou arrêté. */
export async function isAuditRunning(auditId: string): Promise<boolean> {
  return (await prisma.siteAudit.count({ where: { id: auditId, status: "RUNNING" } })) > 0;
}

// ───────────── Exécution ─────────────

/**
 * Clôt en échec « interrompu » tout audit RUNNING sans signe de vie depuis 30 minutes (heartbeatAt, à défaut startedAt).
 * Un audit en file n'est jamais concerné. Renvoie le nombre d'audits clos.
 */
export async function failStaleAudits(now: Date = new Date()): Promise<number> {
  const running = await prisma.siteAudit.findMany({ where: { status: "RUNNING" }, select: { id: true, queuedAt: true, startedAt: true, heartbeatAt: true } });
  let n = 0;
  for (const r of running) {
    if (isRunAlive({ startedAt: r.startedAt ?? r.queuedAt, heartbeatAt: r.heartbeatAt }, now)) continue;
    // Conditionnel au statut ET au battement lu : un battement arrivé entre-temps annule la clôture.
    const { count } = await prisma.siteAudit.updateMany({
      where: { id: r.id, status: "RUNNING", heartbeatAt: r.heartbeatAt },
      data: { status: "FAILED", finishedAt: now, error: STALE_AUDIT_MESSAGE },
    });
    n += count;
  }
  return n;
}

/**
 * Prend le plus ancien audit en file d'un site non archivé et le passe en RUNNING. Un seul audit RUNNING vivant à la fois
 * sur l'instance : s'il y en a un, renvoie null. Les audits en file d'un site archivé sont annulés au passage.
 */
export async function claimNextAudit(now: Date = new Date()): Promise<{ id: string; siteId: string } | null> {
  return prisma.$transaction(async (tx) => {
    const running = await tx.siteAudit.findMany({ where: { status: "RUNNING" }, select: { queuedAt: true, startedAt: true, heartbeatAt: true } });
    if (running.some((r) => isRunAlive({ startedAt: r.startedAt ?? r.queuedAt, heartbeatAt: r.heartbeatAt }, now))) return null;

    await tx.siteAudit.updateMany({
      where: { status: "QUEUED", site: { archivedAt: { not: null } } },
      data: { status: "CANCELED", finishedAt: now, error: "Site archivé." },
    });

    const next = await tx.siteAudit.findFirst({
      where: { status: "QUEUED", site: { archivedAt: null } },
      orderBy: [{ queuedAt: "asc" }, { id: "asc" }],
      select: { id: true, siteId: true },
    });
    if (!next) return null;
    const { count } = await tx.siteAudit.updateMany({ where: { id: next.id, status: "QUEUED" }, data: { status: "RUNNING", startedAt: now, heartbeatAt: now } });
    return count === 1 ? next : null;
  });
}

/** Bat le cœur de l'audit et met à jour ses compteurs, s'il est TOUJOURS en cours. Faux s'il a été annulé ou arrêté. */
export async function touchAudit(auditId: string, patch: { pagesDiscovered?: number; pagesCrawled?: number }, now: Date = new Date()): Promise<boolean> {
  const data: Prisma.SiteAuditUpdateManyMutationInput = { heartbeatAt: now };
  if (patch.pagesDiscovered !== undefined) data.pagesDiscovered = patch.pagesDiscovered;
  if (patch.pagesCrawled !== undefined) data.pagesCrawled = patch.pagesCrawled;
  const { count } = await prisma.siteAudit.updateMany({ where: { id: auditId, status: "RUNNING" }, data });
  return count > 0;
}

// ───────────── Planification ─────────────

export type SiteToSchedule = { siteId: string; settings: AuditSettingsDto; recentAudits: RecentAudit[] };

/**
 * Sites non archivés avec leurs réglages (défauts sans ligne) et leurs audits des 3 derniers jours. Deux requêtes, quel que soit
 * le nombre de sites.
 */
export async function listSitesToSchedule(now: Date = new Date()): Promise<SiteToSchedule[]> {
  const since = new Date(now.getTime() - RECENT_DAYS * DAY_MS);
  const [sites, audits] = await Promise.all([
    prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, auditSettings: true } }),
    prisma.siteAudit.findMany({
      where: { queuedAt: { gte: since }, site: { archivedAt: null } },
      select: { siteId: true, trigger: true, status: true, queuedAt: true, error: true },
    }),
  ]);
  const bySite = new Map<string, RecentAudit[]>();
  for (const a of audits) {
    const list = bySite.get(a.siteId);
    const item: RecentAudit = { trigger: a.trigger, status: a.status, queuedAt: a.queuedAt, error: a.error };
    if (list) list.push(item);
    else bySite.set(a.siteId, [item]);
  }
  return sites.map((s) => ({
    siteId: s.id,
    settings: s.auditSettings ? settingsRowToDto(s.auditSettings) : { ...DEFAULT_AUDIT_SETTINGS },
    recentAudits: bySite.get(s.id) ?? [],
  }));
}

/**
 * Met en file un audit programmé pour chaque site dont l'audit est dû. Ne demande pas Chromium : si le rendu JavaScript est
 * demandé et que le navigateur manque, l'audit est quand même mis en file et le job échouera proprement. Idempotent. Renvoie le
 * nombre d'audits mis en file.
 */
export async function enqueueDueAudits(now: Date = new Date()): Promise<number> {
  const sites = await listSitesToSchedule(now);
  let enqueued = 0;
  for (const s of sites) {
    if (s.settings.frequency === "MANUAL") continue;
    if (!isAuditDue({ settings: s.settings, siteId: s.siteId, now, recentAudits: s.recentAudits }).due) continue;
    try {
      const created = await prisma.$transaction(async (tx) => {
        const site = await tx.site.findUnique({ where: { id: s.siteId }, select: { archivedAt: true } });
        if (!site || site.archivedAt || (await hasActiveAudit(tx, s.siteId))) return false;
        await createQueued(tx, s.siteId, "SCHEDULED", now, s.settings);
        return true;
      });
      if (created) enqueued++;
    } catch (err) {
      // Un site en difficulté ne doit pas empêcher les autres d'être planifiés ; le prochain passage réessaiera.
      console.error(`[audit] mise en file impossible pour le site ${s.siteId} : ${err instanceof Error ? err.message : "erreur inconnue"}`);
    }
  }
  return enqueued;
}
