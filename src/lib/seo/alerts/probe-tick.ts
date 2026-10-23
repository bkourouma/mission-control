import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import type { FetchResponse, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { FetchGuardError, buildUserAgent, createGuardedFetcher, type GuardedFetcherOptions } from "@/lib/seo/audit/fetch-guard";
import { PROBE_EVAL_KINDS } from "./eval-types";
import { buildPageErrorCandidates, classifyProbe, nextProbeState, selectProbePages, type ManualResolvedRef, type ProbeRow } from "./probe";
import { loadOpenAlerts, reconcileAlerts } from "./store";

/**
 * Sonde des pages (worker, toutes les 30 minutes) : contrôle l'accueil et les pages cibles de chaque site, derrière la garde
 * SSRF. Une alerte n'est levée qu'après 2 échecs consécutifs. Renvoie le nombre de pages contrôlées.
 */

const PROBE_TIMEOUT_MS = 10_000;
const PROBE_CONCURRENCY = 3;
/** Corps lu au plus lors d'un GET de repli : seul le code de réponse compte. */
const PROBE_GET_MAX_BYTES = 64 * 1024;

export interface ProbeDeps {
  /** Fabrique du récupérateur protégé (les tests y branchent leurs crochets réseau locaux). */
  createFetcher: (opts: GuardedFetcherOptions) => GuardedFetcher;
  /** Adresse de l'accueil d'un site (défaut : https://<domaine>/). */
  siteBaseUrl: (site: { domain: string }) => string;
  now: () => Date;
  timeoutMs: number;
  dashboardUrl: () => string;
}

function defaultDashboardUrl(): string {
  try {
    return getEnv().APP_URL;
  } catch {
    return "http://localhost";
  }
}

const DEFAULT_DEPS: ProbeDeps = {
  createFetcher: createGuardedFetcher,
  siteBaseUrl: (site) => `https://${site.domain}/`,
  now: () => new Date(),
  timeoutMs: PROBE_TIMEOUT_MS,
  dashboardUrl: defaultDashboardUrl,
};

/** Motif court d'une absence de réponse : jamais de message brut (il pourrait contenir une adresse). */
function networkReason(e: unknown): string {
  if (!(e instanceof FetchGuardError)) return "erreur réseau";
  switch (e.code) {
    case "TIMEOUT":
      return "délai dépassé";
    case "DNS":
      return "nom de domaine introuvable";
    case "CONNECT":
      return "connexion impossible";
    case "TLS":
      return "certificat HTTPS invalide";
    case "ABORTED":
      return "connexion interrompue";
    case "PRIVATE_ADDRESS":
    case "BAD_PORT":
    case "BAD_URL":
    case "OUT_OF_SCOPE":
      return "adresse refusée par la garde de sécurité";
    default:
      return "erreur réseau";
  }
}

type PageOutcome = { status: number | null; error: string | null };

/** HEAD d'abord ; GET (corps limité) si HEAD répond une erreur, 405/501 ou est coupée par le serveur. La réponse retenue est celle du GET. */
async function probeOne(fetcher: GuardedFetcher, url: string, timeoutMs: number): Promise<PageOutcome> {
  let head: FetchResponse | null = null;
  try {
    head = await fetcher.fetchOnce({ url, method: "HEAD", maxBytes: 0, timeoutMs });
  } catch (e) {
    // Seule une coupure de connexion peut venir d'un serveur qui supporte mal HEAD : le reste (délai, DNS, garde) est définitif.
    if (!(e instanceof FetchGuardError) || (e.code !== "CONNECT" && e.code !== "ABORTED")) return { status: null, error: networkReason(e) };
  }
  if (head && head.status < 400) return { status: head.status, error: null };
  try {
    const get = await fetcher.fetchOnce({ url, method: "GET", maxBytes: PROBE_GET_MAX_BYTES, timeoutMs });
    return { status: get.status, error: null };
  } catch (e) {
    return { status: null, error: networkReason(e) };
  }
}

/** Exécute `fn` sur chaque élément, `limit` à la fois. */
async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function loadManualResolved(siteId: string): Promise<ManualResolvedRef[]> {
  return prisma.seoAlert.findMany({
    where: { siteId, kind: "page_error", status: "RESOLVED", autoResolved: false },
    select: { subject: true, dedupKey: true, lastSeenAt: true },
    orderBy: { lastSeenAt: "desc" },
    take: 100,
  });
}

async function probeSite(site: { id: string; domain: string }, deps: ProbeDeps): Promise<number> {
  const now = deps.now();
  const keywords = await prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, status: "TRACKED", page: { not: null } }, select: { page: true }, orderBy: { query: "asc" } });
  const pages = selectProbePages(site, keywords.map((k) => k.page), { baseUrl: deps.siteBaseUrl(site) });
  if (pages.length === 0) return 0;

  // Les pages qui ne sont plus sondées perdent leur ligne (leur alerte est résolue plus bas).
  await prisma.seoPageProbe.deleteMany({ where: { siteId: site.id, url: { notIn: pages } } });
  const previous = new Map((await prisma.seoPageProbe.findMany({ where: { siteId: site.id } })).map((p) => [p.url, p]));

  const fetcher = deps.createFetcher({
    domain: site.domain,
    userAgent: buildUserAgent("DESKTOP", deps.dashboardUrl()),
    credentials: null,
    defaultTimeoutMs: deps.timeoutMs,
  });

  const rows: ProbeRow[] = await mapLimited(pages, PROBE_CONCURRENCY, async (url) => {
    const outcome = await probeOne(fetcher, url, deps.timeoutMs);
    const before = previous.get(url);
    const state = nextProbeState(before, outcome);
    const data = { lastStatus: state.lastStatus, failures: state.failures, lastCheckedAt: now, lastError: state.lastError };
    await prisma.seoPageProbe.upsert({ where: { siteId_url: { siteId: site.id, url } }, create: { siteId: site.id, url, ...data }, update: data });
    const wasOk = !!before && before.failures === 0 && before.lastStatus != null && classifyProbe(before.lastStatus) === "ok";
    return { url, lastStatus: state.lastStatus, failures: state.failures, previousOkStatus: wasOk ? before.lastStatus : null };
  });

  const [openAlerts, manualResolved] = await Promise.all([loadOpenAlerts(site.id, PROBE_EVAL_KINDS), loadManualResolved(site.id)]);
  const result = buildPageErrorCandidates({ siteId: site.id, homeUrl: pages[0], probes: rows, openAlerts, manualResolved, now });
  await reconcileAlerts({ siteId: site.id, kinds: PROBE_EVAL_KINDS, candidates: result.candidates, keepKeys: result.keepKeys, now });
  return pages.length;
}

export async function seoPageProbeTick(overrides: Partial<ProbeDeps> = {}): Promise<number> {
  const deps: ProbeDeps = { ...DEFAULT_DEPS, ...overrides };
  const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, domain: true, alertSettings: { select: { enabled: true, pageError: true } } } });
  let checked = 0;
  for (const site of sites) {
    try {
      const active = !site.alertSettings || (site.alertSettings.enabled && site.alertSettings.pageError);
      if (!active) {
        // Alerte éteinte : aucune sonde, et les alertes ouvertes sont résolues.
        await prisma.seoPageProbe.deleteMany({ where: { siteId: site.id } });
        await reconcileAlerts({ siteId: site.id, kinds: PROBE_EVAL_KINDS, candidates: [], keepKeys: [], now: deps.now() });
        continue;
      }
      checked += await probeSite(site, deps);
    } catch (e) {
      // Un site qui plante n'arrête pas les autres ; le message brut n'est jamais journalisé (il pourrait contenir une adresse).
      console.error(`[seo-probe] site ${site.id} : ${e instanceof Error ? e.name : "erreur"}`);
    }
  }
  return checked;
}
