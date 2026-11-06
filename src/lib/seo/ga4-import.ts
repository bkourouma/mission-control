import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { fetchOrganicLandingPages, sharedGa4Client, type Ga4Client, type Ga4PageDay } from "@/lib/seo/ga4";
import { assertCollectStillValid, CollectCancelledError, isPurgePending, REAL_RUNS } from "@/lib/seo/purge";
import { shiftDays, shiftMonths, todayIso } from "@/lib/seo/period";
import { ABANDON_AFTER_MS, isRunAlive } from "@/lib/seo/sync-liveness";
import type { DateRange, ImportSummary, IsoDate } from "@/lib/seo/types";

/**
 * Import quotidien GA4 de tous les sites actifs qui ont un identifiant de propriété (`ga4PropertyId`) :
 * sessions venues de la recherche organique (tous moteurs) et conversions, par page d'arrivée et par jour
 * (table `Ga4DailyPage`). Appelé par le worker toutes les heures (`seoTick`, src/worker/index.ts), même contrat
 * que `runGscImports()` : idempotent, rapide s'il n'y a rien à faire, collectes tracées dans `SeoSyncRun`.
 *
 * Règles :
 *  - une collecte réussie par site et par jour ; un échec du jour (3 tentatives) fait attendre le lendemain ;
 *  - premier passage : BACKFILL de 16 mois par tranches d'un mois, progression gardée dans le SeoSyncRun
 *    (rangeFrom = début demandé, rangeTo = dernière date importée, rowCount cumulé) pour reprendre là où on s'est arrêté ;
 *  - ensuite DAILY : les 4 derniers jours sont réimportés (GA4 révise ses chiffres pendant environ 48 h) ;
 *  - écriture idempotente : la plage importée est remplacée en une transaction ;
 *  - battement de vie : `heartbeatAt` est mis à jour à la création/reprise de la collecte, après chaque tranche écrite et à chaque
 *    changement d'état ; une collecte dont le dernier signe de vie (à défaut `startedAt`) date de moins de 30 min est respectée.
 * Les règles comparées avec l'import Search Console sont décrites dans sync-liveness.ts.
 * Purge en cours (changement de propriété, voir purge.ts) : le site est sauté tant que le marqueur de purge existe, et une collecte
 * en vol dont le journal a été supprimé s'arrête sans rien écrire (CollectCancelledError).
 * Ne lève jamais d'exception pour un site en échec : l'échec est consigné et compté dans `failures`. Même chose si
 * GSC_CREDENTIALS est illisible : un FAILED par site et par jour au plus, avec le message qui dit quoi corriger.
 */

export const BACKFILL_MONTHS = 16;
export const DAILY_DAYS = 4;
/** Une collecte « en cours » sans signe de vie depuis plus longtemps est considérée comme abandonnée (worker arrêté) et reprise (alias de `ABANDON_AFTER_MS`). */
export const STALE_RUN_MS = ABANDON_AFTER_MS;
export const MAX_ATTEMPTS = 3;
/** Pause avant la 2e puis la 3e tentative. */
const RETRY_PAUSES_MS = [2_000, 5_000];
/** Taille des paquets d'insertion (limite de variables de SQLite). */
const INSERT_CHUNK = 500;
/** Nombre de collectes récentes relues pour décider de la suite (une série par jour au plus). */
const RECENT_RUNS = 100;

export interface Ga4ImportOptions {
  /** Client GA4 ; `null` = pas de clé (rien à faire) ; absent = client partagé (GSC_CREDENTIALS). */
  client?: Ga4Client | null;
  now?: Date;
  sleep?: (ms: number) => Promise<void>;
  /** Horloge des battements de vie en cours de collecte (défaut : `now` s'il est fourni, sinon l'heure courante). */
  clock?: () => Date;
}

type SeoSyncRunRow = Awaited<ReturnType<typeof prisma.seoSyncRun.findMany>>[number];

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Message pour le journal des collectes : en français, sans secret ni réponse brute. */
function messageOf(err: unknown): string {
  if (err instanceof HttpError) return err.message;
  return "Erreur interne pendant la collecte GA4 (détail dans les journaux du serveur).";
}

/** Remplace, pour le site, toutes les lignes de la plage par celles reçues (une seule transaction). */
async function replaceRange(siteId: string, runId: string, range: DateRange, rows: Ga4PageDay[]): Promise<number> {
  const inRange = rows.filter((r) => r.date >= range.from && r.date <= range.to);
  await prisma.$transaction(async (tx) => {
    // Journal supprimé ou purge annoncée = propriété changée : on n'écrit plus rien.
    await assertCollectStillValid(tx, runId, siteId, "GA4");
    await tx.ga4DailyPage.deleteMany({ where: { siteId, date: { gte: range.from, lte: range.to } } });
    for (let i = 0; i < inRange.length; i += INSERT_CHUNK) {
      await tx.ga4DailyPage.createMany({ data: inRange.slice(i, i + INSERT_CHUNK).map((r) => ({ siteId, ...r })) });
    }
  });
  return inRange.length;
}

/** Fin de la tranche qui commence à `from` : un mois calendaire (ou la fin demandée). */
function sliceEnd(from: IsoDate, end: IsoDate, kind: "BACKFILL" | "DAILY"): IsoDate {
  if (kind === "DAILY") return end;
  const monthEnd = shiftDays(shiftMonths(from, 1), -1);
  return monthEnd < end ? monthEnd : end;
}

async function hasSuccessfulBackfill(siteId: string): Promise<boolean> {
  const done = await prisma.seoSyncRun.findFirst({ where: { siteId, source: "GA4", kind: "BACKFILL", status: "SUCCESS" }, select: { id: true } });
  return done !== null;
}

/**
 * Clé du compte de service illisible : l'import ne peut démarrer pour aucun site. On le consigne (un FAILED par site
 * et par jour au plus, sans doublon aux tours suivants) pour que l'écran de suivi l'affiche. Renvoie true si une
 * ligne a été consignée (donc un échec à compter).
 */
async function recordConfigFailure(siteId: string, message: string, now: Date): Promise<boolean> {
  const today = todayIso(now);
  const recent = await prisma.seoSyncRun.findMany({ where: { siteId, source: "GA4", ...REAL_RUNS }, orderBy: { startedAt: "desc" }, take: RECENT_RUNS, select: { startedAt: true } });
  if (recent.some((r) => todayIso(r.startedAt) === today)) return false;
  const kind = (await hasSuccessfulBackfill(siteId)) ? "DAILY" : "BACKFILL";
  const yesterday = shiftDays(today, -1);
  await prisma.seoSyncRun.create({
    data: {
      siteId,
      source: "GA4",
      kind,
      status: "FAILED",
      attempts: 1,
      error: message,
      startedAt: now,
      finishedAt: now,
      rangeFrom: kind === "DAILY" ? shiftDays(yesterday, -(DAILY_DAYS - 1)) : shiftMonths(yesterday, -BACKFILL_MONTHS),
      rowCount: 0,
    },
  });
  return true;
}

/** La collecte a-t-elle été annulée par un changement de propriété ? (erreur dédiée, ou journal disparu). Supprime alors sa ligne s'il en reste une. */
async function isCancelled(err: unknown, runId: string): Promise<boolean> {
  if (err instanceof CollectCancelledError) {
    await prisma.seoSyncRun.deleteMany({ where: { id: runId } }).catch(() => undefined); // collecte née après la pose du marqueur
    return true;
  }
  try {
    return (await prisma.seoSyncRun.count({ where: { id: runId } })) === 0;
  } catch {
    return false;
  }
}

interface SiteResult {
  attempted: boolean;
  rows: number;
  failed: boolean;
}

async function importSite(site: { id: string; ga4PropertyId: string }, client: Ga4Client, now: Date, sleep: (ms: number) => Promise<void>, clock: () => Date): Promise<SiteResult> {
  const today = todayIso(now);
  const yesterday = shiftDays(today, -1);
  // Les collectes récentes suffisent pour « déjà fait aujourd'hui », « en cours » et « à reprendre » (au plus une série par jour).
  const runs = await prisma.seoSyncRun.findMany({ where: { siteId: site.id, source: "GA4", ...REAL_RUNS }, orderBy: { startedAt: "desc" }, take: RECENT_RUNS });

  // Rien à faire : collecte déjà réussie aujourd'hui, ou échec du jour (on attend demain), ou collecte encore en cours.
  const finishedToday = runs.some((r) => (r.status === "SUCCESS" || r.status === "FAILED") && todayIso(r.startedAt) === today);
  const runningNow = runs.some((r) => (r.status === "RUNNING" || r.status === "RETRYING") && isRunAlive(r, now));
  if (finishedToday || runningNow) return { attempted: false, rows: 0, failed: false };

  // Requête dédiée : le BACKFILL réussi peut être plus ancien que les collectes récentes ci-dessus.
  const backfillDone = await hasSuccessfulBackfill(site.id);
  const kind = backfillDone ? "DAILY" : "BACKFILL";
  // Un BACKFILL interrompu ou échoué est repris ; un DAILY abandonné aussi, mais pas un ancien DAILY en échec (on recommence).
  const reusable: SeoSyncRunRow | undefined = runs.find((r) => r.kind === kind && (r.status === "RUNNING" || r.status === "RETRYING" || (kind === "BACKFILL" && r.status === "FAILED")));

  const end = yesterday;
  const normalDailyFrom = shiftDays(yesterday, -(DAILY_DAYS - 1));
  let dailyFrom = normalDailyFrom;
  const maxCatchup = shiftDays(yesterday, -30);

  // Détection des trous (gap detection) dans les 30 derniers jours GA4 :
  // On prend en compte les lignes ga4DailyPage ET les collectes réussies (SeoSyncRun SUCCESS)
  // pour attester les journées sans visite organique sans les rebalayer indéfiniment.
  const [existingGa4, successfulRuns] = await Promise.all([
    prisma.ga4DailyPage.findMany({
      where: { siteId: site.id, date: { gte: maxCatchup, lte: yesterday } },
      select: { date: true },
      distinct: ["date"],
    }),
    prisma.seoSyncRun.findMany({
      where: { siteId: site.id, source: "GA4", status: "SUCCESS", rangeTo: { gte: maxCatchup } },
      select: { rangeFrom: true, rangeTo: true },
    }),
  ]);
  const knownDates = new Set(existingGa4.map((r) => r.date));
  for (const r of successfulRuns) {
    if (r.rangeFrom && r.rangeTo) {
      const from = r.rangeFrom < maxCatchup ? maxCatchup : r.rangeFrom;
      const to = r.rangeTo > yesterday ? yesterday : r.rangeTo;
      for (let d = from; d <= to; d = shiftDays(d, 1)) {
        knownDates.add(d);
      }
    }
  }

  if (knownDates.size > 0) {
    const earliestKnown = [...knownDates].sort()[0];
    let oldestMissing: string | null = null;
    for (let d = earliestKnown; d <= yesterday; d = shiftDays(d, 1)) {
      if (!knownDates.has(d)) {
        oldestMissing = d;
        break;
      }
    }
    if (oldestMissing && oldestMissing < normalDailyFrom) {
      const catchupFrom = shiftDays(oldestMissing, -(DAILY_DAYS - 1));
      dailyFrom = catchupFrom < maxCatchup ? maxCatchup : catchupFrom;
    }
  } else {
    const [lastGa4Row, lastRun] = await Promise.all([
      prisma.ga4DailyPage.findFirst({
        where: { siteId: site.id },
        orderBy: { date: "desc" },
        select: { date: true },
      }),
      prisma.seoSyncRun.findFirst({
        where: { siteId: site.id, source: "GA4", status: "SUCCESS" },
        orderBy: { finishedAt: "desc" },
        select: { rangeTo: true },
      }),
    ]);
    const lastDate = lastGa4Row?.date && lastRun?.rangeTo ? (lastGa4Row.date > lastRun.rangeTo ? lastGa4Row.date : lastRun.rangeTo) : lastGa4Row?.date ?? lastRun?.rangeTo ?? null;
    if (lastDate && lastDate < normalDailyFrom) {
      const catchupFrom = shiftDays(lastDate, -(DAILY_DAYS - 1));
      dailyFrom = catchupFrom < maxCatchup ? maxCatchup : catchupFrom;
    }
  }
  // startedAt = début de CETTE série de tentatives (sert à savoir ce qui a déjà été fait aujourd'hui).
  const fresh = { status: "RUNNING" as const, attempts: 1, error: null, finishedAt: null, startedAt: now, heartbeatAt: now };
  let run: SeoSyncRunRow;
  if (reusable) {
    run = await prisma.seoSyncRun.update({
      where: { id: reusable.id },
      data: kind === "DAILY" ? { ...fresh, rangeFrom: dailyFrom, rangeTo: null, rowCount: 0 } : fresh,
    });
  } else {
    run = await prisma.seoSyncRun.create({
      data: { siteId: site.id, source: "GA4", kind, ...fresh, rangeFrom: kind === "DAILY" ? dailyFrom : shiftMonths(yesterday, -BACKFILL_MONTHS), rowCount: 0 },
    });
  }

  // Curseur : prochaine date à importer (en mémoire, et gardé dans la base par rangeTo).
  let cursor: IsoDate = run.rangeTo ? shiftDays(run.rangeTo, 1) : (run.rangeFrom as IsoDate);
  let rows = run.rowCount;
  let attempt = 1;

  for (;;) {
    try {
      while (cursor <= end) {
        const to = sliceEnd(cursor, end, kind);
        const range = { from: cursor, to };
        const pages = await fetchOrganicLandingPages(client, site.ga4PropertyId, range);
        const written = await replaceRange(site.id, run.id, range, pages);
        rows += written;
        await prisma.seoSyncRun.update({ where: { id: run.id }, data: { rangeTo: to, rowCount: rows, heartbeatAt: clock() } });
        cursor = shiftDays(to, 1);
      }
      await prisma.seoSyncRun.update({ where: { id: run.id }, data: { status: "SUCCESS", error: null, finishedAt: new Date(), heartbeatAt: clock() } });
      return { attempted: true, rows: rows - run.rowCount, failed: false };
    } catch (err) {
      if (await isCancelled(err, run.id)) {
        console.error("[ga4-import]", site.id, new CollectCancelledError().message);
        return { attempted: false, rows: 0, failed: false };
      }
      const message = messageOf(err);
      if (!(err instanceof HttpError)) console.error("[ga4-import]", site.id, (err as Error)?.message ?? err);
      if (attempt >= MAX_ATTEMPTS) {
        await prisma.seoSyncRun.update({ where: { id: run.id }, data: { status: "FAILED", attempts: attempt, error: message, finishedAt: new Date(), heartbeatAt: clock() } });
        return { attempted: true, rows: rows - run.rowCount, failed: true };
      }
      attempt++;
      await prisma.seoSyncRun.update({ where: { id: run.id }, data: { status: "RETRYING", attempts: attempt, error: message, heartbeatAt: clock() } });
      await sleep(RETRY_PAUSES_MS[attempt - 2] ?? 5_000);
      // Nouvelle tentative : signe de vie (l'état reste RETRYING jusqu'à la fin de la collecte).
      await prisma.seoSyncRun.update({ where: { id: run.id }, data: { heartbeatAt: clock() } });
    }
  }
}

export async function runGa4Imports(options: Ga4ImportOptions = {}): Promise<ImportSummary> {
  const summary: ImportSummary = { sites: 0, rows: 0, failures: 0 };
  const now = options.now ?? new Date();
  const sleep = options.sleep ?? defaultSleep;
  const clock = options.clock ?? (options.now ? () => now : () => new Date());

  let client: Ga4Client | null = null;
  let configError: string | null = null;
  if (options.client === undefined) {
    try {
      client = sharedGa4Client();
    } catch (err) {
      // GSC_CREDENTIALS présent mais illisible : message clair (HttpError), jamais la valeur de la variable.
      configError = messageOf(err);
      console.error("[ga4-import]", configError);
    }
  } else {
    client = options.client;
  }
  if (!client && configError === null) return summary; // pas de GSC_CREDENTIALS : GA4 n'est pas configuré, ce n'est pas un échec

  const sites = await prisma.site.findMany({ where: { archivedAt: null, ga4PropertyId: { not: null } }, orderBy: { createdAt: "asc" } });

  for (const site of sites) {
    const ga4PropertyId = site.ga4PropertyId?.trim();
    if (!ga4PropertyId) continue;
    try {
      if (await isPurgePending(site.id, "GA4")) continue; // anciennes données en cours de suppression : rien ne démarre
    } catch (err) {
      console.error("[ga4-import]", site.id, (err as Error)?.message ?? err);
      continue;
    }
    if (!client) {
      try {
        if (await recordConfigFailure(site.id, configError as string, now)) {
          summary.sites++;
          summary.failures++;
        }
      } catch (err) {
        console.error("[ga4-import]", site.id, (err as Error)?.message ?? err);
      }
      continue;
    }
    try {
      const result = await importSite({ id: site.id, ga4PropertyId }, client, now, sleep, clock);
      if (result.attempted) summary.sites++;
      summary.rows += result.rows;
      if (result.failed) summary.failures++;
    } catch (err) {
      // Même la consignation a échoué (base indisponible, par exemple) : on compte l'échec sans arrêter les autres sites.
      console.error("[ga4-import]", site.id, (err as Error)?.message ?? err);
      summary.sites++;
      summary.failures++;
    }
  }
  return summary;
}
