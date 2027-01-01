import type { PrismaClient } from "@/generated/prisma/client";
import { DataForSeoApiError, DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { estimateSerpTasksCost, isDataForSeoConfigured, roundUsd, type EnvLike } from "@/lib/dataforseo/config";
import { languageCodeFor, seDomainForLocationCode } from "@/lib/dataforseo/locations";
import { getSpendStatus, monthKey } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import type { DataForSeoClient, SerpTaskInput } from "@/lib/dataforseo/client";
import { shiftDays } from "@/lib/seo/period";
import {
  baseRankTag,
  buildRankData,
  buildRankTag,
  classifySerpCheck,
  CONFIRM_BUDGET_RESERVE_USD,
  CONFIRM_MIN_DELAY_MS,
  CONFIRM_PREVIOUS_POSITION_MAX,
  confirmTier,
  expandCombinations,
  maxConfirmPerSiteWeek,
  parseRankTag,
  rankKeyString,
  SUSPECT_RECENT_WINDOW_DAYS,
  SUSPECT_TOP_POSITION_MAX,
  type BurstContext,
  type PlanKeyword,
  type PlanSite,
  type PlannedTask,
  type RankKey,
} from "@/lib/seo/rank-collect-logic";
import { recordPaaQuestions } from "@/lib/seo/rank-paa";
import { enregistrerChangementPageMeilleurEffort } from "@/lib/seo/ranked-page-change";
import { creerCacheTop10, enregistrerTop10MeilleurEffort, preparerTop10 } from "@/lib/seo/serp-historique/enregistrement";
import { loadOpenWeeklyFailures, pruneRankEvents, recordRankEvent } from "@/lib/seo/rank-events";
import { FULL_DEPTH_READ, isFullDepth, READABLE_CHECK } from "@/lib/seo/rank-measure";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { CONFIRM_TAG_SUFFIX, ON_DEMAND_TAG_SUFFIX, RANK_EVENT_RETENTION_DAYS, type FailureSource } from "@/lib/seo/rank-releve-types";
import { parseTags, RANK_DEPTH, weekStartOf, type IsoDay, type RankDevice, type SpendStatus } from "@/lib/seo/rank-types";

export {
  baseRankTag,
  buildRankTag,
  classifySerpCheck,
  CONFIRM_BUDGET_RESERVE_USD,
  CONFIRM_MAX_PER_SITE_WEEK,
  CONFIRM_MIN_DELAY_MS,
  CONFIRM_SITE_WEEK_RATIO,
  maxConfirmPerSiteWeek,
  ownUrlsInScope,
  parseRankTag,
} from "@/lib/seo/rank-collect-logic";
export type { RankKey } from "@/lib/seo/rank-collect-logic";

/**
 * Collecte hebdomadaire des positions (DataForSEO, file standard, top 100, ordinateur + mobile).
 *
 * Protocole : l'état des tâches en cours est un MARQUEUR dans `DataForSeoSpend` (service « serp_pending », coût 0, `taskId` = étiquette
 * du relevé). Un marqueur est écrit AVANT l'envoi d'un paquet et retiré dans la même transaction Prisma que l'écriture de `SeoRankCheck`
 * (ou au refus). Les relevés `SUSPECT` ou `ERREUR` éligibles sont persistés atomiquement avec `confirmStatus = "PENDING"` puis confirmés
 * une seule fois via `:cf` sous les 5 garde-fous de `scheduleConfirmations`.
 */

/** Service des marqueurs « tâche en cours » dans DataForSeoSpend. */
export const PENDING_SERVICE = "serp_pending";
/** Service des traces de tentatives `:cf` envoyées dans DataForSeoSpend (coût 0, empêche toute 2e confirmation même après redémarrage). */
export const CONFIRM_SENT_SERVICE = "serp_confirm_sent";
/**
 * Service des traces de relevés perdus (coût 0, `taskId` = « étiquette|cause », cause = tâche en échec ou marqueur périmé). Elles
 * bornent les relances (un relevé que DataForSEO ne rend jamais serait repayé chaque jour) et font ignorer une tâche en échec qui
 * reste dans la liste des relevés prêts.
 */
export const RELAUNCH_SERVICE = "serp_relaunch";
/** Relances d'une même combinaison et semaine après un échec annoncé par DataForSEO (40101, 40103). */
export const MAX_RELAUNCHES_AFTER_FAILURE = 1;
/** Relances au total quand le relevé n'est jamais revenu au bout de 24 h. */
export const MAX_RELAUNCHES_AFTER_EXPIRY = 2;
/** Un marqueur plus vieux est considéré perdu : la combinaison redevient planifiable (ou la confirmation passe EXPIRED). */
export const PENDING_MAX_AGE_MS = 24 * 3_600_000;
/** Après un refus individuel de DataForSEO, la combinaison n'est pas redemandée avant ce délai (dans ce processus). */
export const COOLDOWN_MS = 6 * 3_600_000;
export const DEFAULT_MAX_TASKS = 2000;
const DEFAULT_PRIORITY_TAG = "prioritaire";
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
  /** Confirmations `:cf` envoyées pendant ce passage. */
  confirmationsPosted?: number;
  /** Confirmations `:cf` passées `UNCONFIRMED_CAP` faute de quota hebdo site ou de réserve budgétaire (5 USD). */
  confirmationsCapped?: number;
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
const EXPIRED_CONFIRM_MESSAGE = "La confirmation du relevé n'est pas revenue de DataForSEO au bout de 24 h.";
const EXPIRED_GIVEN_UP_MESSAGE = "Le relevé n'est pas revenu de DataForSEO malgré plusieurs demandes : il ne sera plus redemandé cette semaine.";
const RELAUNCHED_SUFFIX = " Il est redemandé une seule fois.";
const GIVEN_UP_SUFFIX = " Il ne sera pas redemandé cette semaine.";
const WRITE_FAILED_MESSAGE = "Le résultat du relevé n'a pas pu être enregistré (base occupée).";
const LOST_WRITE_FAILED_MESSAGE = "Le relevé n'est pas revenu de DataForSEO et son échec n'a pas pu être enregistré : nouvel essai au prochain passage.";
const UNREADABLE_MESSAGE = "La page de résultats reçue est illisible : la position n'est pas mise à jour.";
const DROP_KEPT_MESSAGE = "Chute à vérifier au prochain relevé hebdomadaire ; la position de la semaine est conservée.";
const ON_DEMAND_RETRY_SUFFIX = " Il peut être redemandé.";
const KEPT_MESSAGE = "La page de résultats reçue est incomplète : la position déjà relevée cette semaine est conservée.";
/** Une confirmation de faible priorité attend la fin du relevé hebdomadaire du site, au plus ce délai. */
const LOW_TIER_WAIT_MS = 6 * 3_600_000;
const LOW_TIER = 4;
const WRITE_ATTEMPTS = 3;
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

async function deleteMarkers(db: PrismaClient, tags: string[], service: string = PENDING_SERVICE): Promise<void> {
  for (const part of chunk(tags, IN_CHUNK)) {
    if (part.length > 0) await db.dataForSeoSpend.deleteMany({ where: { service, taskId: { in: part } } });
  }
}

/** Base occupée par l'autre processus (site web ou worker) : l'écriture peut être rejouée telle quelle. */
function isBusyError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === "P1008" || code === "P2028" || code === "P2034") return true;
  return err instanceof Error && /SQLITE_BUSY|database is locked|timed out/i.test(err.message);
}

/** Rejoue une écriture refusée parce que la base est occupée : le résultat, déjà payé et lu, reste en mémoire. */
async function retryWhenBusy<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= WRITE_ATTEMPTS || !isBusyError(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}

const uniqueKeyOf = (key: RankKey) => ({
  keywordId_device_locationCode_weekStart: { keywordId: key.keywordId, device: key.device, locationCode: key.locationCode, weekStart: key.weekStart },
});

/** Relevés qui disent vraiment où était le site : un rang, ou une absence dans une page lue en entier (ou de profondeur inconnue). */
const MEASURED_ROW = { OR: [{ position: { not: null } }, { depthRead: null }, { depthRead: { gte: FULL_DEPTH_READ } }] };

interface LostTask {
  key: RankKey;
  siteId: string | null;
  languageCode: string;
  /** Ce qui identifie l'échec : le même n'est compté qu'une fois. */
  cause: string;
  maxRelaunches: number;
}

/**
 * Relevé HEBDOMADAIRE perdu chez DataForSEO : il est redemandé tant que le nombre de relances le permet, puis noté `ERREUR` pour ne
 * plus être repayé de la semaine. Une ligne déjà présente n'est jamais modifiée.
 */
async function relaunchOrGiveUp(db: PrismaClient, now: Date, lost: LostTask): Promise<"relaunched" | "given_up" | "known"> {
  const { key } = lost;
  const tag = buildRankTag({ keywordId: key.keywordId, device: key.device, locationCode: key.locationCode, weekStart: key.weekStart });
  const trace = failureTrace(tag, lost.cause);
  return retryWhenBusy(() =>
    db.$transaction(async (tx) => {
      const traces = await tx.dataForSeoSpend.findMany({ where: { service: RELAUNCH_SERVICE, taskId: { startsWith: `${tag}|` } }, select: { taskId: true } });
      if (traces.some((t) => t.taskId === trace)) return "known";
      await tx.dataForSeoSpend.deleteMany({ where: { service: PENDING_SERVICE, taskId: tag } });
      await tx.dataForSeoSpend.create({ data: { month: monthKey(now), createdAt: now, service: RELAUNCH_SERVICE, costUsd: 0, taskId: trace } });
      if (traces.length < lost.maxRelaunches) return "relaunched";
      const existing = await tx.seoRankCheck.findUnique({ where: uniqueKeyOf(key), select: { id: true } });
      if (!existing) {
        const previous = await tx.seoRankCheck.findFirst({
          where: {
            keywordId: key.keywordId,
            device: key.device,
            locationCode: key.locationCode,
            weekStart: { lt: key.weekStart, gte: shiftDays(key.weekStart, -SUSPECT_RECENT_WINDOW_DAYS) },
            status: "OK",
            ...MEASURED_ROW,
          },
          orderBy: { weekStart: "desc" },
          select: { position: true },
        });
        const wasRanked = previous?.position != null && previous.position <= SUSPECT_TOP_POSITION_MAX;
        await tx.seoRankCheck.create({
          data: {
            keywordId: key.keywordId,
            device: key.device,
            locationCode: key.locationCode,
            weekStart: key.weekStart,
            siteId: lost.siteId,
            languageCode: lost.languageCode,
            checkedAt: now,
            status: "ERREUR",
            statusReason: "task_failed",
            confirmStatus: wasRanked ? "PENDING" : "NONE",
          },
        });
      }
      return "given_up";
    }),
  );
}

/** Trace laissée par une tâche DataForSEO en échec : la même tâche n'est plus relue, même si elle reste dans la liste des relevés prêts. */
const failureTrace = (tag: string, cause: string) => `${tag}|${cause}`;

/** Relevé à la demande ou `:cf` en échec chez DataForSEO : marqueur libéré, attente close, tâche tracée. */
async function releaseFailedTask(db: PrismaClient, now: Date, task: { id: string; tag: string }, key: RankKey): Promise<void> {
  await retryWhenBusy(() =>
    db.$transaction(async (tx) => {
      await tx.dataForSeoSpend.deleteMany({ where: { service: PENDING_SERVICE, taskId: task.tag } });
      await tx.dataForSeoSpend.create({ data: { month: monthKey(now), createdAt: now, service: RELAUNCH_SERVICE, costUsd: 0, taskId: failureTrace(task.tag, task.id) } });
      if (key.confirm) await expireConfirmation(tx, key);
    }),
  );
}

/** Confirmation `:cf` sans résultat exploitable : la ligne garde tout ce qu'elle dit, seule l'attente prend fin. */
function expireConfirmation(db: Pick<PrismaClient, "seoRankCheck">, key: RankKey) {
  return db.seoRankCheck.updateMany({
    where: { keywordId: key.keywordId, device: key.device, locationCode: key.locationCode, weekStart: key.weekStart, confirmStatus: "PENDING" },
    data: { confirmStatus: "EXPIRED" },
  });
}

// ─────────────────────────────────────────────────────────────
// 2. Ingestion (transaction atomique & écriture non destructive)
// ─────────────────────────────────────────────────────────────

/**
 * Écrit les relevés prêts. Renvoie les étiquettes prêtes chez DataForSEO à ce passage (lues ou non : elles ne sont pas perdues), ou
 * `null` si la liste n'a pas pu être lue : on ignore alors tout du sort des relevés en cours.
 */
async function ingest(db: PrismaClient, client: DataForSeoClient, report: CollectReport, now: Date): Promise<ReadonlySet<string> | null> {
  let ready;
  try {
    ready = await client.serp.listReady();
  } catch (err) {
    report.ingestErrors++;
    report.error = err instanceof DataForSeoApiError ? err.message : LIST_READ_MESSAGE;
    await logFailure(db, now, { siteId: null, tag: null, source: "list", message: report.error, onDemand: false }, DEDUPE_WEEKLY_MS);
    return null;
  }

  const ours = new Map<string, { id: string; tag: string }>();
  for (const r of ready) {
    if (r.tag && parseRankTag(r.tag)) ours.set(r.id, { id: r.id, tag: r.tag });
  }
  if (ours.size === 0) return new Set();

  // Une tâche en échec déjà traitée peut rester dans la liste : elle masquerait sa relance, qui porte la même étiquette.
  for (const part of chunk([...ours.values()], IN_CHUNK)) {
    const traces = await db.dataForSeoSpend.findMany({
      where: { service: RELAUNCH_SERVICE, taskId: { in: part.map((t) => failureTrace(t.tag, t.id)) } },
      select: { taskId: true },
    });
    const handled = new Set(traces.map((t) => t.taskId));
    for (const t of part) if (handled.has(failureTrace(t.tag, t.id))) ours.delete(t.id);
  }

  const known = new Set<string>();
  for (const part of chunk([...ours.keys()], IN_CHUNK)) {
    const rows = await db.seoRankCheck.findMany({ where: { taskId: { in: part } }, select: { taskId: true } });
    for (const row of rows) if (row.taskId) known.add(row.taskId);
  }
  // Tâche à la demande ou de confirmation déjà écrite (arrêt entre l'écriture et le retrait du marqueur) : le marqueur n'a plus d'objet.
  await deleteMarkers(
    db,
    [...ours.values()]
      .filter((t) => known.has(t.id) && (t.tag.endsWith(ON_DEMAND_TAG_SUFFIX) || t.tag.endsWith(CONFIRM_TAG_SUFFIX)))
      .map((t) => t.tag),
  );
  // Une seule tâche par combinaison et par tour (les doublons éventuels passent au tour suivant).
  const seenTags = new Set<string>();
  const todo: Array<{ id: string; tag: string }> = [];
  for (const t of ours.values()) {
    if (known.has(t.id) || seenTags.has(t.tag)) continue;
    seenTags.add(t.tag);
    todo.push(t);
    if (todo.length >= INGEST_MAX) break;
  }
  // Un relevé à la demande lu sans succès depuis plus de 24 h est dit en échec : son demandeur attend une réponse.
  const attempted = new Set(todo.map((t) => t.id));
  const stillReady = new Set([...ours.values()].filter((t) => !known.has(t.id) && !(t.tag.endsWith(ON_DEMAND_TAG_SUFFIX) && attempted.has(t.id))).map((t) => t.tag));
  if (todo.length === 0) return stillReady;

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

  const priorityTagCache = new Map<string, Promise<string>>();
  function getPriorityTag(siteId: string): Promise<string> {
    let p = priorityTagCache.get(siteId);
    if (!p) {
      p = db.seoSiteAlertSettings
        .findUnique({ where: { siteId }, select: { priorityTag: true } })
        .then((row) => row?.priorityTag?.trim().toLowerCase() || DEFAULT_PRIORITY_TAG)
        .catch(() => DEFAULT_PRIORITY_TAG);
      priorityTagCache.set(siteId, p);
    }
    return p;
  }

  // Les lectures réseau `getTask` sont parallèles (INGEST_CONCURRENCY), les écritures SQLite atomiques sont sérialisées :
  // évite toute contention SQLite et garantit la cohérence de la détection d'effet « salve » dans le même lot.
  let writeChain: Promise<unknown> = Promise.resolve();
  function serializeWrite<T>(fn: () => Promise<T>): Promise<T> {
    const run = writeChain.then(fn, fn);
    writeChain = run.catch(() => undefined);
    return run;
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
      const place = site ? resolveKeywordPlace(keyword, site) : null;
      const fallbackLanguage = place?.languageCode ?? (keyword.languageCode?.trim().toLowerCase() || (site ? languageCodeFor(site.language) : "fr"));
      const logTaskFailure = (message: string, source: FailureSource = "ingest") =>
        logFailure(
          db,
          now,
          { siteId: site?.id ?? null, tag: task.tag, source, message, onDemand: key.onDemand === true },
          key.onDemand ? DEDUPE_ON_DEMAND_MS : DEDUPE_WEEKLY_MS,
        );
      let parsed;
      try {
        parsed = await client.serp.getTask(task.id);
      } catch (err) {
        report.ingestErrors++;
        const code = err instanceof DataForSeoApiError ? err.code : null;
        let message = err instanceof DataForSeoApiError ? err.message : INGEST_READ_MESSAGE;
        // Échec annoncé par DataForSEO (40101, 40103) ou tâche inconnue ou expirée (40400, 40401, 40403) : attendre 24 h ne sert à rien.
        const announced = err instanceof DataForSeoApiError && err.apiCode !== null;
        if (announced && (code === "engine_error" || code === "task_failed" || code === "not_found")) {
          try {
            if (key.confirm || key.onDemand) {
              await releaseFailedTask(db, now, task, key);
              if (key.onDemand) {
                await logTaskFailure(message + ON_DEMAND_RETRY_SUFFIX, "task");
                continue;
              }
            } else {
              const outcome = await relaunchOrGiveUp(db, now, {
                key,
                siteId: site?.id ?? null,
                languageCode: fallbackLanguage,
                cause: task.id,
                maxRelaunches: code === "not_found" ? 0 : MAX_RELAUNCHES_AFTER_FAILURE,
              });
              if (outcome === "known") continue;
              message += outcome === "relaunched" ? RELAUNCHED_SUFFIX : GIVEN_UP_SUFFIX;
            }
          } catch (writeErr) {
            console.error(`[rank-collect] échec de relevé non enregistré (mot-clé ${key.keywordId}) :`, writeErr instanceof Error ? writeErr.message : writeErr);
          }
        }
        // Autre erreur : la tâche reste prête chez DataForSEO si elle est passagère, reprise au tour suivant (le marqueur est conservé).
        await logTaskFailure(message);
        continue;
      }
      const { languageCode, ...rest } = buildRankData(parsed, rankSite, task.id, fallbackLanguage);
      const priorityTag = site ? await getPriorityTag(site.id) : DEFAULT_PRIORITY_TAG;
      const isPriority = parseTags(keyword.tags).includes(priorityTag);

      // Top 10 Google : la position précédente est lue AVANT que l'écriture ci-dessous ne remplace la ligne de la semaine (jamais bloquant).
      const planTop10 = await preparerTop10(db, { cache: cacheTop10, site, keywordId: key.keywordId, tags: keyword.tags, device: key.device, locationCode: key.locationCode });

      const write = () =>
        db.$transaction(async (tx) => {
          // Première instruction = une écriture : SQLite réserve la base tout de suite (et attend son tour) au lieu d'échouer au moment
          // d'écrire parce que l'autre processus a écrit entre-temps. Le marqueur part donc dans la même transaction que le relevé.
          await tx.dataForSeoSpend.deleteMany({ where: { service: PENDING_SERVICE, taskId: task.tag } });
          const existing = await tx.seoRankCheck.findUnique({
            where: {
              keywordId_device_locationCode_weekStart: {
                keywordId: key.keywordId,
                device: key.device,
                locationCode: key.locationCode,
                weekStart: key.weekStart,
              },
            },
            select: { id: true, status: true, position: true, checkedAt: true, weekStart: true, confirmStatus: true, depthRead: true },
          });

          // Absence déjà mesurée cette semaine : un nouveau relevé sans rang la répète, ce n'est pas une nouvelle chute.
          const knownAbsence = existing?.status === "OK" && existing.position === null && isFullDepth(existing.depthRead);
          let previousOk: { position: number | null; checkedAt: Date | null; weekStart: IsoDay } | null = null;
          if (!key.confirm && existing && existing.status === "OK" && (existing.position !== null || knownAbsence)) {
            previousOk = { position: existing.position, checkedAt: existing.checkedAt, weekStart: existing.weekStart };
          } else {
            const prev = await tx.seoRankCheck.findFirst({
              where: {
                keywordId: key.keywordId,
                device: key.device,
                locationCode: key.locationCode,
                weekStart: { lt: key.weekStart },
                status: "OK",
                // Une page tronquée n'efface pas le dernier rang connu.
                ...MEASURED_ROW,
              },
              orderBy: { weekStart: "desc" },
              select: { position: true, checkedAt: true, weekStart: true },
            });
            if (prev) previousOk = prev;
          }

          let burst: BurstContext | null = null;
          let siblingOkNullIds: number[] = [];
          if (!key.confirm && !knownAbsence && rest.position === null && site) {
            const minPrevWeek = shiftDays(key.weekStart, -SUSPECT_RECENT_WINDOW_DAYS);
            const prevWeekAgg = await tx.seoRankCheck.aggregate({
              where: {
                siteId: site.id,
                device: key.device,
                weekStart: { lt: key.weekStart, gte: minPrevWeek },
                status: "OK",
                position: { not: null },
              },
              _max: { weekStart: true },
            });
            const prevWeek = prevWeekAgg._max.weekStart;
            if (prevWeek) {
              const prevRanked = await tx.seoRankCheck.findMany({
                where: {
                  siteId: site.id,
                  device: key.device,
                  weekStart: prevWeek,
                  status: "OK",
                  position: { not: null },
                },
                select: { keywordId: true, position: true },
              });
              const prevRankedIds = [...new Set(prevRanked.map((r) => r.keywordId))];
              if (prevRankedIds.length > 0 && prevRankedIds.includes(key.keywordId)) {
                const currentNulls = await tx.seoRankCheck.findMany({
                  where: {
                    siteId: site.id,
                    device: key.device,
                    weekStart: key.weekStart,
                    keywordId: { in: prevRankedIds },
                    position: null,
                    ...READABLE_CHECK,
                  },
                  select: { id: true, keywordId: true, status: true, confirmStatus: true, depthRead: true },
                });
                const previousBest = new Map<string, number>();
                for (const r of prevRanked) if (r.position !== null) previousBest.set(r.keywordId, Math.min(r.position, previousBest.get(r.keywordId) ?? r.position));
                // Une absence non mesurée (page tronquée avant l'ancien rang) n'est pas une chute : elle ne fait pas une « salve ».
                const dropped = currentNulls.filter((r) => isFullDepth(r.depthRead) || (previousBest.get(r.keywordId) ?? Infinity) <= r.depthRead!);
                const nullKeywordIds = new Set(dropped.map((r) => r.keywordId));
                nullKeywordIds.add(key.keywordId);
                burst = {
                  droppedToNullCount: nullKeywordIds.size,
                  previousRankedCount: prevRankedIds.length,
                };
                siblingOkNullIds = dropped
                  .filter(
                    (r) =>
                      r.keywordId !== key.keywordId &&
                      r.status === "OK" &&
                      r.confirmStatus === "NONE" &&
                      (previousBest.get(r.keywordId) ?? Infinity) <= CONFIRM_PREVIOUS_POSITION_MAX,
                  )
                  .map((r) => r.id);
              }
            }
          }

          // Un relevé à la demande fait après un relevé `SUSPECT` en est la confirmation : il évite de payer un `:cf` de plus.
          const confirming =
            key.confirm === true ||
            (key.onDemand === true && existing?.status === "SUSPECT" && parsed.checkedAt.getTime() - existing.checkedAt.getTime() >= CONFIRM_MIN_DELAY_MS);
          const classification = classifySerpCheck({
            parsed,
            position: rest.position,
            url: rest.url,
            previousOk,
            now,
            isPriority,
            burst,
            isConfirmation: confirming,
          });

          // Non-écrasement : ce qui est déjà mesuré cette semaine n'est jamais remplacé par une page illisible, par une page tronquée
          // qui ne dit rien de plus, ni par une chute non confirmée, même quand le relevé a été demandé exprès.
          const keepExisting =
            existing !== null &&
            existing.status !== "ERREUR" &&
            (classification.status === "ERREUR" ||
              // `:cf` revenu en retard : la ligne a été mesurée entre-temps par un relevé plus récent.
              (key.confirm === true && existing.status === "OK") ||
              (classification.statusReason === "truncated_serp" &&
                (confirming || (classification.status === "OK" && (existing.position !== null || (existing.depthRead ?? 100) >= (rest.depthRead ?? 0))))) ||
              (classification.status === "SUSPECT" && existing.status === "OK"));
          const dropKept = keepExisting && classification.status === "SUSPECT" && existing.status === "OK";
          let didWrite = false;
          if (keepExisting) {
            if (key.confirm) await expireConfirmation(tx, key);
          } else {
            const payload = {
              siteId: site?.id ?? null,
              languageCode,
              ...rest,
              status: classification.status,
              statusReason: classification.statusReason,
              organicCount: classification.organicCount,
              confirmStatus: classification.confirmStatus,
              confirmedAt: classification.confirmedAt,
            };
            await tx.seoRankCheck.upsert({
              where: {
                keywordId_device_locationCode_weekStart: {
                  keywordId: key.keywordId,
                  device: key.device,
                  locationCode: key.locationCode,
                  weekStart: key.weekStart,
                },
              },
              create: {
                keywordId: key.keywordId,
                device: key.device,
                locationCode: key.locationCode,
                weekStart: key.weekStart,
                ...payload,
              },
              update: payload,
            });
            didWrite = true;
            if (!key.confirm && classification.statusReason === "burst_drop" && siblingOkNullIds.length > 0) {
              await tx.seoRankCheck.updateMany({
                where: { id: { in: siblingOkNullIds }, status: "OK", confirmStatus: "NONE" },
                data: { status: "SUSPECT", statusReason: "burst_drop", confirmStatus: "PENDING" },
              });
            }
          }
          return { written: didWrite, cls: classification, dropKept };
        });
      let outcome: Awaited<ReturnType<typeof write>>;
      try {
        outcome = await serializeWrite(() => retryWhenBusy(write));
      } catch (err) {
        // Un relevé non enregistré n'arrête pas les autres. Le marqueur est conservé (rien n'a été écrit).
        console.error(`[rank-collect] relevé non enregistré (mot-clé ${key.keywordId}) :`, err instanceof Error ? err.message : err);
        report.ingestErrors++;
        await logTaskFailure(WRITE_FAILED_MESSAGE);
        continue;
      }
      const { written, cls, dropKept } = outcome;

      // Changement de page classée (URL différente du relevé précédent) : daté ici pour les relevés OK seulement, jamais bloquant.
      if (site && written && cls.status === "OK" && cls.statusReason !== "truncated_serp") {
        await enregistrerChangementPageMeilleurEffort(db, { siteId: site.id, keywordId: key.keywordId, device: key.device, locationCode: key.locationCode });
      }
      // Top 10 Google de ce relevé, tiré de la réponse déjà payée : l'enveloppe ne lève jamais.
      if (written && cls.status !== "ERREUR") {
        await enregistrerTop10MeilleurEffort(db, planTop10, { parsed, own: { position: rest.position, url: rest.url } });
      }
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
      report.ingested++;
      if (key.onDemand && !dropKept && (!written || cls.status === "ERREUR")) {
        // Payé mais sans effet sur la position : dit comme un échec, jamais comme un relevé réussi.
        await logFailure(db, now, { siteId: site?.id ?? null, tag: task.tag, source: "ingest", message: cls.status === "ERREUR" ? UNREADABLE_MESSAGE : KEPT_MESSAGE, onDemand: true });
      } else if (key.onDemand) {
        try {
          await recordRankEvent(db, { type: "done", siteId: site?.id ?? null, at: now.toISOString(), tag: task.tag, checkedAt: parsed.checkedAt.toISOString(), ...(dropKept ? { message: DROP_KEPT_MESSAGE } : {}) });
        } catch {
          // journal indisponible : le relevé est déjà écrit
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(INGEST_CONCURRENCY, todo.length) }, () => worker()));
  return stillReady;
}

// ─────────────────────────────────────────────────────────────
// 3. Nettoyage des marqueurs
// ─────────────────────────────────────────────────────────────

/**
 * Attentes de confirmation qui n'aboutiront plus : relevé d'une semaine passée, ou de plus de 24 h, sans `:cf` en vol. Elles passent
 * `EXPIRED` ; sans cela une ligne resterait « en attente » pour toujours et sortirait de l'historique des alertes.
 */
async function expireStaleConfirmations(db: PrismaClient, now: Date, inFlight: ReadonlySet<string>): Promise<void> {
  const rows = await db.seoRankCheck.findMany({
    where: { confirmStatus: "PENDING", OR: [{ weekStart: { lt: weekStartOf(now) } }, { checkedAt: { lt: new Date(now.getTime() - PENDING_MAX_AGE_MS) } }] },
    select: { id: true, keywordId: true, device: true, locationCode: true, weekStart: true },
  });
  const ids = rows
    .filter((r) => !inFlight.has(buildRankTag({ keywordId: r.keywordId, device: r.device as RankDevice, locationCode: r.locationCode, weekStart: r.weekStart, confirm: true })))
    .map((r) => r.id);
  for (const part of chunk(ids, IN_CHUNK)) {
    await db.seoRankCheck.updateMany({ where: { id: { in: part }, confirmStatus: "PENDING" }, data: { confirmStatus: "EXPIRED" } });
  }
}

/** `stillReady` : réponse de `ingest` au même passage. Un relevé encore prêt, ou dont on ignore le sort (liste illisible), n'est pas perdu. */
async function cleanupMarkers(db: PrismaClient, now: Date, stillReady: ReadonlySet<string> | null): Promise<void> {
  // (iii) Journal et traces de confirmation : purge au-delà de la durée de conservation.
  try {
    await pruneRankEvents(db, now);
    await db.dataForSeoSpend.deleteMany({
      where: {
        service: { in: [CONFIRM_SENT_SERVICE, RELAUNCH_SERVICE] },
        createdAt: { lt: new Date(now.getTime() - RANK_EVENT_RETENTION_DAYS * 86_400_000) },
      },
    });
  } catch {
    // sans conséquence
  }
  const cutoff = new Date(now.getTime() - PENDING_MAX_AGE_MS);
  const all = await db.dataForSeoSpend.findMany({ where: { service: PENDING_SERVICE }, select: { id: true, taskId: true, createdAt: true } });
  const isLost = (m: { taskId: string | null; createdAt: Date }) => m.createdAt < cutoff && stillReady !== null && !(m.taskId !== null && stillReady.has(m.taskId));
  await expireStaleConfirmations(db, now, new Set(all.flatMap((m) => (m.taskId?.endsWith(CONFIRM_TAG_SUFFIX) && !isLost(m) ? [m.taskId] : []))));
  if (all.length === 0) return;

  // (i) Marqueurs périmés : échec journalisé ; pour `:cf`, la ligne SeoRankCheck passe de PENDING à EXPIRED (jamais CONFIRMED).
  const expiredKeys = all.flatMap((m) => {
    const key = m.taskId && isLost(m) ? parseRankTag(m.taskId) : null;
    return key ? [{ id: m.id, tag: m.taskId!, key, postedAt: m.createdAt }] : [];
  });
  /** Marqueurs dont l'échec n'a pas pu être enregistré : gardés, donc ni redemandés ni repayés, et repris au passage suivant. */
  const kept = new Set<number>();
  if (expiredKeys.length > 0) {
    const siteOf = new Map<string, string | null>();
    const languageOf = new Map<string, string | null>();
    for (const part of chunk([...new Set(expiredKeys.map((e) => e.key.keywordId))], IN_CHUNK)) {
      const rows = await db.seoKeyword.findMany({ where: { id: { in: part } }, select: { id: true, seoSiteId: true, languageCode: true } });
      for (const r of rows) {
        siteOf.set(r.id, r.seoSiteId);
        languageOf.set(r.id, r.languageCode);
      }
    }
    for (const e of expiredKeys) {
      const onDemand = e.key.onDemand === true;
      let givenUp = false;
      try {
        if (e.key.confirm) await expireConfirmation(db, e.key);
        else if (!onDemand && siteOf.has(e.key.keywordId)) {
          const outcome = await relaunchOrGiveUp(db, now, {
            key: e.key,
            siteId: siteOf.get(e.key.keywordId) ?? null,
            languageCode: languageOf.get(e.key.keywordId)?.trim().toLowerCase() || "fr",
            cause: `expire-${e.postedAt.getTime()}`,
            maxRelaunches: MAX_RELAUNCHES_AFTER_EXPIRY,
          });
          givenUp = outcome === "given_up";
        }
      } catch (err) {
        // Une ligne impossible à écrire ne bloque ni les autres mots-clés ni les autres sites.
        console.error(`[rank-collect] relevé perdu non enregistré (mot-clé ${e.key.keywordId}) :`, err instanceof Error ? err.message : err);
        kept.add(e.id);
        await logFailure(db, now, { siteId: siteOf.get(e.key.keywordId) ?? null, tag: e.tag, source: "expired", message: LOST_WRITE_FAILED_MESSAGE, onDemand }, DEDUPE_WEEKLY_MS);
        continue;
      }
      await logFailure(db, now, {
        siteId: siteOf.get(e.key.keywordId) ?? null,
        tag: e.tag,
        source: "expired",
        message: e.key.confirm ? EXPIRED_CONFIRM_MESSAGE : onDemand ? EXPIRED_ON_DEMAND_MESSAGE : givenUp ? EXPIRED_GIVEN_UP_MESSAGE : EXPIRED_MESSAGE,
        onDemand,
      });
    }
  }
  for (const part of chunk(all.filter((m) => isLost(m) && !kept.has(m.id)).map((m) => m.id), IN_CHUNK)) {
    await db.dataForSeoSpend.deleteMany({ where: { id: { in: part } } });
  }

  const markers = all.filter((m) => !isLost(m));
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
  // (ii) Un marqueur à la demande (:od) ou de confirmation (:cf) n'est jamais retiré parce qu'une ligne de la semaine existe : seule l'ingestion ou l'âge le retire.
  const stale = valid.filter((v) => !v.key.onDemand && !v.key.confirm && done.has(rankKeyString(v.key))).map((v) => v.tag);
  await deleteMarkers(db, [...stale, ...malformed]);
}

// ─────────────────────────────────────────────────────────────
// 4. Planification des confirmations automatiques bornées (`:cf`)
// ─────────────────────────────────────────────────────────────

export interface ScheduleConfirmationsOptions {
  db: PrismaClient;
  client: DataForSeoClient;
  now: Date;
  weekStart: IsoDay;
  monthlyCapUsd?: number;
}

export interface ScheduleConfirmationsResult {
  posted: number;
  capped: number;
  expired: number;
  uncertain: number;
  failed: number;
}

/**
 * Planifie les confirmations `:cf` des relevés `SUSPECT` / `ERREUR` marqués `confirmStatus = "PENDING"` de la semaine courante,
 * sous les 5 garde-fous stricts :
 *  1. délai minimal 20 min (`CONFIRM_MIN_DELAY_MS`) après `checkedAt` ;
 *  2. max 1 `:cf` par `(keywordId, device, locationCode, weekStart)` ;
 *  3. plafond hebdo par site `min(15, max(1, ceil(0.2 * trackedKeywords)))`, servi dans l'ordre de `confirmTier` (mots-clés
 *     prioritaires et meilleurs rangs d'abord) → surplus passé `UNCONFIRMED_CAP` ;
 *  4. réserve budgétaire stricte `5 USD` (`remainingUsd - batchCostUsd >= 5` et `!spend.paused`) → sinon `UNCONFIRMED_CAP` ;
 *  5. expiration 24 h gérée dans `cleanupMarkers` → `EXPIRED`.
 * Quand un mot-clé chute sur les deux appareils, un seul est confirmé : l'autre attend, et n'est confirmé à son tour que si le premier
 * n'a pas établi l'absence.
 */
export async function scheduleConfirmations(opts: ScheduleConfirmationsOptions): Promise<ScheduleConfirmationsResult> {
  const { db, client, now, weekStart, monthlyCapUsd } = opts;
  const result: ScheduleConfirmationsResult = { posted: 0, capped: 0, expired: 0, uncertain: 0, failed: 0 };

  const pendingRows = await db.seoRankCheck.findMany({
    where: {
      weekStart,
      confirmStatus: "PENDING",
      status: { in: ["SUSPECT", "ERREUR"] },
      siteId: { not: null },
    },
    select: {
      id: true,
      siteId: true,
      keywordId: true,
      device: true,
      locationCode: true,
      languageCode: true,
      weekStart: true,
      checkedAt: true,
      status: true,
      position: true,
      keyword: { select: { id: true, query: true, status: true, locationCode: true, languageCode: true, tags: true } },
      site: { select: { id: true, domain: true, country: true, language: true, archivedAt: true } },
    },
    orderBy: [{ checkedAt: "asc" }, { id: "asc" }],
  });
  if (pendingRows.length === 0) return result;

  const [activeMarkers, sentConfirmRows] = await Promise.all([
    db.dataForSeoSpend.findMany({
      // Le nettoyage vient de retirer les marqueurs perdus : ceux qui restent sont encore attendus, même après 24 h.
      where: { service: PENDING_SERVICE },
      select: { taskId: true },
    }),
    db.dataForSeoSpend.findMany({
      where: { service: CONFIRM_SENT_SERVICE, taskId: { endsWith: `:${weekStart}${CONFIRM_TAG_SUFFIX}` } },
      select: { taskId: true },
    }),
  ]);

  const pendingKeywordIds = [...new Set(pendingRows.map((r) => r.keywordId))];
  const pendingSiteIds = [...new Set(pendingRows.flatMap((r) => (r.siteId ? [r.siteId] : [])))];
  const comboOf = (r: { keywordId: string; device: string; locationCode: number }) => `${r.keywordId}|${r.device}|${r.locationCode}`;
  // Dernier rang sûr avant cette semaine, et état de l'autre appareil cette semaine.
  const previousRank = new Map<string, number>();
  const weekRows = new Map<string, { status: string; statusReason: string | null; confirmStatus: string }>();
  for (const part of chunk(pendingKeywordIds, IN_CHUNK)) {
    const previousRows = await db.seoRankCheck.findMany({
      where: {
        keywordId: { in: part },
        weekStart: { lt: weekStart, gte: shiftDays(weekStart, -SUSPECT_RECENT_WINDOW_DAYS) },
        status: "OK",
        position: { not: null },
      },
      orderBy: { weekStart: "desc" },
      select: { keywordId: true, device: true, locationCode: true, position: true },
    });
    for (const r of previousRows) if (!previousRank.has(comboOf(r))) previousRank.set(comboOf(r), r.position!);
    const current = await db.seoRankCheck.findMany({
      where: { keywordId: { in: part }, weekStart },
      select: { keywordId: true, device: true, locationCode: true, status: true, statusReason: true, confirmStatus: true },
    });
    for (const r of current) weekRows.set(comboOf(r), r);
  }
  const settings = await db.seoSiteAlertSettings.findMany({ where: { siteId: { in: pendingSiteIds } }, select: { siteId: true, priorityTag: true } });
  const priorityTagOf = new Map(settings.map((s) => [s.siteId, s.priorityTag.trim().toLowerCase() || DEFAULT_PRIORITY_TAG]));
  // Mots-clés dont le relevé hebdomadaire est encore en vol : les confirmations peu prioritaires leur laissent la place.
  const weeklyInFlight = new Set(
    activeMarkers.flatMap((m) => {
      const k = parseRankTag(m.taskId);
      return k && !k.onDemand && !k.confirm && k.weekStart === weekStart ? [k.keywordId] : [];
    }),
  );
  const sitesCollecting = new Set<string>();
  for (const part of chunk([...weeklyInFlight], IN_CHUNK)) {
    const rows = await db.seoKeyword.findMany({ where: { id: { in: part }, seoSiteId: { in: pendingSiteIds } }, select: { seoSiteId: true } });
    for (const r of rows) if (r.seoSiteId) sitesCollecting.add(r.seoSiteId);
  }

  const activePendingBaseTags = new Set<string>();
  const activeConfirmTags = new Set<string>();
  for (const m of activeMarkers) {
    if (!m.taskId) continue;
    activePendingBaseTags.add(baseRankTag(m.taskId));
    if (m.taskId.endsWith(CONFIRM_TAG_SUFFIX)) activeConfirmTags.add(m.taskId);
  }
  const sentConfirmTags = new Set<string>();
  for (const m of sentConfirmRows) if (m.taskId) sentConfirmTags.add(m.taskId);

  interface ConfirmCandidate {
    rowId: number;
    siteId: string;
    country: string;
    keywordId: string;
    query: string;
    device: RankDevice;
    locationCode: number;
    languageCode: string;
    seDomain?: string;
    cfTag: string;
    tier: number;
    previousPosition: number | null;
    /** Chute également vue sur l'autre appareil : étiquette `:cf` de celui-ci. */
    twinCfTag: string | null;
  }

  const due: ConfirmCandidate[] = [];
  const toExpireIds: number[] = [];
  const notWorthIds: number[] = [];

  for (const row of pendingRows) {
    const device: RankDevice | null = row.device === "desktop" || row.device === "mobile" ? row.device : null;
    if (!device || !row.site || row.site.archivedAt !== null || !row.keyword || row.keyword.status !== "TRACKED") {
      toExpireIds.push(row.id);
      continue;
    }
    const baseKey = { keywordId: row.keywordId, device, locationCode: row.locationCode, weekStart: row.weekStart };
    const cfTag = buildRankTag({ ...baseKey, confirm: true });
    const baseTag = buildRankTag(baseKey);

    // Garde-fou #2 : jamais plus d'un `:cf` par combinaison et semaine.
    if (activeConfirmTags.has(cfTag)) continue;
    if (sentConfirmTags.has(cfTag)) {
      toExpireIds.push(row.id);
      continue;
    }
    // Une tâche hebdo ou `:od` est déjà en vol sur cette combinaison : on attend son issue.
    if (activePendingBaseTags.has(baseTag)) continue;

    // Garde-fou #1 : délai minimal 20 min après `checkedAt`.
    const ageMs = now.getTime() - row.checkedAt.getTime();
    if (ageMs < CONFIRM_MIN_DELAY_MS) continue;

    const previousPosition = previousRank.get(comboOf(row)) ?? null;
    const isPriority = parseTags(row.keyword.tags).includes(priorityTagOf.get(row.site.id) ?? DEFAULT_PRIORITY_TAG);
    const tier = confirmTier({ status: row.status, previousPosition, isPriority });
    if (tier === null) {
      (row.status === "ERREUR" ? notWorthIds : toExpireIds).push(row.id);
      continue;
    }
    if (tier >= LOW_TIER && sitesCollecting.has(row.site.id) && ageMs < LOW_TIER_WAIT_MS) continue;

    // Chute vue aussi sur l'autre appareil : une seule confirmation à la fois.
    let twinCfTag: string | null = null;
    if (row.status === "SUSPECT") {
      const twinDevice: RankDevice = device === "desktop" ? "mobile" : "desktop";
      const twin = weekRows.get(comboOf({ ...row, device: twinDevice }));
      const tag = buildRankTag({ ...baseKey, device: twinDevice, confirm: true });
      if (activeConfirmTags.has(tag)) continue;
      if (twin?.statusReason === "confirmed_null" && twin.confirmStatus === "CONFIRMED" && row.position === null) {
        toExpireIds.push(row.id);
        continue;
      }
      if (twin?.status === "SUSPECT" && twin.confirmStatus === "PENDING") twinCfTag = tag;
    }

    const place = resolveKeywordPlace(row.keyword, row.site);
    const languageCode = row.languageCode || place?.languageCode || languageCodeFor(row.site.language);
    const seDomain = seDomainForLocationCode(row.locationCode, row.site.country);
    due.push({
      rowId: row.id,
      siteId: row.site.id,
      country: row.site.country,
      keywordId: row.keywordId,
      query: row.keyword.query,
      device,
      locationCode: row.locationCode,
      languageCode,
      ...(seDomain ? { seDomain } : {}),
      cfTag,
      tier,
      previousPosition,
      twinCfTag,
    });
  }
  due.sort((a, b) => a.tier - b.tier || (a.previousPosition ?? 101) - (b.previousPosition ?? 101) || a.rowId - b.rowId);

  if (notWorthIds.length > 0) {
    await db.seoRankCheck.updateMany({ where: { id: { in: notWorthIds }, confirmStatus: "PENDING" }, data: { confirmStatus: "NONE" } });
  }
  if (toExpireIds.length > 0) {
    await db.seoRankCheck.updateMany({
      where: { id: { in: toExpireIds }, confirmStatus: "PENDING" },
      data: { confirmStatus: "EXPIRED" },
    });
    result.expired += toExpireIds.length;
  }
  if (due.length === 0) return result;

  const siteIds = [...new Set(due.map((d) => d.siteId))];
  const trackedGroups = await db.seoKeyword.groupBy({
    by: ["seoSiteId"],
    where: { seoSiteId: { in: siteIds }, status: "TRACKED" },
    _count: { _all: true },
  });

  const trackedBySite = new Map<string, number>();
  for (const g of trackedGroups) if (g.seoSiteId) trackedBySite.set(g.seoSiteId, g._count._all);

  const usedBySite = new Map<string, Set<string>>();
  const markUsed = (siteId: string, cfTag: string) => {
    const set = usedBySite.get(siteId) ?? new Set<string>();
    set.add(cfTag);
    usedBySite.set(siteId, set);
  };
  // Le quota compte les envois réels (trace écrite avant chaque envoi), pas les lignes expirées sans avoir été envoyées.
  const extraCfTags = [...new Set([...activeConfirmTags, ...sentConfirmTags])];
  const extraKeywordIds = [
    ...new Set(
      extraCfTags.flatMap((tag) => {
        const k = parseRankTag(tag);
        return k && k.confirm && k.weekStart === weekStart ? [k.keywordId] : [];
      }),
    ),
  ];
  if (extraKeywordIds.length > 0) {
    const kwSites = new Map<string, string>();
    for (const part of chunk(extraKeywordIds, IN_CHUNK)) {
      const rows = await db.seoKeyword.findMany({ where: { id: { in: part }, seoSiteId: { in: siteIds } }, select: { id: true, seoSiteId: true } });
      for (const r of rows) if (r.seoSiteId) kwSites.set(r.id, r.seoSiteId);
    }
    for (const tag of extraCfTags) {
      const k = parseRankTag(tag);
      if (!k || !k.confirm || k.weekStart !== weekStart) continue;
      const sId = kwSites.get(k.keywordId);
      if (sId) markUsed(sId, tag);
    }
  }

  // Garde-fou #4 : lecture fraîche du plafond mensuel et préservation stricte de 5 USD.
  const ledger = createPrismaSpendLedger(db as unknown as PrismaLike);
  const spend = await getSpendStatus({ ledger, capUsd: monthlyCapUsd, now: () => now });
  const remainingUsd = spend.paused ? 0 : spend.remainingUsd;
  const unitCostUsd = estimateSerpTasksCost(1, RANK_DEPTH);
  let plannedCostUsd = 0;

  const toPost: ConfirmCandidate[] = [];
  const toCapIds: number[] = [];
  const chosenTags = new Set<string>();

  for (const item of due) {
    // L'autre appareil vient d'être retenu : celui-ci reste en attente de son résultat.
    if (item.twinCfTag && chosenTags.has(item.twinCfTag)) continue;
    // Garde-fou #3 : plafond hebdomadaire par site.
    const siteLimit = maxConfirmPerSiteWeek(trackedBySite.get(item.siteId) ?? 0);
    const siteUsed = usedBySite.get(item.siteId)?.size ?? 0;
    if (siteUsed >= siteLimit) {
      toCapIds.push(item.rowId);
      continue;
    }
    // Garde-fou #4 : réserve budgétaire 5 USD strictement préservée sur le plafond mensuel.
    const nextCost = roundUsd(plannedCostUsd + unitCostUsd);
    if (spend.paused || roundUsd(remainingUsd - nextCost) < CONFIRM_BUDGET_RESERVE_USD) {
      toCapIds.push(item.rowId);
      continue;
    }
    markUsed(item.siteId, item.cfTag);
    plannedCostUsd = nextCost;
    chosenTags.add(item.cfTag);
    toPost.push(item);
  }

  if (toCapIds.length > 0) {
    await db.seoRankCheck.updateMany({
      where: { id: { in: toCapIds }, confirmStatus: "PENDING" },
      data: { confirmStatus: "UNCONFIRMED_CAP" },
    });
    result.capped += toCapIds.length;
  }

  const month = monthKey(now);
  for (const batch of chunk(toPost, POST_BATCH)) {
    const tags = batch.map((b) => b.cfTag);
    const byTag = new Map(batch.map((b) => [b.cfTag, b]));
    await db.dataForSeoSpend.createMany({
      data: [
        ...tags.map((tag) => ({ month, createdAt: now, service: PENDING_SERVICE, costUsd: 0, taskId: tag })),
        ...tags.map((tag) => ({ month, createdAt: now, service: CONFIRM_SENT_SERVICE, costUsd: 0, taskId: tag })),
      ],
    });
    const inputs: SerpTaskInput[] = batch.map((b) => ({
      keyword: b.query,
      locationCode: b.locationCode,
      languageCode: b.languageCode,
      ...(b.seDomain ? { seDomain: b.seDomain } : {}),
      device: b.device,
      depth: RANK_DEPTH,
      tag: b.cfTag,
    }));
    let postResult;
    try {
      postResult = await client.serp.postTasks(inputs);
    } catch (err) {
      if (err instanceof DataForSeoCapReachedError) {
        await deleteMarkers(db, tags, PENDING_SERVICE);
        await deleteMarkers(db, tags, CONFIRM_SENT_SERVICE);
        await db.seoRankCheck.updateMany({
          where: { id: { in: batch.map((b) => b.rowId) }, confirmStatus: "PENDING" },
          data: { confirmStatus: "UNCONFIRMED_CAP" },
        });
        result.capped += batch.length;
        break;
      }
      if (err instanceof DataForSeoApiError && !err.retryable) {
        await deleteMarkers(db, tags, PENDING_SERVICE);
        await db.seoRankCheck.updateMany({
          where: { id: { in: batch.map((b) => b.rowId) }, confirmStatus: "PENDING" },
          data: { confirmStatus: "EXPIRED" },
        });
        result.failed += batch.length;
        result.expired += batch.length;
        break;
      }
      // Création incertaine : on conserve les marqueurs (la tâche a pu être créée et facturée).
      result.uncertain += batch.length;
      break;
    }

    const notPostedTags = postResult.notPosted.map((t) => t.tag).filter((t): t is string => Boolean(t));
    if (notPostedTags.length > 0) {
      await deleteMarkers(db, notPostedTags, PENDING_SERVICE);
      await deleteMarkers(db, notPostedTags, CONFIRM_SENT_SERVICE);
      if (postResult.capReached) {
        const ids = notPostedTags.map((t) => byTag.get(t)?.rowId).filter((id): id is number => id !== undefined);
        if (ids.length > 0) {
          await db.seoRankCheck.updateMany({
            where: { id: { in: ids }, confirmStatus: "PENDING" },
            data: { confirmStatus: "UNCONFIRMED_CAP" },
          });
          result.capped += ids.length;
        }
      }
    }

    const failedTags = postResult.failed.map((f) => f.task.tag).filter((t): t is string => Boolean(t));
    if (failedTags.length > 0) {
      await deleteMarkers(db, failedTags, PENDING_SERVICE);
      const ids = failedTags.map((t) => byTag.get(t)?.rowId).filter((id): id is number => id !== undefined);
      if (ids.length > 0) {
        await db.seoRankCheck.updateMany({
          where: { id: { in: ids }, confirmStatus: "PENDING" },
          data: { confirmStatus: "EXPIRED" },
        });
        result.expired += ids.length;
      }
    }

    result.posted += postResult.posted.length;
    result.uncertain += postResult.uncertain.length;
    result.failed += postResult.failed.length;
    if (postResult.capReached || postResult.interruption) break;
  }

  return result;
}

// ─────────────────────────────────────────────────────────────
// 5. Plan
// ─────────────────────────────────────────────────────────────

interface WeekPlan {
  /** Toutes les combinaisons attendues cette semaine (ordre stable). */
  expected: PlannedTask[];
  skippedNoLocation: number;
  /** Clés (rankKeyString) des combinaisons déjà relevées cette semaine, lisibles ou non (elles ne sont pas repayées). */
  collected: Set<string>;
  /** Parmi elles, celles dont la page de résultats est illisible (`ERREUR`). */
  unreadable: Set<string>;
  /** Étiquettes ayant un marqueur. */
  pendingTags: Set<string>;
}

async function loadWeekPlan(db: PrismaClient, weekStart: IsoDay, siteId?: string): Promise<WeekPlan> {
  const sites: PlanSite[] = await db.site.findMany({
    where: { archivedAt: null, syncRuns: { none: { attempts: 0 } }, ...(siteId ? { id: siteId } : {}) },
    select: { id: true, domain: true, country: true, language: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (sites.length === 0) return { expected: [], skippedNoLocation: 0, collected: new Set(), unreadable: new Set(), pendingTags: new Set() };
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
    select: { keywordId: true, device: true, locationCode: true, status: true },
  });
  const unreadable = new Set<string>();
  for (const c of checks) {
    const key = `${c.keywordId}|${c.device}|${c.locationCode}|${weekStart}`;
    collected.add(key);
    if (c.status === "ERREUR") unreadable.add(key);
  }

  const markers = await db.dataForSeoSpend.findMany({ where: { service: PENDING_SERVICE }, select: { taskId: true } });
  const pendingTags = new Set<string>();
  for (const m of markers) if (m.taskId) pendingTags.add(baseRankTag(m.taskId));
  return { expected: tasks, skippedNoLocation, collected, unreadable, pendingTags };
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
    confirmationsPosted: 0,
    confirmationsCapped: 0,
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
  const stillReady = await ingest(db, client, report, now);

  // 3. Nettoyage (dont expiration 24 h des `:cf` -> EXPIRED)
  await cleanupMarkers(db, now, stillReady);

  // 4. Plafond mensuel
  const ledger = createPrismaSpendLedger(db as unknown as PrismaLike);
  const spend = await getSpendStatus({ ledger, capUsd: opts.monthlyCapUsd, now: () => now });
  if (spend.paused) {
    // Aucun envoi `:cf` quand le plafond est atteint : les confirmations échues passent proprement `UNCONFIRMED_CAP` sans dépense.
    const cf = await scheduleConfirmations({ db, client, now, weekStart, monthlyCapUsd: opts.monthlyCapUsd });
    report.confirmationsPosted = (report.confirmationsPosted ?? 0) + cf.posted;
    report.confirmationsCapped = (report.confirmationsCapped ?? 0) + cf.capped;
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

  // 7. Confirmations automatiques bornées (`:cf`) sous les 5 garde-fous stricts
  const cf = await scheduleConfirmations({ db, client, now, weekStart, monthlyCapUsd: opts.monthlyCapUsd });
  report.confirmationsPosted = (report.confirmationsPosted ?? 0) + cf.posted;
  report.confirmationsCapped = (report.confirmationsCapped ?? 0) + cf.capped;

  return report;
}

/**
 * Ingestion des relevés prêts et nettoyage des marqueurs, SANS envoi ni plafond (gratuit) : sert au passage rapide des relevés à
 * la demande et des confirmations `:cf`. Sans client : rien n'est appelé.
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
  const stillReady = await ingest(db, opts.client, report, now);
  await cleanupMarkers(db, now, stillReady);
  return { ingested: report.ingested, ingestErrors: report.ingestErrors, ...(report.error ? { error: report.error } : {}) };
}

/** Nombre de marqueurs « en cours » d'un relevé à la demande (`:od`) ou d'une confirmation (`:cf`), non périmés. */
export async function countOnDemandPending(db?: PrismaClient, now: Date = new Date()): Promise<number> {
  const client = db ?? (await defaultPrisma());
  return client.dataForSeoSpend.count({
    where: {
      service: PENDING_SERVICE,
      OR: [
        { taskId: { endsWith: ON_DEMAND_TAG_SUFFIX } },
        { taskId: { endsWith: CONFIRM_TAG_SUFFIX } },
      ],
      createdAt: { gte: new Date(now.getTime() - PENDING_MAX_AGE_MS) },
    },
  });
}

// ─────────────────────────────────────────────────────────────
// État de la collecte (lisible par le site web : base seulement)
// ─────────────────────────────────────────────────────────────

export type CollectionState = "not_configured" | "paused" | "no_keywords" | "collecting" | "up_to_date" | "degraded";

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
  /** Relevés reçus mais illisibles cette semaine (`ERREUR`) : ni collectés, ni repayés. Absent = 0. */
  unreadable?: number;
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
  let unreadable = 0;
  for (const t of plan.expected) {
    if (plan.unreadable.has(rankKeyString(t))) unreadable++;
    else if (plan.collected.has(rankKeyString(t))) collected++;
    else if (plan.pendingTags.has(t.tag)) pending++;
  }
  const expected = plan.expected.length;
  const missing = expected - collected - unreadable - pending;
  const last = await db.seoRankCheck.aggregate({
    where: { source: "dataforseo", ...READABLE_CHECK, ...(opts.siteId ? { siteId: opts.siteId } : {}) },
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
  } else if (missing === 0 && pending === 0 && unreadable > 0) {
    state = "degraded";
    message = `Relevé de la semaine incomplet : ${collected} position(s) lue(s) sur ${expected}, ${unreadable} page(s) de résultats illisible(s). Les positions précédentes de ces mots-clés sont conservées.`;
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
  return { configured, state, message, weekStart, spend, expected, collected, pending, missing, unreadable, skippedNoLocation: plan.skippedNoLocation, lastCheckedAt, lastFailure };
}
