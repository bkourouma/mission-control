import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { finalizeAudit } from "./checks-run";
import type { AuditStore, CrawlContext, CrawlResult, CrawlSite, GuardedFetcher, PageRenderer } from "./crawl-types";
import { createScopeMatcher } from "./crawl-url";
import { FetchGuardError, buildUserAgent, createGuardedFetcher, type GuardedFetcherOptions } from "./fetch-guard";
import { isAuditRunning, touchAudit } from "./job-queue";
import { createPrismaAuditStore } from "./persist";
import type { PageRendererOptions } from "./render";
import { CHROMIUM_MISSING_MESSAGE, resolveChromiumPath } from "./render-path";
import { applyRetention } from "./retention";
import { buildSettingsSnapshot, getAuditSettings, loadCredentials } from "./schedule-settings";
import { requestReevaluationIfMeasured, runSpeedMeasures } from "./speed-run";

/**
 * Job d'un audit (lot 1) : enchaîne exploration, contrôles, vitesse et rétention pour un audit DÉJÀ pris (RUNNING) par
 * `claimNextAudit`. Règles :
 * - tout passage d'état en échec est un `updateMany` conditionnel à RUNNING : on n'écrase jamais CANCELED ni SUCCESS ;
 * - les identifiants HTTP restent en mémoire : jamais dans un journal, un message, `settingsSnapshot` ni `siteFacts` ;
 * - la vitesse et la rétention ne bloquent jamais un audit réussi ;
 * - Chromium est fermé juste après l'exploration (avant contrôles, vitesse, rétention) : il n'occupe pas la mémoire pendant les
 *   longues étapes suivantes (le `finally` reste un filet : la fermeture est idempotente) ;
 * - la série PageSpeed (jusqu'à 45 min) ne bloque pas la file : l'audit est SUCCESS après finalizeAudit, le job rend alors la
 *   main et la série part DÉTACHÉE dans une file de module, une série à la fois pour tout le worker (`speedQueue`). Choix : c'est
 *   le plus simple (aucun changement du worker ni de la file d'audits), sûr (la série n'écrit que des mesures, jamais l'état de
 *   l'audit, et ne lève jamais) et économe (Chromium est fermé : un crawl suivant et une série coexistent, jamais deux séries).
 *   À l'arrêt du worker, `interruptRunningAudit` vide les séries pas encore commencées (`dropPendingSpeedSeries`) ; celle en cours
 *   ne fait qu'écrire des mesures et disparaît avec le processus (aucune écriture d'état d'audit en suspens). La rétention
 *   (rapide) reste dans le job, avant la série ;
 * - arrêt brutal (`kill -9`, coupure de courant) du worker : rien ne passe l'audit en échec sur le moment, il reste RUNNING. Sans
 *   signe de vie (battement `touchAudit`) pendant 30 minutes, le prochain passage de la file le clôture en FAILED (« interrompu »)
 *   et la planification le relance à son échéance suivante. Un arrêt ordinaire (SIGTERM) passe par `requestInterrupt`.
 */

export type AuditOutcome = "SUCCESS" | "FAILED" | "CANCELED";

export interface JobDeps {
  runCrawl: (ctx: CrawlContext) => Promise<CrawlResult>;
  finalizeAudit: (auditId: string) => Promise<void>;
  runSpeedMeasures: (siteId: string, opts?: { auditId?: string }) => Promise<void>;
  applyRetention: (siteId: string) => Promise<unknown>;
  createStore: (auditId: string) => AuditStore;
  createFetcher: (options: GuardedFetcherOptions) => GuardedFetcher;
  createRenderer: (options: PageRendererOptions) => Promise<PageRenderer> | PageRenderer;
  chromiumPath: () => string | null;
  dashboardUrl: () => string;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  /** Période du battement de vie pendant les longues étapes (60 s par défaut ; réglable pour les tests). */
  heartbeatMs: number;
}

const defaultDeps: JobDeps = {
  runCrawl: async (ctx) => (await import("./crawl")).runCrawl(ctx),
  finalizeAudit,
  runSpeedMeasures,
  applyRetention,
  createStore: (auditId) => createPrismaAuditStore(auditId),
  createFetcher: createGuardedFetcher,
  createRenderer: async (options) => (await import("./render")).createPageRenderer(options),
  chromiumPath: () => resolveChromiumPath(),
  dashboardUrl: () => getEnv().APP_URL,
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  heartbeatMs: 60_000,
};

// ───────────── Audit en cours (état du module) ─────────────

type CurrentRun = { id: string; interrupted: boolean };
let currentRun: CurrentRun | null = null;

/** Demande l'arrêt de l'audit en cours (arrêt du worker) ; renvoie son identifiant, ou null s'il n'y en a pas. */
export async function requestInterrupt(): Promise<string | null> {
  if (!currentRun) return null;
  currentRun.interrupted = true;
  return currentRun.id;
}

// ───────────── Séries PageSpeed détachées (une à la fois dans le worker) ─────────────

type SpeedTask = { auditId: string; run: () => Promise<void> };
const speedQueue: SpeedTask[] = [];
let speedDrain: Promise<void> | null = null;

async function drainSpeedQueue(): Promise<void> {
  try {
    for (let task = speedQueue.shift(); task; task = speedQueue.shift()) {
      try {
        await task.run();
      } catch (err) {
        // Une série qui lève n'interrompt pas la suivante ; message sans adresse ni chemin
        console.error(`[audit] ${task.auditId} : mesures de vitesse impossibles (l'audit reste réussi).`);
        logError(task.auditId, err, []);
      }
    }
  } finally {
    speedDrain = null; // synchrone avec la fin de la boucle : aucune série ajoutée entre-temps n'est perdue
  }
}

function enqueueSpeedSeries(task: SpeedTask): void {
  speedQueue.push(task);
  if (!speedDrain) speedDrain = drainSpeedQueue().catch(() => {});
}

/** Abandonne les séries pas encore commencées (arrêt du worker) ; renvoie leur nombre. */
export function dropPendingSpeedSeries(): number {
  return speedQueue.splice(0).length;
}

/** Attend la fin des séries en cours et en attente (tests, arrêt propre). Ne lève jamais. */
export async function waitForSpeedSeries(): Promise<void> {
  while (speedDrain) await speedDrain.catch(() => {});
}

// ───────────── Messages sans secret ─────────────

const CANCEL_POLL_MS = 1_000;

/** Retire des textes techniques les adresses, chemins et valeurs secrètes. */
function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s.length >= 3) out = out.split(s).join("[masqué]");
  return out
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[adresse]")
    .replace(/[A-Za-z]:[\\/]\S+/g, "[chemin]")
    .replace(/(?:^|\s)\/[\w.-]+(?:\/\S*)+/g, " [chemin]");
}

/** Message affichable d'une erreur : celui d'une FetchGuardError (déjà sûr), sinon un premier segment technique court. */
function failureMessage(err: unknown, secrets: string[]): string {
  if (err instanceof FetchGuardError) return err.message;
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const segment = scrub(raw, secrets)
    .split(/[\r\n]/)[0]
    .split(/:\s/)[0]
    .trim()
    .slice(0, 80);
  return `L'audit s'est arrêté sur une erreur inattendue (${segment || "erreur inconnue"}).`;
}

const logError = (auditId: string, err: unknown, secrets: string[]) => {
  const name = err instanceof Error ? err.name : "Erreur";
  const msg = scrub(err instanceof Error ? err.message : String(err), secrets).slice(0, 300);
  console.error(`[audit] ${auditId} : ${name} : ${msg}`);
};

// ───────────── Passages d'état ─────────────

/** FAILED, seulement si l'audit est encore RUNNING. */
async function failIfRunning(auditId: string, message: string, now: Date): Promise<void> {
  await prisma.siteAudit.updateMany({ where: { id: auditId, status: "RUNNING" }, data: { status: "FAILED", finishedAt: now, error: message } });
}

/** Résultat à renvoyer d'après le statut en base (un audit fini par un autre acteur garde son statut). */
async function outcomeFromDb(auditId: string, fallback: AuditOutcome): Promise<AuditOutcome> {
  const row = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { status: true } });
  if (row?.status === "SUCCESS" || row?.status === "FAILED" || row?.status === "CANCELED") return row.status;
  return fallback;
}

async function ensureFinishedAt(auditId: string, now: Date): Promise<void> {
  await prisma.siteAudit.updateMany({ where: { id: auditId, finishedAt: null }, data: { finishedAt: now } });
}

// ───────────── Job ─────────────

/** Exécute un audit déjà RUNNING ; ne lève jamais pour une erreur d'audit. */
export async function runAudit(auditId: string, overrides: Partial<JobDeps> = {}): Promise<AuditOutcome> {
  const deps: JobDeps = { ...defaultDeps, ...overrides };
  const run: CurrentRun = { id: auditId, interrupted: false };
  currentRun = run;

  let renderer: PageRenderer | null = null;
  /** Fermeture idempotente : le renderer est détaché avant l'attente, donc jamais fermé deux fois. */
  const closeRenderer = async (): Promise<void> => {
    const r = renderer;
    renderer = null;
    if (!r) return;
    try {
      await r.close();
    } catch {
      console.error(`[audit] ${auditId} : fermeture du navigateur impossible.`);
    }
  };
  let heartbeat: NodeJS.Timeout | undefined;
  const secrets: string[] = [];

  try {
    // 1. Chargement (identifiants en mémoire seulement)
    const audit = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { siteId: true, status: true } });
    if (!audit) return "FAILED";
    if (audit.status !== "RUNNING") return await outcomeFromDb(auditId, "CANCELED");
    const siteRow = await prisma.site.findUnique({ where: { id: audit.siteId }, select: { id: true, domain: true, scope: true, scopeValue: true } });
    if (!siteRow) {
      await failIfRunning(auditId, "Le site de cet audit n'existe plus.", deps.now());
      return await outcomeFromDb(auditId, "FAILED");
    }
    const site: CrawlSite = siteRow;
    const settings = await getAuditSettings(site.id);

    let credentials: { utilisateur: string; motDePasse: string } | null;
    try {
      credentials = await loadCredentials(site.id);
    } catch (err) {
      // Message français de loadCredentials : sans détail de déchiffrement
      await failIfRunning(auditId, err instanceof Error ? err.message : "Les identifiants HTTP enregistrés sont illisibles.", deps.now());
      return await outcomeFromDb(auditId, "FAILED");
    }
    if (credentials) secrets.push(credentials.utilisateur, credentials.motDePasse);

    // Réglages figés au lancement (hasCredentials seulement)
    await prisma.siteAudit.updateMany({ where: { id: auditId, status: "RUNNING" }, data: { settingsSnapshot: JSON.stringify(buildSettingsSnapshot(settings)) } });

    // 2. Chromium
    const executablePath = settings.renderJs ? deps.chromiumPath() : null;
    if (settings.renderJs && executablePath === null) {
      await failIfRunning(auditId, CHROMIUM_MISSING_MESSAGE, deps.now());
      return await outcomeFromDb(auditId, "FAILED");
    }

    // 3. Fetchers, renderer, magasin
    const userAgent = buildUserAgent(settings.bot, deps.dashboardUrl());
    // Les identifiants ne partent en clair (http:) que si l'URL de départ du site est elle-même en http : site https ⇒ jamais.
    const scope = createScopeMatcher(site);
    const allowCredentialsOverHttp = scope.startUrl.toLowerCase().startsWith("http:");
    const fetcher = deps.createFetcher({ domain: site.domain, userAgent, credentials, allowCredentialsOverHttp });
    // Second récupérateur, sans identifiants : vérification HTTP vers HTTPS de l'accueil (le mot de passe ne doit jamais partir en clair).
    const plainFetcher = deps.createFetcher({ domain: site.domain, userAgent, credentials: null });
    const externalFetcher = deps.createFetcher({ domain: site.domain, userAgent, allowAnyHost: true });
    if (settings.renderJs && executablePath) {
      renderer = await deps.createRenderer({ executablePath, guard: fetcher, userAgent, bot: settings.bot, credentials, domain: site.domain, allowCredentialsOverHttp });
    }
    const store = deps.createStore(auditId);

    // Battement de vie pour les longues étapes (finalisation, vitesse)
    heartbeat = setInterval(() => {
      void touchAudit(auditId, {}, deps.now()).catch(() => {});
    }, deps.heartbeatMs);
    heartbeat.unref?.();

    // 4. Exploration
    let lost = false;
    let lastPoll = Number.NEGATIVE_INFINITY;
    const shouldCancel = async (): Promise<boolean> => {
      if (run.interrupted || lost) return true;
      const t = deps.now().getTime();
      if (t - lastPoll < CANCEL_POLL_MS) return false;
      lastPoll = t;
      if (!(await isAuditRunning(auditId))) lost = true;
      return lost;
    };
    const onProgress = async (p: { pagesDiscovered: number; pagesCrawled: number }): Promise<void> => {
      if (!(await touchAudit(auditId, { pagesDiscovered: p.pagesDiscovered, pagesCrawled: p.pagesCrawled }, deps.now()))) lost = true;
    };

    let result: CrawlResult;
    try {
      result = await deps.runCrawl({ auditId, site, settings, store, fetcher, plainFetcher, renderer, externalFetcher, bot: settings.bot, onProgress, shouldCancel, sleep: deps.sleep });
    } finally {
      // Chromium n'a plus d'usage : fermé avant l'annulation, la finalisation, la vitesse et la rétention (y compris si le robot lève)
      await closeRenderer();
    }

    // 6. Annulation ou arrêt : le statut a déjà été posé par la route (CANCELED) ou par l'arrêt du worker (FAILED)
    if (result.outcome === "canceled" || lost || !(await isAuditRunning(auditId))) {
      if (run.interrupted) return await outcomeFromDb(auditId, "FAILED");
      await ensureFinishedAt(auditId, deps.now());
      return await outcomeFromDb(auditId, "CANCELED");
    }

    // 5. Faits du site, contrôles, vitesse, rétention
    // `crawl.truncatedPages` est fusionné dans le JSON sérialisé : le type de site-facts.ts est figé et `parseSiteFacts` ignore cette clé.
    const siteFacts = { ...result.facts, crawl: { ...result.facts.crawl, truncatedPages: result.truncatedPages } };
    await prisma.siteAudit.updateMany({
      where: { id: auditId, status: "RUNNING" },
      data: { siteFacts: JSON.stringify(siteFacts), pagesDiscovered: result.pagesDiscovered, pagesCrawled: result.pagesCrawled },
    });
    if (await isAuditRunning(auditId)) {
      await deps.finalizeAudit(auditId);
      // Garde-fou : SUCCESS est posé par finalizeAudit ; s'il ne l'a pas fait, on le pose (sans rien écraser)
      await prisma.siteAudit.updateMany({ where: { id: auditId, status: "RUNNING" }, data: { status: "SUCCESS", finishedAt: deps.now() } });
    }
    const final = await outcomeFromDb(auditId, "CANCELED");
    if (final !== "SUCCESS") return final;

    try {
      await deps.applyRetention(site.id);
    } catch (err) {
      console.error(`[audit] ${auditId} : rétention impossible (l'audit reste réussi).`);
      logError(auditId, err, secrets);
    }
    // Série PageSpeed hors file : l'audit suivant peut démarrer avant sa fin. La demande de réévaluation (mesures vues par les
    // contrôles `pagespeed-*`) est posée par `runSpeedMeasures` ; ici, filet si la dépendance injectée est une autre fonction.
    const siteId = site.id;
    enqueueSpeedSeries({
      auditId,
      run: async () => {
        await deps.runSpeedMeasures(siteId, { auditId });
        if (deps.runSpeedMeasures !== runSpeedMeasures) await requestReevaluationIfMeasured(auditId, deps.now());
      },
    });
    return "SUCCESS";
  } catch (err) {
    // 7. Échec : message français sans secret, détail technique au journal
    logError(auditId, err, secrets);
    try {
      await failIfRunning(auditId, failureMessage(err, secrets), deps.now());
      return await outcomeFromDb(auditId, "FAILED");
    } catch (dbErr) {
      logError(auditId, dbErr, secrets);
      return "FAILED";
    }
  } finally {
    // 8. Nettoyage
    if (heartbeat) clearInterval(heartbeat);
    await closeRenderer();
    if (currentRun === run) currentRun = null;
  }
}
