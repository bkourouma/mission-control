/**
 * Exécution des séries de mesures PageSpeed d'un site (volet vitesse).
 *
 * - Une mesure par site x URL x appareil (MOBILE puis DESKTOP) x jour UTC (Africa/Abidjan = UTC+0) ; les mesures du jour
 *   déjà présentes SANS erreur sont sautées (une seule lecture groupée), sauf avec `force`. Une ligne du jour EN ERREUR
 *   ne compte pas comme « déjà mesurée » : la série suivante la retente et la remplace.
 * - Une mesure forcée qui échoue ne remplace jamais une ligne du jour sans erreur : la bonne ligne est gardée et l'échec
 *   est signalé dans le résumé (`failed`, `message`).
 * - Une page en échec n'arrête pas les autres ; le quota de l'API arrête la série (rien n'est écrit pour le reste).
 * - Une seule série à la fois par site dans ce processus (`isSpeedSeriesRunning`).
 * - Borne de 45 min (`DEFAULT_DEADLINE_MS`) : elle est vérifiée AVANT chaque appel, donc la série peut la dépasser de
 *   quelques minutes (durée du dernier appel, nouvelles tentatives et temps d'attente compris).
 * - Portée : le verrou « une série par site », la file du client et le compteur « forcer » valent PAR PROCESSUS. Le worker
 *   et le serveur web peuvent donc consommer le quota de l'API en parallèle ; l'unicité en base
 *   (site x URL x appareil x date) évite les doublons de lignes.
 * - Le site est relu toutes les `SITE_RECHECK_EVERY` mesures : supprimé ou archivé en cours de série, la série s'arrête
 *   proprement (`stoppedBy: "site"`), les mesures déjà écrites sont conservées. Une erreur de clé étrangère (P2003) à
 *   l'écriture (site supprimé entre deux relectures) arrête la série de la même façon, avec une seule ligne de journal.
 * - Aucune exception pour une erreur métier ou d'écriture : le message est consigné SANS secret.
 */
import { requestReevaluationForLatestAudit } from "../audit/speed-reevaluate";
import { SPEED_DEVICES, type SpeedDevice } from "../audit/types-speed";
import { redactSecret, runPagespeed } from "./pagespeed-client";
import { chooseSpeedPages, isSpeedUrlOnDomain, normalizeSpeedUrl, speedUrlKey } from "./pages";
import { parsePagespeedResponse } from "./parse";
import { errorToRowFields, parsedToRowFields, type MeasureRowFields } from "./rows";
import type { PagespeedClient } from "./types";

export type SpeedSeriesSummary = {
  planned: number; // couples page x appareil prévus (ceux déjà mesurés sans erreur sont comptés, puis sautés)
  measured: number; // mesures enregistrées sans erreur
  skipped: number; // déjà mesurées aujourd'hui (ou écrites entre-temps par un autre processus)
  failed: number; // enregistrées avec une erreur, ou non écrites
  stoppedBy: "quota" | "deadline" | "site" | null;
  message: string | null;
};

export type SpeedSeriesOptions = {
  auditId?: string;
  urls?: string[];
  force?: boolean;
  client?: PagespeedClient;
  deadlineMs?: number;
  now?: () => Date;
};

const DEFAULT_DEADLINE_MS = 45 * 60 * 1000;
/** Le site est relu (existence, non archivé) toutes les N mesures. */
const SITE_RECHECK_EVERY = 10;
const SITE_GONE_MESSAGE = "Le site a été supprimé ou archivé pendant la série : les mesures sont interrompues.";
const ALREADY_RUNNING_MESSAGE = "Une mesure de vitesse est déjà en cours pour ce site.";
/** Au plus 10 mesures (couples page x appareil) forcées par jour et par site. */
export const MAX_FORCED_PER_DAY = 10;

const running = new Set<string>();

/** Une série est-elle en cours pour ce site, dans ce processus ? */
export function isSpeedSeriesRunning(siteId: string): boolean {
  return running.has(siteId);
}

const emptySummary = (message: string | null = null): SpeedSeriesSummary => ({
  planned: 0,
  measured: 0,
  skipped: 0,
  failed: 0,
  stoppedBy: null,
  message,
});

/** Consigne une erreur sans jamais laisser passer la clé d'API ni une adresse portant « key=… ». */
function logError(context: string, err: unknown): void {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  console.error(`[vitesse] ${context} : ${redactSecret(raw, process.env.PAGESPEED_API_KEY).slice(0, 300)}`);
}

const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === "P2002";
const isForeignKeyViolation = (err: unknown) => (err as { code?: string } | null)?.code === "P2003";

const todayUtc = (now: Date) => now.toISOString().slice(0, 10);

/** URL normalisées, du domaine du site, sans doublon. */
function cleanUrls(urls: string[], domain: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of urls) {
    const url = normalizeSpeedUrl(raw);
    if (!url || !isSpeedUrlOnDomain(url, domain)) continue;
    const key = speedUrlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(url);
  }
  return out;
}

/** Mesure les pages du site (mobile puis ordinateur) et enregistre une ligne par couple. Ne lève jamais. */
export async function runSpeedSeries(siteId: string, opts: SpeedSeriesOptions = {}): Promise<SpeedSeriesSummary> {
  // Prise du verrou AVANT tout `await` : deux demandes simultanées ne peuvent pas passer toutes les deux.
  if (running.has(siteId)) return emptySummary(ALREADY_RUNNING_MESSAGE);
  running.add(siteId);
  const summary = emptySummary();
  try {
    const { prisma } = await import("@/lib/db");
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true, archivedAt: true } });
    if (!site || site.archivedAt) return summary;

    const now = opts.now ?? (() => new Date());
    const startedAt = now().getTime();
    const deadlineMs = opts.deadlineMs ?? DEFAULT_DEADLINE_MS;
    const client: PagespeedClient = opts.client ?? { run: (url, device) => runPagespeed(url, device) };
    const date = todayUtc(now());

    const urls = cleanUrls(opts.urls ?? (await chooseSpeedPages(siteId)), site.domain);
    summary.planned = urls.length * SPEED_DEVICES.length;
    if (urls.length === 0) return summary;

    // Une seule lecture groupée des mesures du jour : `good` = sans erreur (sautées), `errored` = en erreur (retentées).
    const good = new Set<string>();
    const errored = new Set<string>();
    {
      const rows = await prisma.pageSpeedMeasure.findMany({ where: { siteId, date, url: { in: urls } }, select: { url: true, device: true, error: true } });
      for (const r of rows) (r.error === null ? good : errored).add(`${r.device}|${r.url}`);
    }

    const write = async (fields: MeasureRowFields): Promise<void> => {
      const { url, device } = fields;
      const data = { ...fields, fetchedAt: now() };
      if (opts.force || errored.has(`${device}|${url}`)) {
        await prisma.pageSpeedMeasure.upsert({
          where: { siteId_url_device_date: { siteId, url, device, date } },
          create: { ...data, siteId, auditId: opts.auditId ?? null },
          update: { ...data, ...(opts.auditId ? { auditId: opts.auditId } : {}) },
        });
      } else {
        await prisma.pageSpeedMeasure.create({ data: { ...data, siteId, auditId: opts.auditId ?? null } });
      }
    };

    let attempts = 0; // appels PageSpeed lancés
    const stopSiteGone = () => {
      summary.stoppedBy = "site";
      summary.message = SITE_GONE_MESSAGE;
    };

    outer: for (const url of urls) {
      for (const device of SPEED_DEVICES as readonly SpeedDevice[]) {
        if (!opts.force && good.has(`${device}|${url}`)) {
          summary.skipped++;
          continue;
        }
        if (now().getTime() > startedAt + deadlineMs) {
          summary.stoppedBy = "deadline";
          summary.message = "Le délai maximal de la série de mesures est dépassé : la série reprendra plus tard.";
          break outer;
        }
        if (attempts > 0 && attempts % SITE_RECHECK_EVERY === 0) {
          const current = await prisma.site.findUnique({ where: { id: siteId }, select: { archivedAt: true } });
          if (!current || current.archivedAt) {
            stopSiteGone();
            break outer;
          }
        }
        attempts++;
        let fields: MeasureRowFields;
        try {
          const result = await client.run(url, device);
          if (!result.ok && result.reason === "quota") {
            summary.stoppedBy = "quota";
            summary.message = redactSecret(result.message, process.env.PAGESPEED_API_KEY);
            break outer;
          }
          fields = result.ok
            ? parsedToRowFields(url, device, date, parsePagespeedResponse(result.body))
            : errorToRowFields(url, device, date, redactSecret(result.message, process.env.PAGESPEED_API_KEY));
        } catch (err) {
          logError(`mesure impossible (${device})`, err);
          summary.failed++;
          continue;
        }
        if (opts.force && fields.error && good.has(`${device}|${url}`)) {
          // Une mesure forcée en échec ne remplace jamais une ligne du jour sans erreur.
          summary.failed++;
          summary.message ??= "Une mesure forcée a échoué : la mesure du jour déjà enregistrée a été conservée.";
          continue;
        }
        try {
          await write(fields);
          if (fields.error) summary.failed++;
          else summary.measured++;
        } catch (err) {
          if (isUniqueViolation(err)) {
            summary.skipped++; // écrite entre-temps par un autre processus (worker / web)
          } else if (isForeignKeyViolation(err)) {
            // Site supprimé pendant la série : une seule ligne de journal, arrêt sans exception.
            logError("site supprimé pendant la série, arrêt", err);
            stopSiteGone();
            break outer;
          } else {
            logError(`écriture impossible (${device})`, err);
            summary.failed++;
          }
        }
      }
    }
    return summary;
  } catch (err) {
    logError("série interrompue", err);
    return summary;
  } finally {
    running.delete(siteId);
  }
}

// --- Limite des mesures forcées -------------------------------------------------------------------------------------
// Compteur EN MÉMOIRE, par site et par jour UTC : il repart à zéro au redémarrage du processus (assumé, d'où
// `resetsOnRestart: true` dans la réponse). Il protège le quota de l'API contre les clics répétés, pas contre un abus.
const forceCounters = new Map<string, { day: string; used: number }>();

export type ForceUsage = { used: number; max: number; resetsOnRestart: true };

export function getForceUsage(siteId: string, now: Date = new Date()): ForceUsage {
  const entry = forceCounters.get(siteId);
  const used = entry && entry.day === todayUtc(now) ? entry.used : 0;
  return { used, max: MAX_FORCED_PER_DAY, resetsOnRestart: true };
}

/** Réservé aux tests. */
export function __resetForceCounters(): void {
  forceCounters.clear();
}

export type RequestSpeedMeasureResult =
  | { status: "started"; planned: number; alreadyMeasured: number; forceLimit: ForceUsage }
  | { status: "nothing"; planned: 0; alreadyMeasured: number; message: string; forceLimit: ForceUsage }
  | { status: "refused"; code: 404 | 400 | 409 | 429; message: string };

export type RequestSpeedMeasureDeps = {
  now?: () => Date;
  client?: PagespeedClient;
  deadlineMs?: number;
  runSeries?: typeof runSpeedSeries;
};

const refuse = (code: 404 | 400 | 409 | 429, message: string): RequestSpeedMeasureResult => ({ status: "refused", code, message });

/** Valide la demande puis lance la série en tâche de fond, sans l'attendre. */
export async function requestSpeedMeasure(
  siteId: string,
  input: { url?: string; force?: boolean },
  deps: RequestSpeedMeasureDeps = {},
): Promise<RequestSpeedMeasureResult> {
  const now = deps.now ?? (() => new Date());
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true, archivedAt: true } });
  if (!site) return refuse(404, "Site introuvable.");
  if (site.archivedAt) return refuse(400, "Ce site est archivé : plus aucune mesure n'est faite.");
  if (isSpeedSeriesRunning(siteId)) return refuse(409, ALREADY_RUNNING_MESSAGE);

  let urls: string[];
  if (input.url !== undefined) {
    const url = normalizeSpeedUrl(input.url);
    if (!url) return refuse(400, "L'adresse indiquée n'est pas valide.");
    if (!isSpeedUrlOnDomain(url, site.domain)) return refuse(400, "L'adresse indiquée n'appartient pas au domaine de ce site.");
    urls = [url];
  } else {
    urls = cleanUrls(await chooseSpeedPages(siteId), site.domain);
  }

  // Nouvelle vérification : une autre demande a pu démarrer pendant la lecture des pages.
  if (isSpeedSeriesRunning(siteId)) return refuse(409, ALREADY_RUNNING_MESSAGE);

  const date = now();
  const total = urls.length * SPEED_DEVICES.length;
  // Couples déjà mesurés aujourd'hui sans erreur : une série sans « forcer » les saute.
  let alreadyMeasured = 0;
  if (!input.force && urls.length > 0) {
    const done = await prisma.pageSpeedMeasure.findMany({
      where: { siteId, date: todayUtc(date), url: { in: urls }, error: null },
      select: { url: true, device: true },
    });
    alreadyMeasured = new Set(done.map((r) => `${r.device}|${r.url}`)).size;
  }
  const planned = total - alreadyMeasured;
  if (!input.force && planned === 0) {
    return { status: "nothing", planned: 0, alreadyMeasured, message: "Toutes les pages ont déjà été mesurées aujourd'hui.", forceLimit: getForceUsage(siteId, date) };
  }
  if (input.force) {
    const usage = getForceUsage(siteId, date);
    if (usage.used + planned > MAX_FORCED_PER_DAY) {
      return refuse(429, `La limite de ${MAX_FORCED_PER_DAY} mesures forcées par jour pour ce site est atteinte.`);
    }
    forceCounters.set(siteId, { day: todayUtc(date), used: usage.used + planned });
  }

  const runSeries = deps.runSeries ?? runSpeedSeries;
  // Après la fin de la série (jamais avant la réponse) : au moins une mesure sans erreur => réévaluation du dernier audit lisible.
  void runSeries(siteId, { urls, force: input.force === true, client: deps.client, deadlineMs: deps.deadlineMs, now: deps.now })
    .then(async (summary) => {
      if (summary && summary.measured > 0) await requestReevaluationForLatestAudit(siteId, now());
    })
    .catch((err: unknown) => logError("série en tâche de fond", err));
  return { status: "started", planned, alreadyMeasured, forceLimit: getForceUsage(siteId, date) };
}
