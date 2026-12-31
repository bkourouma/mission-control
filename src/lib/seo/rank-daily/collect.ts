import type { PrismaClient } from "@/generated/prisma/client";
import { estimateSerpTasksCost } from "@/lib/dataforseo/config";
import type { DataForSeoClient, SerpTaskInput } from "@/lib/dataforseo/client";
import { DataForSeoApiError, DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { getSpendStatus, monthKey } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { COOLDOWN_MS, PENDING_MAX_AGE_MS, PENDING_SERVICE } from "@/lib/seo/rank-collect";
import { baseRankTag, buildRankTag, expandCombinations, rankKeyString, type PlannedTask } from "@/lib/seo/rank-collect-logic";
import { recordRankEvent } from "@/lib/seo/rank-events";
import type { FailureSource } from "@/lib/seo/rank-releve-types";
import { RANK_DEPTH, weekStartOf } from "@/lib/seo/rank-types";
import {
  DAILY_LIMIT_EVENT_DEDUPE_MS,
  DAILY_TASK_RETENTION_DAYS,
  dailyBudget,
  dailyKey,
  limitEventMessage,
  planDailyCombos,
  utcDay,
  type DailyLimit,
} from "./logic";
import { getDailyMonthSpend, loadPriorityKeywords, loadPriorityTag } from "./service";

/**
 * Relevé quotidien optionnel : un passage du worker (appelé après `collectRanks`, sous le même verrou).
 *
 * Protocole (voir aussi rank-on-demand.ts, dont il reprend la gestion des envois) :
 *  1. la combinaison est RÉSERVÉE dans `SeoRankDailyTask` (unicité mot-clé, appareil, lieu, jour UTC) AVANT tout envoi : jamais
 *     plus d'un relevé par jour, même après un redémarrage ou deux passages simultanés ;
 *  2. un marqueur `serp_pending` à l'étiquette `:od` est écrit, puis la tâche est envoyée (file standard, top 100) ;
 *  3. l'ingestion est celle des relevés à la demande (`runOnDemandTick` / `ingest`) : le résultat met à jour la ligne de la
 *     semaine de `SeoRankCheck` (nouveau `checkedAt`) ; ce fichier n'ingère rien ;
 *  4. refus / échec : la ligne ET le marqueur sont retirés (rien n'est facturé) ; création incertaine : ils sont gardés.
 */

const POST_BATCH = 100;
const DAY_MS = 86_400_000;
const FAILURE_SOURCE: FailureSource = "post";
const DEDUPE_TASK_FAILURE_MS = 15 * 60_000;
const SEND_INTERRUPTED_MESSAGE = "L'envoi des relevés quotidiens a été interrompu : leur création est incertaine, ils seront retrouvés au prochain passage.";
const UNCERTAIN_MESSAGE = "Création incertaine : le relevé quotidien sera retrouvé au prochain passage.";

/** Refroidissement par défaut du processus : étiquette hebdomadaire -> fin du refroidissement (ms). */
const defaultCooldown = new Map<string, number>();

export interface DailyCollectOptions {
  /** null = DataForSEO non configuré : rien n'est appelé. */
  client: DataForSeoClient | null;
  now?: Date;
  prisma?: PrismaClient;
  /** Plafond mensuel DataForSEO GLOBAL (dollars) si différent du plafond par défaut (tests). */
  monthlyCapUsd?: number;
  /** Refroidissement des refus individuels (tests) ; défaut : mémoire du processus. */
  cooldown?: Map<string, number>;
}

export interface DailyCollectReport {
  /** `no_sites` : aucun site n'a l'option active et confirmée ; `paused` : plafond mensuel DataForSEO atteint. */
  state: "not_configured" | "no_sites" | "ok" | "paused";
  /** Sites avec l'option active traités. */
  sites: number;
  /** Combinaisons éligibles (avant le plafond de budget). */
  planned: number;
  /** Relevés réservés (lignes créées) ; ceux refusés sont retirés ensuite. */
  reserved: number;
  posted: number;
  uncertain: number;
  failed: number;
  /** Combinaisons sautées parce que la ligne a été relevée aujourd'hui ou il y a moins de 12 h. */
  skippedBySpacing: number;
  /** Premier plafond qui a empêché des relevés d'aujourd'hui, ou null. */
  limitedBy: DailyLimit | null;
  /** Détail par site des relevés non lancés faute de budget. */
  limited: Array<{ siteId: string; limitedBy: DailyLimit; notLaunched: number }>;
  error?: string;
}

async function defaultPrisma(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

async function logFailure(
  db: PrismaClient,
  now: Date,
  f: { siteId: string | null; tag: string | null; message: string; onDemand: boolean },
  dedupeMs: number,
): Promise<void> {
  try {
    await recordRankEvent(db, { type: "failure", at: now.toISOString(), source: FAILURE_SOURCE, ...f }, { dedupeMs });
  } catch {
    // journal indisponible : sans conséquence sur les relevés
  }
}

interface Reserved {
  combo: PlannedTask;
  /** Étiquette `:od` de la tâche. */
  tag: string;
}

async function releaseRows(db: PrismaClient, day: string, items: Reserved[]): Promise<void> {
  for (const part of chunk(items, POST_BATCH)) {
    if (part.length === 0) continue;
    await db.seoRankDailyTask.deleteMany({ where: { day, OR: part.map((r) => ({ keywordId: r.combo.keywordId, device: r.combo.device, locationCode: r.combo.locationCode })) } });
    await db.dataForSeoSpend.deleteMany({ where: { service: PENDING_SERVICE, taskId: { in: part.map((r) => r.tag) } } });
  }
}

export async function collectDailyRanks(opts: DailyCollectOptions): Promise<DailyCollectReport> {
  const report: DailyCollectReport = { state: "ok", sites: 0, planned: 0, reserved: 0, posted: 0, uncertain: 0, failed: 0, skippedBySpacing: 0, limitedBy: null, limited: [] };
  const client = opts.client;
  if (!client) {
    report.state = "not_configured";
    return report;
  }
  const now = opts.now ?? new Date();
  const db = opts.prisma ?? (await defaultPrisma());

  // Une seule requête quand aucun site n'a activé l'option.
  const sites = await db.site.findMany({
    where: { archivedAt: null, syncRuns: { none: { attempts: 0 } }, rankDailySettings: { is: { enabled: true, acceptedAt: { not: null } } } },
    select: { id: true, domain: true, country: true, language: true, rankDailySettings: { select: { monthlyCapUsd: true, acceptedQuoteUsd: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (sites.length === 0) {
    report.state = "no_sites";
    return report;
  }

  const cooldown = opts.cooldown ?? defaultCooldown;
  for (const [tag, until] of cooldown) if (until <= now.getTime()) cooldown.delete(tag);
  const weekStart = weekStartOf(now);
  const day = utcDay(now);
  const month = monthKey(now);
  const unitUsd = estimateSerpTasksCost(1, RANK_DEPTH);

  const spend = await getSpendStatus({ ledger: createPrismaSpendLedger(db as unknown as PrismaLike), capUsd: opts.monthlyCapUsd, now: () => now });
  if (spend.paused) report.state = "paused";

  const markerRows = await db.dataForSeoSpend.findMany({
    where: { service: PENDING_SERVICE, createdAt: { gte: new Date(now.getTime() - PENDING_MAX_AGE_MS) } },
    select: { taskId: true },
  });
  const pendingBaseTags = new Set<string>();
  for (const m of markerRows) if (m.taskId) pendingBaseTags.add(baseRankTag(m.taskId));

  let reservedPassUsd = 0;
  let halt = false;

  for (const site of sites) {
    if (halt) break;
    const settings = site.rankDailySettings;
    if (!settings) continue;
    report.sites++;
    const priorityTag = await loadPriorityTag(db, site.id);
    const keywords = await loadPriorityKeywords(db, site.id, priorityTag);
    if (keywords.length === 0) continue;
    const { tasks: combos } = expandCombinations([site], keywords, weekStart);
    if (combos.length === 0) continue;

    const reservedToday = new Set((await db.seoRankDailyTask.findMany({ where: { siteId: site.id, day }, select: { keywordId: true, device: true, locationCode: true } })).map(dailyKey));
    const checkedAtByKey = new Map<string, Date>();
    for (const c of await db.seoRankCheck.findMany({
      where: { siteId: site.id, weekStart, keywordId: { in: keywords.map((k) => k.id) } },
      select: { keywordId: true, device: true, locationCode: true, weekStart: true, checkedAt: true },
    })) {
      checkedAtByKey.set(rankKeyString({ keywordId: c.keywordId, device: c.device as "desktop" | "mobile", locationCode: c.locationCode, weekStart: c.weekStart }), c.checkedAt);
    }

    // Budget relu en base pour CHAQUE site, avec ce qui a déjà été réservé pendant ce passage.
    const optionSpentUsd = await getDailyMonthSpend(db, site.id, month);
    const budget = dailyBudget({
      unitUsd,
      optionCapUsd: settings.monthlyCapUsd,
      optionSpentUsd,
      acceptedQuoteUsd: settings.acceptedQuoteUsd,
      globalRemainingUsd: spend.paused ? 0 : spend.remainingUsd,
      globalReservedUsd: reservedPassUsd,
    });
    const plan = planDailyCombos({ combos, now, reservedToday, checkedAtByKey, pendingBaseTags, cooldown, maxTasks: budget.count });
    report.planned += plan.eligible.length;
    report.skippedBySpacing += plan.skipped.spacing;

    if (plan.notLaunched > 0) {
      report.limitedBy ??= budget.limitedBy;
      report.limited.push({ siteId: site.id, limitedBy: budget.limitedBy, notLaunched: plan.notLaunched });
      await logFailure(
        db,
        now,
        {
          siteId: site.id,
          tag: null,
          message: limitEventMessage(budget.limitedBy, plan.notLaunched, { optionCapUsd: settings.monthlyCapUsd, acceptedQuoteUsd: settings.acceptedQuoteUsd, globalCapUsd: spend.capUsd }),
          onDemand: false,
        },
        DAILY_LIMIT_EVENT_DEDUPE_MS,
      );
    }

    for (const batch of chunk(plan.selected, POST_BATCH)) {
      // 1. Réservation : l'unicité garantit « un par jour » ; une violation = déjà réservée, on saute.
      const mine: Reserved[] = [];
      let counted = false;
      try {
        for (const combo of batch) {
          try {
            await db.seoRankDailyTask.create({ data: { siteId: site.id, keywordId: combo.keywordId, device: combo.device, locationCode: combo.locationCode, day, month, costUsd: unitUsd } });
          } catch (err) {
            if (isUniqueViolation(err)) continue;
            throw err;
          }
          mine.push({ combo, tag: buildRankTag({ keywordId: combo.keywordId, device: combo.device, locationCode: combo.locationCode, weekStart: combo.weekStart, onDemand: true }) });
        }
        reservedPassUsd += mine.length * unitUsd;
        report.reserved += mine.length;
        counted = true;
        if (mine.length === 0) continue;
        // 2. Marqueurs `:od` AVANT l'envoi.
        await db.dataForSeoSpend.createMany({ data: mine.map((r) => ({ month, createdAt: now, service: PENDING_SERVICE, costUsd: 0, taskId: r.tag })) });
      } catch (err) {
        // Rien n'a été envoyé : on rend les lignes de ce paquet et on remonte l'erreur au worker.
        await releaseRows(db, day, mine).catch(() => undefined);
        if (counted) {
          reservedPassUsd -= mine.length * unitUsd;
          report.reserved -= mine.length;
        }
        throw err;
      }
      for (const r of mine) pendingBaseTags.add(baseRankTag(r.tag));

      const byTag = new Map(mine.map((r) => [r.tag, r]));
      const tasks: SerpTaskInput[] = mine.map((r) => ({
        keyword: r.combo.query,
        locationCode: r.combo.locationCode,
        languageCode: r.combo.languageCode,
        ...(r.combo.seDomain ? { seDomain: r.combo.seDomain } : {}),
        device: r.combo.device,
        depth: RANK_DEPTH,
        tag: r.tag,
      }));
      const released = new Set<string>();
      const uncertainTags = new Set<string>();
      const release = async (items: Reserved[]) => {
        const fresh = items.filter((r) => !released.has(r.tag));
        for (const r of fresh) released.add(r.tag);
        if (fresh.length > 0) {
          await releaseRows(db, day, fresh);
          reservedPassUsd -= fresh.length * unitUsd;
          for (const r of fresh) pendingBaseTags.delete(baseRankTag(r.tag));
        }
      };
      const limitGlobal = async (items: Reserved[]) => {
        report.state = "paused";
        report.limitedBy ??= "global";
        report.limited.push({ siteId: site.id, limitedBy: "global", notLaunched: items.length });
        await logFailure(db, now, { siteId: site.id, tag: null, message: limitEventMessage("global", items.length, { optionCapUsd: settings.monthlyCapUsd, acceptedQuoteUsd: settings.acceptedQuoteUsd, globalCapUsd: spend.capUsd }), onDemand: false }, DAILY_LIMIT_EVENT_DEDUPE_MS);
        halt = true;
      };

      try {
        const result = await client.serp.postTasks(tasks);
        const postedTags = new Set(result.posted.map((p) => p.tag).filter((t): t is string => Boolean(t)));
        for (const t of result.uncertain) if (t.tag) uncertainTags.add(t.tag);
        const rejected: Reserved[] = [];
        for (const f of result.failed) {
          const r = f.task.tag ? byTag.get(f.task.tag) : undefined;
          if (!r) continue;
          rejected.push(r);
          cooldown.set(baseRankTag(r.tag), now.getTime() + COOLDOWN_MS);
          await logFailure(db, now, { siteId: site.id, tag: r.tag, message: f.message, onDemand: true }, DEDUPE_TASK_FAILURE_MS);
        }
        await release(rejected);
        report.failed += rejected.length;
        const notPosted = result.notPosted.flatMap((t) => (t.tag && byTag.has(t.tag) ? [byTag.get(t.tag)!] : []));
        await release(notPosted);
        for (const r of mine) {
          if (!postedTags.has(r.tag) && !released.has(r.tag)) uncertainTags.add(r.tag);
        }
        for (const tag of [...uncertainTags]) {
          if (released.has(tag)) {
            uncertainTags.delete(tag);
            continue;
          }
          await logFailure(db, now, { siteId: site.id, tag, message: result.interruption?.message ?? UNCERTAIN_MESSAGE, onDemand: true }, DEDUPE_TASK_FAILURE_MS);
        }
        report.posted += [...postedTags].filter((t) => !released.has(t)).length;
        report.uncertain += uncertainTags.size;
        if (result.capReached) {
          await limitGlobal(notPosted);
        } else if (result.interruption) {
          report.error = result.interruption.message;
          halt = true;
        }
      } catch (err) {
        if (err instanceof DataForSeoCapReachedError) {
          await release(mine);
          await limitGlobal(mine);
        } else if (err instanceof DataForSeoApiError && !err.retryable) {
          await release(mine);
          report.failed += mine.length;
          report.error = err.message;
          await logFailure(db, now, { siteId: site.id, tag: null, message: err.message, onDemand: false }, DAILY_LIMIT_EVENT_DEDUPE_MS);
          halt = true;
        } else {
          // Création incertaine : on GARDE lignes et marqueurs (la tâche a pu être créée et facturée).
          report.uncertain += mine.length;
          report.error = err instanceof DataForSeoApiError ? err.message : SEND_INTERRUPTED_MESSAGE;
          await logFailure(db, now, { siteId: site.id, tag: null, message: report.error, onDemand: false }, DAILY_LIMIT_EVENT_DEDUPE_MS);
          halt = true;
        }
      }
      if (halt) break;
    }
  }

  // Nettoyage : relevés réservés de plus de 120 jours.
  const cutoffDay = utcDay(new Date(now.getTime() - DAILY_TASK_RETENTION_DAYS * DAY_MS));
  await db.seoRankDailyTask.deleteMany({ where: { day: { lt: cutoffDay } } });
  return report;
}
