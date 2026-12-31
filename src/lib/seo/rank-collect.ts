import type { PrismaClient } from "@/generated/prisma/client";
import { DataForSeoApiError, DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { isDataForSeoConfigured, type EnvLike } from "@/lib/dataforseo/config";
import { languageCodeFor } from "@/lib/dataforseo/locations";
import { getSpendStatus, monthKey } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import type { DataForSeoClient, SerpTaskInput } from "@/lib/dataforseo/client";
import {
  baseRankTag,
  buildRankData,
  expandCombinations,
  parseRankTag,
  rankKeyString,
  type PlanKeyword,
  type PlanSite,
  type PlannedTask,
} from "@/lib/seo/rank-collect-logic";
import { recordPaaQuestions } from "@/lib/seo/rank-paa";
import { enregistrerChangementPageMeilleurEffort } from "@/lib/seo/ranked-page-change";
import { creerCacheTop10, enregistrerTop10MeilleurEffort, preparerTop10 } from "@/lib/seo/serp-historique/enregistrement";
import { loadOpenWeeklyFailures, pruneRankEvents, recordRankEvent } from "@/lib/seo/rank-events";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { ON_DEMAND_TAG_SUFFIX, type FailureSource } from "@/lib/seo/rank-releve-types";
import { RANK_DEPTH, weekStartOf, type IsoDay, type SpendStatus } from "@/lib/seo/rank-types";

export { baseRankTag, buildRankTag, parseRankTag } from "@/lib/seo/rank-collect-logic";
export type { RankKey } from "@/lib/seo/rank-collect-logic";

/**
 * Collecte hebdomadaire des positions (DataForSEO, file standard, top 100, ordinateur + mobile).
 *
 * Protocole sans migration : l'état des tâches en cours est un MARQUEUR dans `DataForSeoSpend` (service « serp_pending »,
 * coût 0, `taskId` = étiquette du relevé). Un marqueur est écrit AVANT l'envoi d'un paquet et retiré quand le relevé est
 * écrit (ou la tâche refusée). Tant qu'un marqueur ou un relevé existe pour une combinaison, elle n'est pas replanifiée :
 * une tâche postée (donc facturée) n'est ni perdue ni payée deux fois. `SeoRankCheck` ne contient jamais de ligne « en attente ».
 */

/** Service des marqueurs « tâche en cours » dans DataForSeoSpend. */
export const PENDING_SERVICE = "serp_pending";
/** Un marqueur plus vieux est considéré perdu : la combinaison redevient planifiable. */
export const PENDING_MAX_AGE_MS = 24 * 3_600_000;
/** Après un refus individuel de DataForSEO, la combinaison n'est pas redemandée avant ce délai (dans ce processus). */
export const COOLDOWN_MS = 6 * 3_600_000;
export const DEFAULT_MAX_TASKS = 2000;
const POST_BATCH = 100;
const INGEST_MAX = 1000;
const INGEST_CONCURRENCY = 5;
const IN_CHUNK = 500;

/** Refroidissement par défaut du processus : étiquette -> fin du refroidissement (ms). */
const defaultCooldown = new Map<string, number>();

export interface CollectOptions {
  /** null = DataForSEO non configuré : rien n'est appelé. */
  client: DataForSeoClient | null;
  now?: Date;
  maxTasks?: number;
  prisma?: PrismaClient;
  /** Plafond mensuel (dollars) si différent de celui du client par défaut. */
  monthlyCapUsd?: number;
  /** Refroidissement des refus individuels (tests) ; défaut : mémoire du processus. */
  cooldown?: Map<string, number>;
}

export interface CollectReport {
  state: "not_configured" | "paused" | "ok";
  weekStart: IsoDay;
  ingested: number;
  ingestErrors: number;
  planned: number;
  posted: number;
  uncertain: number;
  failed: number;
  /** Mots-clés suivis dont le pays est inconnu (aucun lieu : non relevés). */
  skippedNoLocation: number;
  capReached: boolean;
  /** Message français, sans identifiant. */
  error?: string;
}

export const NOT_CONFIGURED_MESSAGE =
  "DataForSEO n'est pas configuré : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env, puis redémarrez le dashboard. Aucun relevé de position n'est lancé sans ces identifiants.";

async function defaultPrisma(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const INGEST_READ_MESSAGE = "Le résultat du relevé n'a pas pu être lu chez DataForSEO (réseau ou réponse illisible) : nouvelle tentative au prochain passage.";
const LIST_READ_MESSAGE = "La liste des relevés prêts n'a pas pu être lue chez DataForSEO.";
const SEND_INTERRUPTED_MESSAGE = "L'envoi des relevés a été interrompu : leur création est incertaine, ils seront retrouvés au prochain passage.";
const EXPIRED_MESSAGE = "Le relevé n'est pas revenu de DataForSEO au bout de 24 h ; il sera redemandé.";
const EXPIRED_ON_DEMAND_MESSAGE = "Le relevé à la demande n'est pas revenu de DataForSEO au bout de 24 h.";
const DEDUPE_WEEKLY_MS = 6 * 3_600_000;
const DEDUPE_ON_DEMAND_MS = 15 * 60_000;

/** Écrit un échec dans le journal ; une panne du journal ne doit jamais gêner la collecte. */
async function logFailure(
  db: PrismaClient,
  now: Date,
  f: { siteId: string | null; tag: string | null; source: FailureSource; message: string; onDemand: boolean },
  dedupeMs?: number,
): Promise<void> {
  try {
    await recordRankEvent(db, { type: "failure", at: now.toISOString(), ...f }, dedupeMs ? { dedupeMs } : undefined);
  } catch {
    // journal indisponible : sans conséquence sur les relevés
  }
}

async function deleteMarkers(db: PrismaClient, tags: string[]): Promise<void> {
  for (const part of chunk(tags, IN_CHUNK)) {
    if (part.length > 0) await db.dataForSeoSpend.deleteMany({ where: { service: PENDING_SERVICE, taskId: { in: part } } });
  }
}

// ─────────────────────────────────────────────────────────────
// 2. Ingestion
// ─────────────────────────────────────────────────────────────

async function ingest(db: PrismaClient, client: DataForSeoClient, report: CollectReport, now: Date): Promise<void> {
  let ready;
  try {
    ready = await client.serp.listReady();
  } catch (err) {
    report.ingestErrors++;
    report.error = err instanceof DataForSeoApiError ? err.message : LIST_READ_MESSAGE;
    await logFailure(db, now, { siteId: null, tag: null, source: "list", message: report.error, onDemand: false }, DEDUPE_WEEKLY_MS);
    return;
  }

  const ours = new Map<string, { id: string; tag: string }>();
  for (const r of ready) {
    if (r.tag && parseRankTag(r.tag)) ours.set(r.id, { id: r.id, tag: r.tag });
  }
  if (ours.size === 0) return;

  const known = new Set<string>();
  for (const part of chunk([...ours.keys()], IN_CHUNK)) {
    const rows = await db.seoRankCheck.findMany({ where: { taskId: { in: part } }, select: { taskId: true } });
    for (const row of rows) if (row.taskId) known.add(row.taskId);
  }
  // Tâche à la demande déjà écrite (arrêt entre l'écriture et le retrait du marqueur) : le marqueur n'a plus d'objet.
  await deleteMarkers(db, [...ours.values()].filter((t) => known.has(t.id) && t.tag.endsWith(ON_DEMAND_TAG_SUFFIX)).map((t) => t.tag));
  // Une seule tâche par combinaison et par tour (les doublons éventuels passent au tour suivant).
  const seenTags = new Set<string>();
  const todo: Array<{ id: string; tag: string }> = [];
  for (const t of ours.values()) {
    if (known.has(t.id) || seenTags.has(t.tag)) continue;
    seenTags.add(t.tag);
    todo.push(t);
    if (todo.length >= INGEST_MAX) break;
  }
  if (todo.length === 0) return;

  const keywordIds = [...new Set(todo.map((t) => parseRankTag(t.tag)!.keywordId))];
  const keywords = new Map<
    string,
    {
      id: string;
      query: string;
      siteDomain: string;
      locationCode: number | null;
      languageCode: string | null;
      tags: string;
      seoSite: { id: string; domain: string; scope: "DOMAIN" | "SUBDOMAIN" | "SUBFOLDER" | "URL"; scopeValue: string; country: string; language: string } | null;
    }
  >();
  for (const part of chunk(keywordIds, IN_CHUNK)) {
    const rows = await db.seoKeyword.findMany({
      where: { id: { in: part } },
      select: {
        id: true,
        query: true,
        siteDomain: true,
        locationCode: true,
        languageCode: true,
        tags: true,
        seoSite: { select: { id: true, domain: true, scope: true, scopeValue: true, country: true, language: true } },
      },
    });
    for (const row of rows) keywords.set(row.id, row);
  }

  const cacheTop10 = creerCacheTop10();
  let next = 0;
  async function worker(): Promise<void> {
    while (next < todo.length) {
      const task = todo[next++]!;
      const key = parseRankTag(task.tag)!;
      const keyword = keywords.get(key.keywordId);
      if (!keyword) {
        // Mot-clé supprimé : rien à écrire.
        await deleteMarkers(db, [task.tag]);
        continue;
      }
      // Le mot-clé existe mais son site a disparu (orphelin) : le relevé est déjà payé, on l'écrit avec siteId NULL (il revient
      // avec le mot-clé si le site est recréé, voir adoptOrphans). Portée = domaine mémorisé sur le mot-clé, lieu de la tâche.
      const site = keyword.seoSite ?? null;
      const rankSite = site ?? { domain: keyword.siteDomain, scope: "DOMAIN" as const, scopeValue: keyword.siteDomain };
      let parsed;
      try {
        parsed = await client.serp.getTask(task.id);
      } catch (err) {
        if (err instanceof DataForSeoApiError && err.code === "no_results") {
          // 40102 (« No Search Results ») non réessayable : on libère le marqueur pour ne pas boucler 24 h.
          await deleteMarkers(db, [task.tag]);
        }
        // La tâche reste prête chez DataForSEO si l'erreur est passagère : reprise au tour suivant (le marqueur est conservé).
        report.ingestErrors++;
        await logFailure(
          db,
          now,
          {
            siteId: site?.id ?? null,
            tag: task.tag,
            source: "ingest",
            message: err instanceof DataForSeoApiError ? err.message : INGEST_READ_MESSAGE,
            onDemand: key.onDemand === true,
          },
          key.onDemand ? DEDUPE_ON_DEMAND_MS : DEDUPE_WEEKLY_MS,
        );
        continue;
      }
      const place = site ? resolveKeywordPlace(keyword, site) : null;
      const fallbackLanguage = place?.languageCode ?? (keyword.languageCode?.trim().toLowerCase() || (site ? languageCodeFor(site.language) : "fr"));
      const { languageCode, ...rest } = buildRankData(parsed, rankSite, task.id, fallbackLanguage);
      // Top 10 Google : la position précédente est lue AVANT que l'écriture ci-dessous ne remplace la ligne de la semaine (jamais bloquant).
      const planTop10 = await preparerTop10(db, { cache: cacheTop10, site, keywordId: key.keywordId, tags: keyword.tags, device: key.device, locationCode: key.locationCode });
      await db.seoRankCheck.upsert({
        where: { keywordId_device_locationCode_weekStart: { keywordId: key.keywordId, device: key.device, locationCode: key.locationCode, weekStart: key.weekStart } },
        create: { siteId: site?.id ?? null, keywordId: key.keywordId, device: key.device, locationCode: key.locationCode, weekStart: key.weekStart, languageCode, ...rest },
        update: { siteId: site?.id ?? null, languageCode, ...rest },
      });
      // Changement de page classée (URL différente du relevé précédent) : daté ici, jamais bloquant (l'enveloppe ne lève pas).
      if (site) await enregistrerChangementPageMeilleurEffort(db, { siteId: site.id, keywordId: key.keywordId, device: key.device, locationCode: key.locationCode });
      // Top 10 Google de ce relevé, tiré de la réponse déjà payée : l'enveloppe ne lève jamais.
      await enregistrerTop10MeilleurEffort(db, planTop10, { parsed, own: { position: rest.position, url: rest.url } });
      // Questions « Autres questions posées » : bonus gratuit tiré du relevé déjà payé, jamais bloquant (pas pour un relevé orphelin).
      if (site && parsed.paaQuestions && parsed.paaQuestions.length > 0) {
        // Une écriture par question : les relevés bureau et mobile sont ingérés en parallèle et peuvent se heurter sur la
        // contrainte d'unicité ; une question en conflit ne doit pas faire perdre les suivantes.
        for (const question of parsed.paaQuestions) {
          try {
            await recordPaaQuestions(db, {
              siteId: site.id,
              keywordId: key.keywordId,
              keyword: keyword.query,
              locationCode: key.locationCode,
              languageCode,
              questions: [question],
              now,
            });
          } catch (err) {
            // table indisponible ou écriture refusée : le relevé de positions est déjà écrit
            console.error(`[rank-collect] question « Autres questions posées » non enregistrée (mot-clé ${key.keywordId}) :`, err instanceof Error ? err.message : err);
          }
        }
      }
      await deleteMarkers(db, [task.tag]);
      report.ingested++;
      if (key.onDemand) {
        try {
          await recordRankEvent(db, { type: "done", siteId: site?.id ?? null, at: now.toISOString(), tag: task.tag, checkedAt: parsed.checkedAt.toISOString() });
        } catch {
          // journal indisponible : le relevé est déjà écrit
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(INGEST_CONCURRENCY, todo.length) }, () => worker()));
}

// ─────────────────────────────────────────────────────────────
// 3. Nettoyage des marqueurs
// ─────────────────────────────────────────────────────────────

async function cleanupMarkers(db: PrismaClient, now: Date): Promise<void> {
  // (iii) Journal : purge au-delà de la durée de conservation.
  try {
    await pruneRankEvents(db, now);
  } catch {
    // sans conséquence
  }
  const cutoff = new Date(now.getTime() - PENDING_MAX_AGE_MS);
  const all = await db.dataForSeoSpend.findMany({ where: { service: PENDING_SERVICE }, select: { taskId: true, createdAt: true } });
  if (all.length === 0) return;

  // (i) Marqueurs périmés : un échec est journalisé avant de les retirer.
  const expiredKeys = all.flatMap((m) => {
    const key = m.taskId && m.createdAt < cutoff ? parseRankTag(m.taskId) : null;
    return key ? [{ tag: m.taskId!, key }] : [];
  });
  if (expiredKeys.length > 0) {
    const siteOf = new Map<string, string | null>();
    for (const part of chunk([...new Set(expiredKeys.map((e) => e.key.keywordId))], IN_CHUNK)) {
      const rows = await db.seoKeyword.findMany({ where: { id: { in: part } }, select: { id: true, seoSiteId: true } });
      for (const r of rows) siteOf.set(r.id, r.seoSiteId);
    }
    for (const e of expiredKeys) {
      const onDemand = e.key.onDemand === true;
      await logFailure(db, now, {
        siteId: siteOf.get(e.key.keywordId) ?? null,
        tag: e.tag,
        source: "expired",
        message: onDemand ? EXPIRED_ON_DEMAND_MESSAGE : EXPIRED_MESSAGE,
        onDemand,
      });
    }
  }
  await db.dataForSeoSpend.deleteMany({ where: { service: PENDING_SERVICE, createdAt: { lt: cutoff } } });

  const markers = all.filter((m) => m.createdAt >= cutoff);
  const malformed: string[] = [];
  const valid: Array<{ tag: string; key: NonNullable<ReturnType<typeof parseRankTag>> }> = [];
  for (const m of markers) {
    if (!m.taskId) continue;
    const key = parseRankTag(m.taskId);
    if (key) valid.push({ tag: m.taskId, key });
    else malformed.push(m.taskId);
  }
  const done = new Set<string>();
  const weeks = [...new Set(valid.map((v) => v.key.weekStart))];
  for (const part of chunk([...new Set(valid.map((v) => v.key.keywordId))], IN_CHUNK)) {
    const rows = await db.seoRankCheck.findMany({
      where: { keywordId: { in: part }, weekStart: { in: weeks } },
      select: { keywordId: true, device: true, locationCode: true, weekStart: true },
    });
    for (const r of rows) done.add(`${r.keywordId}|${r.device}|${r.locationCode}|${r.weekStart}`);
  }
  // (ii) Un marqueur à la demande n'est jamais retiré parce qu'une ligne de la semaine existe : seule l'ingestion ou l'âge le retire.
  const stale = valid.filter((v) => !v.key.onDemand && done.has(rankKeyString(v.key))).map((v) => v.tag);
  await deleteMarkers(db, [...stale, ...malformed]);
}

// ─────────────────────────────────────────────────────────────
// 5. Plan
// ─────────────────────────────────────────────────────────────

interface WeekPlan {
  /** Toutes les combinaisons attendues cette semaine (ordre stable). */
  expected: PlannedTask[];
  skippedNoLocation: number;
  /** Clés (rankKeyString) des combinaisons déjà relevées cette semaine. */
  collected: Set<string>;
  /** Étiquettes ayant un marqueur. */
  pendingTags: Set<string>;
}

async function loadWeekPlan(db: PrismaClient, weekStart: IsoDay, siteId?: string): Promise<WeekPlan> {
  const sites: PlanSite[] = await db.site.findMany({
    where: { archivedAt: null, syncRuns: { none: { attempts: 0 } }, ...(siteId ? { id: siteId } : {}) },
    select: { id: true, domain: true, country: true, language: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (sites.length === 0) return { expected: [], skippedNoLocation: 0, collected: new Set(), pendingTags: new Set() };
  const siteIds = sites.map((s) => s.id);
  const keywordRows = await db.seoKeyword.findMany({
    where: { status: "TRACKED", seoSiteId: { in: siteIds } },
    select: { id: true, query: true, seoSiteId: true, locationCode: true, languageCode: true, createdAt: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const keywords: PlanKeyword[] = keywordRows.flatMap((k) => (k.seoSiteId ? [{ ...k, seoSiteId: k.seoSiteId }] : []));
  const { tasks, skippedNoLocation } = expandCombinations(sites, keywords, weekStart);

  const collected = new Set<string>();
  const checks = await db.seoRankCheck.findMany({
    where: { weekStart, siteId: { in: siteIds } },
    select: { keywordId: true, device: true, locationCode: true },
  });
  for (const c of checks) collected.add(`${c.keywordId}|${c.device}|${c.locationCode}|${weekStart}`);

  const markers = await db.dataForSeoSpend.findMany({ where: { service: PENDING_SERVICE }, select: { taskId: true } });
  const pendingTags = new Set<string>();
  for (const m of markers) if (m.taskId) pendingTags.add(baseRankTag(m.taskId));
  return { expected: tasks, skippedNoLocation, collected, pendingTags };
}

// ─────────────────────────────────────────────────────────────
// collectRanks
// ─────────────────────────────────────────────────────────────

function toInput(t: PlannedTask): SerpTaskInput {
  return {
    keyword: t.query,
    locationCode: t.locationCode,
    languageCode: t.languageCode,
    ...(t.seDomain ? { seDomain: t.seDomain } : {}),
    device: t.device,
    depth: RANK_DEPTH,
    tag: t.tag,
  };
}

export async function collectRanks(opts: CollectOptions): Promise<CollectReport> {
  const now = opts.now ?? new Date();
  const weekStart = weekStartOf(now);
  const report: CollectReport = {
    state: "ok",
    weekStart,
    ingested: 0,
    ingestErrors: 0,
    planned: 0,
    posted: 0,
    uncertain: 0,
    failed: 0,
    skippedNoLocation: 0,
    capReached: false,
  };
  const client = opts.client;
  if (!client) {
    report.state = "not_configured";
    report.error = NOT_CONFIGURED_MESSAGE;
    return report;
  }
  const db = opts.prisma ?? (await defaultPrisma());
  const cooldown = opts.cooldown ?? defaultCooldown;
  const maxTasks = opts.maxTasks ?? DEFAULT_MAX_TASKS;

  // 2. Ingestion (gratuite, toujours faite)
  await ingest(db, client, report, now);

  // 3. Nettoyage
  await cleanupMarkers(db, now);

  // 4. Plafond mensuel
  const ledger = createPrismaSpendLedger(db as unknown as PrismaLike);
  const spend = await getSpendStatus({ ledger, capUsd: opts.monthlyCapUsd, now: () => now });
  if (spend.paused) {
    report.state = "paused";
    report.capReached = true;
    return report;
  }

  // 5. Plan
  const plan = await loadWeekPlan(db, weekStart);
  report.skippedNoLocation = plan.skippedNoLocation;
  for (const [tag, until] of cooldown) if (until <= now.getTime()) cooldown.delete(tag);
  const todo = plan.expected
    .filter((t) => !plan.collected.has(rankKeyString(t)) && !plan.pendingTags.has(t.tag) && !((cooldown.get(t.tag) ?? 0) > now.getTime()))
    .slice(0, Math.max(0, maxTasks));
  report.planned = todo.length;
  const siteOfTag = new Map(todo.map((t) => [t.tag, t.siteId]));

  // 6. Envoi par paquets de 100
  const month = monthKey(now);
  for (const batch of chunk(todo, POST_BATCH)) {
    const tags = batch.map((t) => t.tag);
    const batchSites = [...new Set(batch.map((t) => t.siteId))];
    const logBatchFailure = async (message: string) => {
      for (const siteId of batchSites) await logFailure(db, now, { siteId, tag: null, source: "post", message, onDemand: false }, DEDUPE_WEEKLY_MS);
    };
    await db.dataForSeoSpend.createMany({ data: tags.map((tag) => ({ month, createdAt: now, service: PENDING_SERVICE, costUsd: 0, taskId: tag })) });
    let result;
    try {
      result = await client.serp.postTasks(batch.map(toInput));
    } catch (err) {
      if (err instanceof DataForSeoCapReachedError) {
        await deleteMarkers(db, tags);
        report.state = "paused";
        report.capReached = true;
        break;
      }
      if (err instanceof DataForSeoApiError && !err.retryable) {
        await deleteMarkers(db, tags);
        report.error = err.message;
        await logBatchFailure(err.message);
        break;
      }
      // Création incertaine : on garde les marqueurs (la tâche a pu être créée et facturée).
      report.uncertain += batch.length;
      report.error = err instanceof DataForSeoApiError ? err.message : SEND_INTERRUPTED_MESSAGE;
      await logBatchFailure(report.error);
      break;
    }
    const release = [...result.notPosted, ...result.failed.map((f) => f.task)].map((t) => t.tag).filter((t): t is string => Boolean(t));
    await deleteMarkers(db, release);
    for (const f of result.failed) {
      if (f.task.tag) cooldown.set(f.task.tag, now.getTime() + COOLDOWN_MS);
      await logFailure(db, now, { siteId: (f.task.tag ? siteOfTag.get(f.task.tag) : undefined) ?? null, tag: f.task.tag ?? null, source: "post", message: f.message, onDemand: false }, DEDUPE_WEEKLY_MS);
    }
    report.posted += result.posted.length;
    report.uncertain += result.uncertain.length;
    report.failed += result.failed.length;
    if (result.capReached) {
      report.state = "paused";
      report.capReached = true;
      break;
    }
    if (result.interruption) {
      report.error = result.interruption.message;
      await logBatchFailure(result.interruption.message);
      break;
    }
  }
  return report;
}

/**
 * Ingestion des relevés prêts et nettoyage des marqueurs, SANS envoi ni plafond (gratuit) : sert au passage rapide des relevés à
 * la demande. Sans client : rien n'est appelé.
 */
export async function ingestPending(opts: { client: DataForSeoClient | null; prisma?: PrismaClient; now?: Date }): Promise<{ ingested: number; ingestErrors: number; error?: string }> {
  if (!opts.client) return { ingested: 0, ingestErrors: 0, error: NOT_CONFIGURED_MESSAGE };
  const now = opts.now ?? new Date();
  const db = opts.prisma ?? (await defaultPrisma());
  const report: CollectReport = {
    state: "ok",
    weekStart: weekStartOf(now),
    ingested: 0,
    ingestErrors: 0,
    planned: 0,
    posted: 0,
    uncertain: 0,
    failed: 0,
    skippedNoLocation: 0,
    capReached: false,
  };
  await ingest(db, opts.client, report, now);
  await cleanupMarkers(db, now);
  return { ingested: report.ingested, ingestErrors: report.ingestErrors, ...(report.error ? { error: report.error } : {}) };
}

/** Nombre de marqueurs « en cours » d'un relevé à la demande (étiquette finissant par `:od`, non périmés). */
export async function countOnDemandPending(db?: PrismaClient, now: Date = new Date()): Promise<number> {
  const client = db ?? (await defaultPrisma());
  return client.dataForSeoSpend.count({
    where: {
      service: PENDING_SERVICE,
      taskId: { endsWith: ON_DEMAND_TAG_SUFFIX },
      createdAt: { gte: new Date(now.getTime() - PENDING_MAX_AGE_MS) },
    },
  });
}

// ─────────────────────────────────────────────────────────────
// État de la collecte (lisible par le site web : base seulement)
// ─────────────────────────────────────────────────────────────

export type CollectionState = "not_configured" | "paused" | "no_keywords" | "collecting" | "up_to_date";

export interface CollectionStatus {
  configured: boolean;
  state: CollectionState;
  message: string;
  weekStart: IsoDay;
  spend: SpendStatus;
  expected: number;
  collected: number;
  pending: number;
  missing: number;
  skippedNoLocation: number;
  /** Date ISO du dernier relevé DataForSEO, ou null. */
  lastCheckedAt: string | null;
  /** Échec le plus récent du relevé hebdomadaire (24 h) dont le relevé n'a pas été refait depuis, ou null. */
  lastFailure: { at: string; message: string } | null;
}

export interface CollectionStatusOptions {
  siteId?: string;
  env?: EnvLike;
  now?: Date;
  prisma?: PrismaClient;
  monthlyCapUsd?: number;
}

export async function getCollectionStatus(opts: CollectionStatusOptions = {}): Promise<CollectionStatus> {
  const now = opts.now ?? new Date();
  const weekStart = weekStartOf(now);
  const db = opts.prisma ?? (await defaultPrisma());
  const configured = isDataForSeoConfigured(opts.env);
  const spend = await getSpendStatus({ ledger: createPrismaSpendLedger(db as unknown as PrismaLike), env: opts.env, capUsd: opts.monthlyCapUsd, now: () => now });
  const plan = await loadWeekPlan(db, weekStart, opts.siteId);

  let collected = 0;
  let pending = 0;
  for (const t of plan.expected) {
    if (plan.collected.has(rankKeyString(t))) collected++;
    else if (plan.pendingTags.has(t.tag)) pending++;
  }
  const expected = plan.expected.length;
  const missing = expected - collected - pending;
  const last = await db.seoRankCheck.aggregate({
    where: { source: "dataforseo", ...(opts.siteId ? { siteId: opts.siteId } : {}) },
    _max: { checkedAt: true },
  });
  const lastCheckedAt = last._max.checkedAt ? last._max.checkedAt.toISOString() : null;

  const failures = await loadOpenWeeklyFailures(db, { siteId: opts.siteId, now });
  const lastFailure = failures[0] ? { at: failures[0].at, message: failures[0].message } : null;

  let state: CollectionState;
  let message: string;
  if (!configured) {
    state = "not_configured";
    message = NOT_CONFIGURED_MESSAGE;
  } else if (expected === 0) {
    state = "no_keywords";
    message =
      plan.skippedNoLocation > 0
        ? `Aucun mot-clé ne peut être relevé : le pays est inconnu pour ${plan.skippedNoLocation} mot(s)-clé(s). Précisez un lieu dans les paramètres du site ou sur le mot-clé.`
        : "Aucun mot-clé suivi à relever cette semaine : ajoutez des mots-clés objectifs pour lancer le suivi des positions.";
  } else if (missing === 0 && pending === 0) {
    state = "up_to_date";
    message = `Les positions de la semaine sont à jour (${collected} relevé(s) sur ${expected}).`;
  } else if (spend.paused && missing > 0) {
    state = "paused";
    message = `Le plafond mensuel DataForSEO (${spend.capUsd} $) est atteint : ${missing} relevé(s) manquent et reprendront le mois prochain.`;
  } else {
    state = "collecting";
    message = lastFailure
      ? `Relevé en cours avec un échec : ${collected} position(s) collectée(s) sur ${expected}. Dernier échec : ${/[.!?…]$/.test(lastFailure.message) ? lastFailure.message : `${lastFailure.message}.`} Nouvelle tentative automatique.`
      : `Relevé en cours : ${collected} position(s) collectée(s) sur ${expected} cette semaine${pending > 0 ? `, ${pending} en attente de DataForSEO` : ""}. La suite arrive d'elle-même, vous n'avez rien à faire.`;
  }
  return { configured, state, message, weekStart, spend, expected, collected, pending, missing, skippedNoLocation: plan.skippedNoLocation, lastCheckedAt, lastFailure };
}
