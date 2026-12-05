import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";

/**
 * Purge des données importées d'un site au changement de propriété Search Console / GA4.
 *
 * Un très gros site (plus d'un million de lignes `GscRow`) ne peut pas être vidé dans la transaction de mise à jour :
 * SQLite (better-sqlite3) est synchrone et le processus web resterait figé plusieurs minutes. Le principe :
 *
 *  1. `updateSite` met le site à jour, supprime les journaux de collecte de la source et pose un MARQUEUR de purge,
 *     le tout dans une transaction courte (quelques millisecondes) ;
 *  2. la suppression des gros tableaux se fait ensuite HORS transaction, par petits lots, en rendant la main à la boucle
 *     d'événements entre deux lots ;
 *  3. tant que le marqueur existe, aucune collecte de la source ne démarre pour ce site et aucune collecte en vol n'écrit :
 *     les données de la nouvelle propriété ne peuvent donc jamais se mélanger à celles de l'ancienne ;
 *  4. le marqueur est retiré EN DERNIER. S'il reste (erreur, processus arrêté), son signe de vie vieillit et le worker
 *     reprend la purge (`runPendingPurges`).
 *
 * Le marqueur est une ligne `SeoSyncRun` (source GSC ou GA4, kind BACKFILL, status RUNNING) avec `attempts = 0` : les vraies
 * collectes ont toujours `attempts >= 1`. Aucune migration de schéma n'est nécessaire. Toute lecture du journal des
 * collectes doit donc appliquer `REAL_RUNS` (`{ attempts: { gt: 0 } }`) pour ignorer les marqueurs.
 * Un seul marqueur par (site, source) ; supprimer le site le supprime en cascade.
 */

export type PurgeSource = "GSC" | "GA4";

/** Message lisible porté par la ligne-marqueur. */
export const PURGE_MARKER_MESSAGE = "Purge des anciennes données en cours.";
/** Lignes supprimées par lot : better-sqlite3 bloque la boucle d'événements le temps d'un lot, il doit rester court. */
export const PURGE_BATCH_ROWS = 500;
/** Durée visée d'un lot (ms) quand la taille n'est pas imposée : better-sqlite3 est synchrone, un lot bloque la boucle d'événements. */
export const PURGE_TARGET_BATCH_MS = 150;
export const PURGE_BATCH_MIN = 50;
export const PURGE_BATCH_MAX = 5_000;
/** Pause entre deux lots (ms) : laisse passer les requêtes du site web. */
export const PURGE_PAUSE_MS = 5;
/** Signe de vie plus ancien que ceci (ms) : le processus qui purgeait est mort, le worker reprend. */
export const PURGE_STALE_MS = 2 * 60_000;

/** Filtre Prisma qui exclut les marqueurs de purge des lectures du journal des collectes. */
export const REAL_RUNS = { attempts: { gt: 0 } } as const;

/**
 * Tables vidées par source, dans l'ordre (la plus grosse d'abord). Liste blanche : les noms ne viennent jamais d'une saisie.
 * `SeoCtrCurve` (courbe de clics calibrée) est calculée sur les données Search Console : elle part avec elles et sera recalculée
 * sur la nouvelle propriété.
 */
export const PURGE_TABLES: Record<PurgeSource, readonly string[]> = {
  GSC: ["GscRow", "GscQueryDay", "GscPageDay", "GscCountryDay", "GscDay", "SeoCtrCurve"],
  GA4: ["Ga4DailyPage"],
};

/** Levée quand une collecte découvre que ses données ont été purgées : elle s'arrête sans rien écrire. */
export class CollectCancelledError extends Error {
  constructor() {
    super("Collecte annulée : les données du site ont été purgées (changement de propriété). Une nouvelle collecte repartira de zéro.");
    this.name = "CollectCancelledError";
  }
}

type Db = Prisma.TransactionClient | typeof prisma;

/** Marqueur de purge en cours pour ce site et cette source ? (une requête indexée) */
export async function isPurgePending(siteId: string, source: PurgeSource, db: Db = prisma): Promise<boolean> {
  return (await db.seoSyncRun.count({ where: { siteId, source, attempts: 0 } })) > 0;
}

/** Purges en cours d'un site, source par source. */
export async function getPurgeState(siteId: string): Promise<{ gsc: boolean; ga4: boolean }> {
  const markers = await prisma.seoSyncRun.findMany({ where: { siteId, attempts: 0 }, select: { source: true } });
  return { gsc: markers.some((m) => m.source === "GSC"), ga4: markers.some((m) => m.source === "GA4") };
}

/**
 * Pose le marqueur dans la transaction de mise à jour du site, sans doublon : si un marqueur existe déjà (deuxième
 * changement pendant une purge), la purge en cours vide tout le site pour cette source. Renvoie true si un marqueur a été créé.
 */
export async function schedulePurge(tx: Prisma.TransactionClient, siteId: string, source: PurgeSource, now: Date = new Date()): Promise<boolean> {
  if (await tx.seoSyncRun.findFirst({ where: { siteId, source, attempts: 0 }, select: { id: true } })) return false;
  await tx.seoSyncRun.create({
    data: { siteId, source, kind: "BACKFILL", status: "RUNNING", attempts: 0, error: PURGE_MARKER_MESSAGE, startedAt: now, heartbeatAt: now },
  });
  return true;
}

/**
 * À appeler dans la transaction d'écriture d'une collecte : sa ligne `SeoSyncRun` doit exister encore et aucune purge ne doit
 * être annoncée. Sinon la propriété du site a changé entre-temps et la collecte s'arrête (`CollectCancelledError`).
 */
export async function assertCollectStillValid(tx: Prisma.TransactionClient, runId: string, siteId: string, source: PurgeSource): Promise<void> {
  const run = await tx.seoSyncRun.findUnique({ where: { id: runId }, select: { id: true } });
  if (!run || (await tx.seoSyncRun.count({ where: { siteId, source, attempts: 0 } })) > 0) throw new CollectCancelledError();
}

export interface PurgeOptions {
  /** Lignes par lot (défaut `PURGE_BATCH_ROWS`). */
  batchRows?: number;
  /** Pause entre deux lots en ms (défaut `PURGE_PAUSE_MS`). */
  pauseMs?: number;
  /** Horloge du signe de vie. */
  now?: () => Date;
  log?: (message: string) => void;
}

const defaultLog = (message: string) => console.log(`[purge] ${message}`);
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Purges en cours dans CE processus (clé « site:source ») : garde-fou contre un double lancement. */
const running = new Map<string, Promise<boolean>>();
let backgroundEnabled = true;

/** Pour les tests : désactive (ou réactive) le lancement automatique de `startPurgeInBackground`. */
export function setBackgroundPurgeEnabled(enabled: boolean): void {
  backgroundEnabled = enabled;
}

/** Attend la fin des purges lancées dans ce processus (tests, arrêt propre). */
export async function whenPurgesIdle(): Promise<void> {
  while (running.size > 0) await Promise.allSettled([...running.values()]);
}

async function doPurge(siteId: string, source: PurgeSource, opts: PurgeOptions): Promise<boolean> {
  // Taille imposée (tests) : fixe. Sinon elle s'adapte à la durée mesurée des lots (tables à index lourds : un lot de 2 000 lignes de GscRow bloquait ~1 s).
  const fixed = opts.batchRows !== undefined;
  let batch = Math.max(1, Math.floor(opts.batchRows ?? PURGE_BATCH_ROWS));
  const pauseMs = opts.pauseMs ?? PURGE_PAUSE_MS;
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? defaultLog;

  const marker = await prisma.seoSyncRun.findFirst({ where: { siteId, source, attempts: 0 }, select: { id: true } });
  if (!marker) return true; // rien à purger

  let deleted = 0;
  for (const table of PURGE_TABLES[source]) {
    for (;;) {
      // Nom de table issu de la liste blanche ci-dessus ; siteId et taille de lot en paramètres.
      const t0 = performance.now();
      const n = await prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE rowid IN (SELECT rowid FROM "${table}" WHERE siteId = ? LIMIT ?)`, siteId, batch);
      if (n === 0) break;
      if (!fixed) {
        const elapsed = Math.max(1, performance.now() - t0);
        batch = Math.min(PURGE_BATCH_MAX, Math.max(PURGE_BATCH_MIN, Math.round((batch * PURGE_TARGET_BATCH_MS) / elapsed)));
      }
      deleted += n;
      // Signe de vie ; marqueur disparu (site supprimé, autre processus arrivé au bout) : on s'arrête.
      const beat = await prisma.seoSyncRun.updateMany({ where: { id: marker.id }, data: { heartbeatAt: now() } });
      if (beat.count === 0) return false;
      if (pauseMs >= 0) await pause(pauseMs); // rend la main à la boucle d'événements
    }
  }
  await prisma.seoSyncRun.deleteMany({ where: { id: marker.id } }); // EN DERNIER
  log(`site ${siteId} (${source}) : ${deleted} ligne(s) supprimée(s), purge terminée`);
  return true;
}

/**
 * Vide les tables de la source pour le site par lots, puis retire le marqueur. Les erreurs sont propagées : le marqueur reste
 * et le worker reprendra. Renvoie false si une purge de ce site/source tourne déjà dans ce processus ou si le marqueur a disparu.
 */
export async function runPurge(siteId: string, source: PurgeSource, opts: PurgeOptions = {}): Promise<boolean> {
  const key = `${siteId}:${source}`;
  if (running.has(key)) return false;
  const job = doPurge(siteId, source, opts);
  running.set(key, job);
  try {
    return await job;
  } finally {
    running.delete(key);
  }
}

/** Lance les purges des sources données sans attendre. Les erreurs sont journalisées, jamais propagées. */
export function startPurgeInBackground(siteId: string, sources: PurgeSource[], opts: PurgeOptions = {}): void {
  if (!backgroundEnabled) return;
  const log = opts.log ?? defaultLog;
  for (const source of sources) {
    if (running.has(`${siteId}:${source}`)) continue;
    void runPurge(siteId, source, opts).catch((err) => {
      log(`site ${siteId} (${source}) : purge interrompue (${err instanceof Error ? err.name : "inconnue"}), le worker la reprendra`);
    });
  }
}

/**
 * Pour le worker : reprend les purges dont le signe de vie est périmé (processus arrêté). Une requête indexée quand il n'y a
 * rien à faire. Renvoie le nombre de purges menées à terme.
 */
export async function runPendingPurges(opts: PurgeOptions & { staleMs?: number } = {}): Promise<number> {
  const now = (opts.now ?? (() => new Date()))();
  const limit = new Date(now.getTime() - (opts.staleMs ?? PURGE_STALE_MS));
  const log = opts.log ?? defaultLog;
  const stale = await prisma.seoSyncRun.findMany({
    where: { attempts: 0, status: "RUNNING", OR: [{ heartbeatAt: { lt: limit } }, { heartbeatAt: null, startedAt: { lt: limit } }] },
    select: { siteId: true, source: true },
  });
  let done = 0;
  for (const m of stale) {
    try {
      if (await runPurge(m.siteId, m.source, opts)) done++;
    } catch (err) {
      log(`site ${m.siteId} (${m.source}) : reprise de la purge en échec (${err instanceof Error ? err.name : "inconnue"})`);
    }
  }
  return done;
}
