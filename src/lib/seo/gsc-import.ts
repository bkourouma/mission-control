import { prisma } from "@/lib/db";
import { GscPropertyUnavailableError, searchAnalyticsPaged, sharedGscClient, type GscAnalyticsRow, type GscClient } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import { ensureGscAggregates, replaceDayAggregates } from "@/lib/seo/gsc-aggregates";
import { formerSource, mergeDayTotals, mergeGscRows, remapFormerPage } from "@/lib/seo/gsc-former-property";
import { assertCollectStillValid, CollectCancelledError, isPurgePending, REAL_RUNS } from "@/lib/seo/purge";
import { GSC_LAG_DAYS, isIsoDate, shiftDays, shiftMonths, todayIso } from "@/lib/seo/period";
import { ABANDON_AFTER_MS, isRunAlive } from "@/lib/seo/sync-liveness";
import type { DateRange, ImportSummary, IsoDate } from "@/lib/seo/types";

/**
 * Import Search Console de tous les sites actifs (non archivés, avec une propriété `gscProperty`).
 * Appelé par le worker toutes les heures (`seoTick`, src/worker/index.ts) : chaque appel est idempotent et quasi
 * instantané quand il n'y a rien à faire.
 *
 * - Premier passage (aucun BACKFILL réussi) : reprise de 16 mois, du plus ancien au plus récent, par tranches de dates.
 *   Un jour terminé = ses `GscRow` remplacés, PUIS ses agrégats (`GscQueryDay`, `GscPageDay`, `GscCountryDay`), PUIS ses
 *   `GscDay` écrits dans la même transaction ; la date max des `GscDay` « ALL » (écrit en dernier) est donc le marqueur de
 *   reprise : après un échec, la collecte repart du lendemain de cette date.
 * - Ensuite (DAILY) : réimport des 4 derniers jours disponibles (Google révise ses chiffres pendant quelques jours).
 * - Une seule collecte RÉUSSIE par site et par jour (jour Europe/Paris) ; après un échec, pas de relance avant 6 h ;
 *   une collecte dont le dernier signe de vie (`heartbeatAt`, à défaut `startedAt`) date de moins de 30 min est respectée
 *   (un autre processus travaille), au-delà elle est abandonnée (voir sync-liveness.ts, qui compare aussi les règles GA4).
 * - Au démarrage, les agrégats vides d'un site qui a des `GscRow` sont reconstruits une fois (données antérieures aux agrégats).
 * - Chaque collecte est tracée dans `SeoSyncRun` : 3 tentatives (attente de 30 s puis 2 min), puis FAILED avec un message
 *   en français, jamais de clé ni de réponse brute de Google.
 *
 * - Purge en cours (changement de propriété, voir purge.ts) : aucune collecte ne démarre pour le site tant que le marqueur de purge
 *   existe, et une collecte en vol dont le journal a été supprimé s'arrête sans rien écrire (CollectCancelledError).
 *
 * - Site qui a changé de domaine (`gscFormerProperty`, voir gsc-former-property.ts) : l'ancienne propriété est lue en complément,
 *   ses pages ramenées sous l'adresse en vigueur et ses chiffres additionnés. Si Google en refuse l'accès, l'import continue sans elle,
 *   sans réécrire les jours déjà importés qui sortent de la fenêtre quotidienne (ils portent les chiffres des deux propriétés).
 * - Relecture demandée (`gscCatchupFrom`, posé au changement de propriété) : la collecte quotidienne suivante repart de ce jour
 *   (30 jours au plus), puis la demande est effacée.
 *
 * Ne lève jamais d'exception pour un site en échec : l'échec est consigné et compté dans `failures`.
 */

// ── Constantes ───────────────────────────────────────────────

/** Historique repris au premier passage. */
export const BACKFILL_MONTHS = 16;
/** Taille d'une tranche du backfill, en jours. */
export const BACKFILL_CHUNK_DAYS = 30;
/** Nombre de jours (les plus récents disponibles) réimportés par l'import quotidien. */
export const DAILY_REIMPORT_DAYS = 4;
/** Tentatives au total pour une collecte avant le statut FAILED. */
export const MAX_ATTEMPTS = 3;
/** Attente avant la 2e puis la 3e tentative. */
export const DEFAULT_BACKOFF_MS = [30_000, 120_000];
/** Pause entre deux requêtes à Google (quotas). */
export const DEFAULT_THROTTLE_MS = 200;
/** Silence au-delà duquel une collecte RUNNING/RETRYING est considérée comme abandonnée (alias de `ABANDON_AFTER_MS`). */
export const ACTIVE_RUN_MAX_AGE_MS = ABANDON_AFTER_MS;
/** Délai minimal avant de relancer un site dont la dernière collecte a échoué. */
export const FAILED_COOLDOWN_MS = 6 * 3_600_000;
/** Lignes par `createMany` (10 colonnes × 90 = 900 variables, sous la limite historique de SQLite). */
export const ROW_INSERT_BATCH = 90;

const ROW_DIMENSIONS = ["date", "query", "page", "country", "device"];
const DEVICES = new Set(["DESKTOP", "MOBILE", "TABLET"]);
export const INTERRUPTED_MESSAGE = "Collecte interrompue : le serveur s'est arrêté ou ne répondait plus. Elle est reprise automatiquement.";
const GENERIC_ERROR = "L'import Search Console a échoué (erreur interne). Le détail est dans les journaux du serveur.";

// ── Types ────────────────────────────────────────────────────

export interface GscImportDeps {
  /** Client Google. Absent : `sharedGscClient()`. `null` : Search Console non configuré (rien n'est écrit). */
  client?: GscClient | null;
  /** Attente (ms). Défaut : setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /** Horloge. Défaut : l'heure courante. */
  now?: () => Date;
  /** Attentes entre tentatives (défaut 30 s puis 2 min). */
  backoffMs?: number[];
  /** Pause entre deux requêtes Google (défaut 200 ms). */
  throttleMs?: number;
  /** Taille d'une page de résultats (défaut 25 000, le maximum de l'API). */
  pageSize?: number;
  /** Taille d'une tranche du backfill en jours (défaut 30). */
  chunkDays?: number;
  /** Journal (défaut console.log). Reçoit seulement identifiants de site, tranches et nombres de lignes. */
  log?: (message: string) => void;
}

export type SyncRefusal = "archived" | "no-property" | "not-configured" | "already-running" | "not-found";

export interface SyncRequestResult {
  started: boolean;
  runId: string | null;
  reason: SyncRefusal | null;
}

type RunKind = "BACKFILL" | "DAILY";
type ReadySite = { id: string; gscProperty: string; domain?: string | null; gscFormerProperty?: string | null };
/** Compteurs d'une collecte. `kept` : jours laissés tels quels à la dernière tentative, faute d'ancienne propriété lisible. */
type RunState = { rows: number; kept: number };

// ── Logique pure ─────────────────────────────────────────────

/** Dernière journée que Google peut avoir publiée : « aujourd'hui » à Los Angeles moins le délai de publication. */
export function lastAvailableDay(now: Date): IsoDate {
  return shiftDays(todayIso(now, "America/Los_Angeles"), -GSC_LAG_DAYS);
}

/** Découpe [from, to] en tranches consécutives de `size` jours au plus, de la plus ancienne à la plus récente. */
export function splitRange(from: IsoDate, to: IsoDate, size: number): DateRange[] {
  const step = Math.max(1, Math.floor(size));
  const out: DateRange[] = [];
  let start = from;
  while (start <= to) {
    const end = shiftDays(start, step - 1);
    out.push({ from: start, to: end < to ? end : to });
    start = shiftDays(end, 1);
  }
  return out;
}

/** Message d'échec présentable : celui d'une `HttpError` (déjà en français, sans secret), sinon un message générique. */
export function safeErrorMessage(err: unknown): string {
  if (err instanceof HttpError && err.message.trim()) return err.message.slice(0, 300);
  return GENERIC_ERROR;
}

export interface GscRowData {
  siteId: string;
  date: string;
  query: string;
  page: string;
  country: string;
  device: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

const count = (n: number) => Math.max(0, Math.round(Number.isFinite(n) ? n : 0));
const real = (n: number) => (Number.isFinite(n) ? n : 0);

/** Lignes de l'API → lignes `GscRow` : appareil en majuscules, pays en minuscules, clés identiques dédoublonnées (la 1re gagne). */
export function toGscRows(siteId: string, rows: GscAnalyticsRow[]): GscRowData[] {
  const seen = new Set<string>();
  const out: GscRowData[] = [];
  for (const r of rows) {
    const [date, query, page, country, device] = r.keys;
    if (!date || query === undefined || page === undefined || !country || !device) continue;
    const row: GscRowData = {
      siteId,
      date,
      query,
      page,
      country: country.toLowerCase(),
      device: device.toUpperCase(),
      clicks: count(r.clicks),
      impressions: count(r.impressions),
      ctr: real(r.ctr),
      position: real(r.position),
    };
    const key = [row.date, row.query, row.page, row.country, row.device].join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
}

export interface DayTotal {
  device: string; // ALL | DESKTOP | MOBILE | TABLET
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** Totaux exacts par jour : dimension « date » → ALL, dimensions « date, device » → appareils connus. */
export function toDayTotals(all: GscAnalyticsRow[], devices: GscAnalyticsRow[]): Map<string, DayTotal[]> {
  const out = new Map<string, Map<string, DayTotal>>();
  const put = (date: string | undefined, device: string, r: GscAnalyticsRow) => {
    if (!date) return;
    const byDevice = out.get(date) ?? new Map<string, DayTotal>();
    byDevice.set(device, { device, clicks: count(r.clicks), impressions: count(r.impressions), ctr: real(r.ctr), position: real(r.position) });
    out.set(date, byDevice);
  };
  for (const r of all) put(r.keys[0], "ALL", r);
  for (const r of devices) {
    const device = r.keys[1]?.toUpperCase();
    if (device && DEVICES.has(device)) put(r.keys[0], device, r);
  }
  return new Map([...out].map(([date, byDevice]) => [date, [...byDevice.values()]]));
}

// ── Moteur ───────────────────────────────────────────────────

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sites dont une collecte tourne dans CE processus (garde-fou contre le tick horaire et la relance manuelle). */
const inFlight = new Set<string>();

export function createGscImporter(deps: GscImportDeps = {}) {
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => new Date());
  const backoff = deps.backoffMs ?? DEFAULT_BACKOFF_MS;
  const throttleMs = deps.throttleMs ?? DEFAULT_THROTTLE_MS;
  const chunkDays = deps.chunkDays ?? BACKFILL_CHUNK_DAYS;
  const log = deps.log ?? ((m: string) => console.log(`[gsc-import] ${m}`));
  const background = new Set<Promise<void>>();

  const resolveClient = (): GscClient | null => (deps.client !== undefined ? deps.client : sharedGscClient());
  const pause = () => (throttleMs > 0 ? sleep(throttleMs) : Promise.resolve());

  /** Marque un signe de vie sur la collecte (best effort : un échec d'écriture ne doit pas faire échouer l'import). */
  const beat = (runId: string, data: Record<string, unknown> = {}) =>
    prisma.seoSyncRun.update({ where: { id: runId }, data: { ...data, heartbeatAt: now() } }).catch(() => undefined);

  /** Reconstruit une fois les agrégats d'un site s'ils sont vides alors que `GscRow` ne l'est pas. Une erreur est journalisée, jamais propagée. */
  async function ensureAggregates(siteId: string): Promise<void> {
    try {
      if (await isPurgePending(siteId, "GSC")) return; // anciennes données en cours de suppression : rien à reconstruire
      if (await ensureGscAggregates(siteId)) log(`site ${siteId} : agrégats reconstruits depuis les lignes détaillées`);
    } catch (err) {
      log(`site ${siteId} : reconstruction des agrégats impossible (${err instanceof Error ? err.name : "inconnue"})`);
    }
  }

  /** Reconstruction automatique des agrégats manquants, site par site (deux lectures indexées par site : aucun balayage de GscRow). */
  async function ensureAllAggregates(): Promise<void> {
    try {
      const sites = await prisma.site.findMany({ select: { id: true } });
      for (const s of sites) await ensureAggregates(s.id);
    } catch (err) {
      log(`reconstruction des agrégats ignorée (${err instanceof Error ? err.name : "inconnue"})`);
    }
  }

  /** Dernier jour entièrement importé du site (GscDay « ALL » écrit en dernier dans la transaction du jour, ou dernier import réussi). */
  async function lastImportedDay(siteId: string): Promise<IsoDate | null> {
    const [row, lastRun] = await Promise.all([
      prisma.gscDay.findFirst({ where: { siteId, device: "ALL" }, orderBy: { date: "desc" }, select: { date: true } }),
      prisma.seoSyncRun.findFirst({ where: { siteId, source: "GSC", status: "SUCCESS" }, orderBy: { finishedAt: "desc" }, select: { rangeTo: true } }),
    ]);
    const rowDate = row?.date ?? null;
    const runDate = lastRun?.rangeTo ?? null;
    if (rowDate && runDate) return rowDate > runDate ? rowDate : runDate;
    return rowDate ?? runDate ?? null;
  }

  async function chooseKind(siteId: string): Promise<RunKind> {
    const done = await prisma.seoSyncRun.count({ where: { siteId, source: "GSC", kind: "BACKFILL", status: "SUCCESS" } });
    return done > 0 ? "DAILY" : "BACKFILL";
  }

  /**
   * Plage à importer maintenant. `empty` : rien à faire (historique déjà complet).
   * `catchup` : la relecture demandée pour le site (`gscCatchupFrom`), à effacer une fois la collecte quotidienne réussie.
   */
  async function planRange(siteId: string, kind: RunKind): Promise<{ from: IsoDate; to: IsoDate; empty: boolean; catchup?: string }> {
    const plan = await planUsualRange(siteId, kind);
    if (kind !== "DAILY") return plan;
    const asked = (await prisma.site.findUnique({ where: { id: siteId }, select: { gscCatchupFrom: true } }))?.gscCatchupFrom;
    if (!asked) return plan;
    if (!isIsoDate(asked)) return { ...plan, catchup: asked }; // illisible : effacée sans rien changer à la plage
    const floor = shiftDays(plan.to, -30); // même borne que le rattrapage des trous : une seule tranche, 30 jours au plus
    const from = asked < floor ? floor : asked;
    return { ...plan, from: from < plan.from ? from : plan.from, catchup: asked };
  }

  /** La plage habituelle : reprise de 16 mois, ou fenêtre quotidienne élargie aux trous des 30 derniers jours. */
  async function planUsualRange(siteId: string, kind: RunKind): Promise<{ from: IsoDate; to: IsoDate; empty: boolean }> {
    const end = lastAvailableDay(now());
    if (kind === "DAILY") {
      const normalFrom = shiftDays(end, -(DAILY_REIMPORT_DAYS - 1));
      const maxCatchupStart = shiftDays(end, -30);

      // Détection des trous (gap detection) dans les 30 derniers jours :
      // Recherche de trous intérieurs dans l'intervalle [maxCatchupStart, end]
      const [existingDays, successfulRuns] = await Promise.all([
        prisma.gscDay.findMany({
          where: { siteId, device: "ALL", date: { gte: maxCatchupStart, lte: end } },
          select: { date: true },
        }),
        prisma.seoSyncRun.findMany({
          where: { siteId, source: "GSC", status: "SUCCESS", rangeTo: { gte: maxCatchupStart } },
          select: { rangeFrom: true, rangeTo: true },
        }),
      ]);
      const knownDates = new Set(existingDays.map((r) => r.date));
      for (const r of successfulRuns) {
        if (r.rangeFrom && r.rangeTo) {
          const from = r.rangeFrom < maxCatchupStart ? maxCatchupStart : r.rangeFrom;
          const to = r.rangeTo > end ? end : r.rangeTo;
          for (let d = from; d <= to; d = shiftDays(d, 1)) {
            knownDates.add(d);
          }
        }
      }
      if (knownDates.size > 0) {
        // On ne cherche de trou qu'à partir de la première date connue (pour ne pas forcer le rattrapage sur un historique neuf)
        const earliestKnown = [...knownDates].sort()[0];
        let oldestMissing: string | null = null;
        for (let d = earliestKnown; d <= end; d = shiftDays(d, 1)) {
          if (!knownDates.has(d)) {
            oldestMissing = d;
            break;
          }
        }
        if (oldestMissing && oldestMissing < normalFrom) {
          const catchupFrom = shiftDays(oldestMissing, -(DAILY_REIMPORT_DAYS - 1));
          const effectiveFrom = catchupFrom < maxCatchupStart ? maxCatchupStart : catchupFrom;
          return { from: effectiveFrom, to: end, empty: false };
        }
      }

      const last = await lastImportedDay(siteId);
      // S'il y a un trou supérieur à la fenêtre quotidienne normale (interruption prolongée en fin) :
      // rattraper à partir du dernier jour importé (avec chevauchement des données révisées), borné à 30 jours au plus.
      if (last && last < normalFrom) {
        const catchupFrom = shiftDays(last, -(DAILY_REIMPORT_DAYS - 1));
        const effectiveFrom = catchupFrom < maxCatchupStart ? maxCatchupStart : catchupFrom;
        return { from: effectiveFrom, to: end, empty: false };
      }
      return { from: normalFrom, to: end, empty: false };
    }
    const start = shiftDays(shiftMonths(end, -BACKFILL_MONTHS), 1);
    const last = await lastImportedDay(siteId);
    const from = last && last >= start ? shiftDays(last, 1) : start;
    return from > end ? { from: end, to: end, empty: true } : { from, to: end, empty: false };
  }

  /** Décide si le site doit être traité maintenant. Abandonne au passage les collectes périmées. */
  async function gate(siteId: string, manual: boolean): Promise<"ok" | "already-running" | "done-today" | "cooldown"> {
    // Purge des anciennes données en cours : rien ne démarre, avant toute autre règle.
    if (await isPurgePending(siteId, "GSC")) return "already-running";
    const t = now();
    const active = await prisma.seoSyncRun.findMany({ where: { siteId, source: "GSC", ...REAL_RUNS, status: { in: ["RUNNING", "RETRYING"] } }, select: { id: true, startedAt: true, heartbeatAt: true } });
    if (active.some((r) => isRunAlive(r, t))) return "already-running";

    if (!manual) {
      const lastSuccess = await prisma.seoSyncRun.findFirst({ where: { siteId, source: "GSC", status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } });
      if (lastSuccess && todayIso(lastSuccess.startedAt) === todayIso(t)) return "done-today";
      const failures = await prisma.seoSyncRun.findMany({ where: { siteId, source: "GSC", status: "FAILED" }, orderBy: { startedAt: "desc" }, take: 5, select: { error: true, startedAt: true, finishedAt: true } });
      const lastFailure = failures.find((f) => f.error !== INTERRUPTED_MESSAGE);
      if (lastFailure && t.getTime() - (lastFailure.finishedAt ?? lastFailure.startedAt).getTime() < FAILED_COOLDOWN_MS) return "cooldown";
    }

    if (active.length > 0) {
      await prisma.seoSyncRun.updateMany({ where: { id: { in: active.map((r) => r.id) } }, data: { status: "FAILED", error: INTERRUPTED_MESSAGE, finishedAt: t } });
    }
    return "ok";
  }

  async function createRun(siteId: string) {
    const kind = await chooseKind(siteId);
    const plan = await planRange(siteId, kind);
    const t0 = now();
    return prisma.seoSyncRun.create({
      data: { siteId, source: "GSC", kind, status: "RUNNING", attempts: 1, rangeFrom: plan.from, rangeTo: kind === "DAILY" ? plan.to : null, startedAt: t0, heartbeatAt: t0 },
    });
  }

  /** Importe une tranche. Chaque jour est écrit dans sa propre transaction : lignes remplacées, puis agrégats, puis GscDay en dernier. */
  async function importChunk(client: GscClient, site: ReadySite, runId: string, range: DateRange, state: RunState): Promise<number> {
    const readProperty = async (property: string) => {
      const read = (dimensions: string[]) =>
        searchAnalyticsPaged(client, property, { startDate: range.from, endDate: range.to, dimensions, pageSize: deps.pageSize, beforeRequest: pause });
      return { rows: toGscRows(site.id, await read(ROW_DIMENSIONS)), totals: toDayTotals(await read(["date"]), await read(["date", "device"])) };
    };
    let { rows, totals } = await readProperty(site.gscProperty);
    const former = formerSource(site);
    let formerMissing = false;
    if (former) {
      try {
        const old = await readProperty(former.property);
        rows = mergeGscRows([...rows, ...old.rows.map((r) => ({ ...r, page: remapFormerPage(r.page, former) }))]);
        totals = mergeDayTotals(totals, old.totals);
      } catch (err) {
        // Propriété supprimée ou accès retiré : réessayer n'y change rien, et l'import du site ne doit pas s'arrêter pour elle.
        if (!(err instanceof GscPropertyUnavailableError)) throw err;
        formerMissing = true;
        log(`site ${site.id} : ancienne propriété inaccessible, tranche lue sans elle`);
      }
    }
    // Sans l'ancienne propriété, un jour déjà importé porte les chiffres des deux propriétés : le réécrire avec ceux de la seule
    // propriété en vigueur les ferait baisser. Hors de la fenêtre quotidienne (où Google révise encore ses chiffres), ces jours
    // sont laissés tels quels ; les jours jamais importés sont écrits normalement.
    const kept = new Set<string>();
    if (formerMissing) {
      const recentFrom = shiftDays(range.to, -(DAILY_REIMPORT_DAYS - 1));
      const known = await prisma.gscDay.findMany({ where: { siteId: site.id, device: "ALL", date: { gte: range.from, lt: recentFrom } }, select: { date: true } });
      for (const k of known) kept.add(k.date);
    }

    const byDay = new Map<string, GscRowData[]>();
    for (const r of rows) {
      const list = byDay.get(r.date);
      if (list) list.push(r);
      else byDay.set(r.date, [r]);
    }
    // Enregistrement de la réussite de l'import pour chaque date intérieure de la tranche publiée :
    // si Google a publié jusqu'à une date maximale mais ne renvoie aucune ligne pour un jour intermédiaire (zéro clic, zéro impression),
    // on enregistre un total ALL à 0 pour distinguer une journée importée sans trafic d'une journée non encore publiée.
    const returnedDays = [...new Set([...byDay.keys(), ...totals.keys()])].filter((d) => d >= range.from && d <= range.to).sort();
    if (returnedDays.length > 0) {
      const minDate = returnedDays[0];
      const maxDate = returnedDays[returnedDays.length - 1];
      for (let d = minDate; d <= maxDate; d = shiftDays(d, 1)) {
        if (!totals.has(d)) {
          totals.set(d, [{ device: "ALL", clicks: 0, impressions: 0, ctr: 0, position: 0 }]);
        }
      }
    }
    const inRange = [...new Set([...byDay.keys(), ...totals.keys()])].filter((d) => d >= range.from && d <= range.to).sort();
    const days = inRange.filter((d) => !kept.has(d));
    state.kept += inRange.length - days.length;

    let written = 0;
    for (const date of days) {
      const dayRows = byDay.get(date) ?? [];
      await prisma.$transaction(
        async (tx) => {
          // La collecte est-elle encore valide ? (journal supprimé ou purge annoncée = propriété changée : on n'écrit plus rien)
          await assertCollectStillValid(tx, runId, site.id, "GSC");
          await tx.gscRow.deleteMany({ where: { siteId: site.id, date } });
          for (let i = 0; i < dayRows.length; i += ROW_INSERT_BATCH) await tx.gscRow.createMany({ data: dayRows.slice(i, i + ROW_INSERT_BATCH) });
          // Agrégats du jour recalculés depuis les lignes qui viennent d'être écrites (vidés si le jour n'a plus de lignes).
          await replaceDayAggregates(tx, site.id, date);
          // Totaux du jour remplacés en bloc (un appareil disparu est supprimé) ; « ALL » écrit en dernier = marqueur de reprise.
          const dayTotals = totals.get(date) ?? [];
          if (dayTotals.length > 0) {
            await tx.gscDay.deleteMany({ where: { siteId: site.id, date } });
            const ordered = [...dayTotals.filter((t) => t.device !== "ALL"), ...dayTotals.filter((t) => t.device === "ALL")];
            for (const t of ordered) {
              await tx.gscDay.create({ data: { siteId: site.id, date, device: t.device, clicks: t.clicks, impressions: t.impressions, ctr: t.ctr, position: t.position } });
            }
          }
        },
        { timeout: 120_000, maxWait: 30_000 },
      );
      await beat(runId); // un jour de plus d'écrit : la collecte est vivante
      written += dayRows.length;
      state.rows += dayRows.length;
    }
    log(`site ${site.id} tranche ${range.from}…${range.to} : ${written} lignes`);
    return written;
  }

  /** Une tentative : calcule la plage (reprise après la dernière date importée) puis importe tranche par tranche. */
  async function attempt(client: GscClient, site: ReadySite, runId: string, kind: RunKind, state: RunState): Promise<void> {
    const plan = await planRange(site.id, kind);
    state.kept = 0;
    const chunks = plan.empty ? [] : kind === "BACKFILL" ? splitRange(plan.from, plan.to, chunkDays) : [{ from: plan.from, to: plan.to }];
    await prisma.seoSyncRun.update({ where: { id: runId }, data: { rangeFrom: plan.from, ...(kind === "DAILY" ? { rangeTo: plan.to } : {}), heartbeatAt: now() } });
    for (const chunk of chunks) {
      await beat(runId); // début de tranche
      await importChunk(client, site, runId, chunk, state);
      await prisma.seoSyncRun.update({ where: { id: runId }, data: { rangeTo: chunk.to, rowCount: state.rows, heartbeatAt: now() } });
    }
    if (plan.empty) await prisma.seoSyncRun.update({ where: { id: runId }, data: { rangeTo: plan.to, heartbeatAt: now() } });
    // Relecture demandée : faite. Effacée seulement si elle n'a pas été redemandée entre-temps pour un autre jour.
    // Elle reste en attente si l'ancienne propriété, inaccessible, a fait laisser des jours tels quels : ces jours n'ont pas reçu
    // les chiffres de la propriété en vigueur. Au-delà de trente jours, le jour demandé n'est plus à portée : elle est abandonnée.
    if (plan.catchup) {
      const stillOwed = state.kept > 0 && isIsoDate(plan.catchup) && plan.catchup >= shiftDays(plan.to, -30);
      if (stillOwed) log(`site ${site.id} : relecture depuis le ${plan.catchup} gardée en attente (ancienne propriété inaccessible)`);
      else await prisma.site.updateMany({ where: { id: site.id, gscCatchupFrom: plan.catchup }, data: { gscCatchupFrom: null } });
    }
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

  /** Les tentatives d'une collecte (3 au plus), jusqu'à SUCCESS ou FAILED. Ne lève pas pour une erreur d'import. */
  async function runSeries(client: GscClient, site: ReadySite, runId: string, kind: RunKind): Promise<{ rows: number; ok: boolean }> {
    const state: RunState = { rows: 0, kept: 0 };
    for (let n = 1; n <= MAX_ATTEMPTS; n++) {
      try {
        await attempt(client, site, runId, kind, state);
        await prisma.seoSyncRun.update({ where: { id: runId }, data: { status: "SUCCESS", error: null, rowCount: state.rows, finishedAt: now(), heartbeatAt: now() } });
        return { rows: state.rows, ok: true };
      } catch (err) {
        if (await isCancelled(err, runId)) {
          // Journal supprimé par un changement de propriété : rien à consigner ni à relancer, la purge nettoie le reste.
          log(`site ${site.id} : ${new CollectCancelledError().message}`);
          return { rows: state.rows, ok: true };
        }
        const message = safeErrorMessage(err);
        log(`site ${site.id} tentative ${n}/${MAX_ATTEMPTS} en échec : ${message}`);
        if (n >= MAX_ATTEMPTS) {
          await prisma.seoSyncRun.update({ where: { id: runId }, data: { status: "FAILED", error: message, rowCount: state.rows, finishedAt: now(), heartbeatAt: now() } }).catch(() => {});
          return { rows: state.rows, ok: false };
        }
        await prisma.seoSyncRun.update({ where: { id: runId }, data: { status: "RETRYING", attempts: n + 1, error: message, rowCount: state.rows, heartbeatAt: now() } }).catch(() => {});
        await sleep(backoff[Math.min(n - 1, backoff.length - 1)] ?? 0);
        await beat(runId, { status: "RUNNING" });
      }
    }
    return { rows: state.rows, ok: false };
  }

  /** Import de tous les sites actifs, l'un après l'autre. */
  async function runGscImports(): Promise<ImportSummary> {
    const summary: ImportSummary = { sites: 0, rows: 0, failures: 0 };
    await ensureAllAggregates(); // avant de résoudre le client : fonctionne même sans GSC_CREDENTIALS
    let client: GscClient | null;
    try {
      client = resolveClient();
    } catch (err) {
      log(`import ignoré : ${safeErrorMessage(err)}`);
      return summary;
    }
    if (!client) return summary;

    const sites = await prisma.site.findMany({ where: { archivedAt: null, gscProperty: { not: null } }, select: { id: true, gscProperty: true, gscFormerProperty: true, domain: true }, orderBy: { createdAt: "asc" } });
    for (const s of sites) {
      const property = s.gscProperty?.trim();
      if (!property || inFlight.has(s.id)) continue;
      inFlight.add(s.id);
      try {
        if ((await gate(s.id, false)) !== "ok") continue;
        const run = await createRun(s.id);
        const result = await runSeries(client, { id: s.id, gscProperty: property, gscFormerProperty: s.gscFormerProperty, domain: s.domain }, run.id, run.kind);
        summary.sites++;
        summary.rows += result.rows;
        if (!result.ok) summary.failures++;
      } catch (err) {
        summary.sites++;
        summary.failures++;
        log(`site ${s.id} : erreur inattendue (${err instanceof Error ? err.name : "inconnue"})`);
      } finally {
        inFlight.delete(s.id);
      }
    }
    return summary;
  }

  /**
   * Relance manuelle « maintenant » : crée la ligne RUNNING de façon synchrone, puis poursuit l'import en tâche de fond.
   * Ignore la règle « une seule réussite par jour ».
   */
  async function requestGscSync(siteId: string): Promise<SyncRequestResult> {
    const refuse = (reason: SyncRefusal): SyncRequestResult => ({ started: false, runId: null, reason });
    if (inFlight.has(siteId)) return refuse("already-running");
    if (await isPurgePending(siteId, "GSC")) return refuse("already-running"); // avant toute autre logique
    inFlight.add(siteId);
    let handedOver = false;
    try {
      const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, gscProperty: true, gscFormerProperty: true, domain: true, archivedAt: true } });
      if (!site) return refuse("not-found");
      if (site.archivedAt) return refuse("archived");
      const property = site.gscProperty?.trim();
      if (!property) return refuse("no-property");
      await ensureAggregates(siteId);
      const client = resolveClient();
      if (!client) return refuse("not-configured");
      if ((await gate(siteId, true)) !== "ok") return refuse("already-running");

      const run = await createRun(siteId);
      handedOver = true;
      const job: Promise<void> = runSeries(client, { id: siteId, gscProperty: property, gscFormerProperty: site.gscFormerProperty, domain: site.domain }, run.id, run.kind)
        .then(
          () => undefined,
          (err) => log(`site ${siteId} : erreur inattendue (${err instanceof Error ? err.name : "inconnue"})`),
        )
        .finally(() => {
          inFlight.delete(siteId);
          background.delete(job);
        });
      background.add(job);
      return { started: true, runId: run.id, reason: null };
    } finally {
      if (!handedOver) inFlight.delete(siteId);
    }
  }

  /** Attend la fin des collectes lancées en tâche de fond par `requestGscSync` (utile aux tests). */
  async function whenIdle(): Promise<void> {
    while (background.size > 0) await Promise.all([...background]);
  }

  return { runGscImports, requestGscSync, whenIdle };
}

/** Import quotidien de tous les sites (appelé par le worker, sans argument). */
export async function runGscImports(deps?: GscImportDeps): Promise<ImportSummary> {
  return createGscImporter(deps).runGscImports();
}

/** Relance manuelle d'un site (route POST /api/seo/[siteId]/search-console/sync). */
export async function requestGscSync(siteId: string, deps?: GscImportDeps): Promise<SyncRequestResult> {
  return createGscImporter(deps).requestGscSync(siteId);
}
