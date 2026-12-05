/**
 * Historique mensuel des concurrents (table `SeoCompetitorSnapshot`) : le cache Labs est écrasé tous les 30 jours, on en
 * garde donc un instantané par (site, domaine, mois `AAAA-MM`).
 *
 * Règles :
 *  - on n'écrit QUE pour le site lui-même ou un concurrent suivi (`SiteCompetitor`) ;
 *  - le mois est celui de la collecte des données (UTC), pas celui du jour ;
 *  - au sein d'un mois : mise à jour ; une valeur nouvelle inconnue (`null`) n'écrase jamais une valeur connue ;
 *  - l'enregistrement ne lève jamais (erreur journalisée) : la lecture de la vue d'un domaine ne dépend pas de lui ;
 *  - le rafraîchissement mensuel (worker) relève le site lui-même puis ses concurrents suivis ; il lit d'abord le cache Labs
 *    (gratuit) et plafonne sa dépense par exécution (le site compte comme un domaine de plus).
 * Prisma, le cache et le service Labs sont injectables (tests sans réseau).
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";
import { cachedSummary } from "./backlinks/survey";
import {
  buildHistorySeries,
  mergeMetrics,
  monthOf,
  sameMetrics,
  snapshotFromDomainView,
  type BacklinksExtract,
  type DomainHistory,
  type HistoryRow,
  type SnapshotMetrics,
} from "./competitors-history-logic";
import { defaultLabsDeps, getDomainView, type LabsDeps, type LabsSite } from "./competitors-labs";
import type { DomainViewData, DomainViewEnvelope } from "./competitors-types";
import type { KeywordCacheStore } from "./keywords-research/engine-types";

/**
 * Dépense maximale de DataForSEO par exécution du rafraîchissement mensuel, en dollars. Hypothèse métier prudente (une vue
 * de domaine coûte environ 0,04 $ : cela couvre une vingtaine de concurrents non en cache) ; à relever si besoin.
 */
export const COMPETITOR_REFRESH_MAX_USD_PER_RUN = 1;

/**
 * Le relevé mensuel automatique (payant) est-il activé ? Désactivé par défaut : seul `SEO_COMPETITOR_HISTORY_AUTO=1` l'active.
 * Lu à chaque appel (jamais figé au chargement du module).
 */
export function isCompetitorHistoryAutoEnabled(): boolean {
  return process.env.SEO_COMPETITOR_HISTORY_AUTO === "1";
}

// ─────────────────────────────────────────────────────────────
// Accès base
// ─────────────────────────────────────────────────────────────

export interface RefreshSite {
  id: string;
  domain: string;
  country: string;
  language: string;
  archived: boolean;
  /** Domaines des concurrents suivis (normalisés). */
  competitors: string[];
}

export interface HistoryStore {
  /** Le domaine est-il le site ou l'un de ses concurrents suivis ? */
  isTracked(siteId: string, domain: string): Promise<boolean>;
  getMetrics(siteId: string, domain: string, month: string): Promise<SnapshotMetrics | null>;
  saveMetrics(siteId: string, domain: string, month: string, metrics: SnapshotMetrics): Promise<void>;
  /** Mois déjà relevé pour ce domaine ? */
  hasMonth(siteId: string, domain: string, month: string): Promise<boolean>;
  listRows(siteId: string): Promise<HistoryRow[]>;
  /** Site (domaine, pays, langue) et concurrents suivis ; null si le site n'existe pas. */
  loadSite(siteId: string): Promise<{ domain: string; competitors: string[] } | null>;
  listSitesToRefresh(): Promise<RefreshSite[]>;
}

const METRIC_SELECT = { organicTraffic: true, keywordsCount: true, top3: true, top10: true, authority: true, referringDomains: true } as const;

export function createPrismaHistoryStore(client?: PrismaClient): HistoryStore {
  const db = async (): Promise<PrismaClient> => client ?? (await import("@/lib/db")).prisma;
  return {
    async isTracked(siteId, domain) {
      const prisma = await db();
      const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true, competitors: { select: { domain: true } } } });
      if (!site) return false;
      const wanted = normalizeDomain(domain);
      return Boolean(wanted) && (normalizeDomain(site.domain) === wanted || site.competitors.some((c) => normalizeDomain(c.domain) === wanted));
    },
    async getMetrics(siteId, domain, month) {
      const prisma = await db();
      return prisma.seoCompetitorSnapshot.findUnique({ where: { siteId_domain_month: { siteId, domain, month } }, select: METRIC_SELECT });
    },
    async saveMetrics(siteId, domain, month, metrics) {
      const prisma = await db();
      await prisma.seoCompetitorSnapshot.upsert({
        where: { siteId_domain_month: { siteId, domain, month } },
        create: { siteId, domain, month, ...metrics },
        update: { ...metrics, capturedAt: new Date() },
      });
    },
    async hasMonth(siteId, domain, month) {
      const prisma = await db();
      return (await prisma.seoCompetitorSnapshot.count({ where: { siteId, domain, month } })) > 0;
    },
    async listRows(siteId) {
      const prisma = await db();
      return prisma.seoCompetitorSnapshot.findMany({
        where: { siteId },
        orderBy: [{ month: "asc" }, { domain: "asc" }],
        select: { domain: true, month: true, ...METRIC_SELECT },
      });
    },
    async loadSite(siteId) {
      const prisma = await db();
      const site = await prisma.site.findUnique({ where: { id: siteId }, select: { domain: true, competitors: { select: { domain: true }, orderBy: { createdAt: "asc" } } } });
      if (!site) return null;
      return { domain: normalizeDomain(site.domain), competitors: site.competitors.map((c) => normalizeDomain(c.domain)).filter(Boolean) };
    },
    async listSitesToRefresh() {
      const prisma = await db();
      const sites = await prisma.site.findMany({
        where: { archivedAt: null, competitors: { some: {} } },
        select: { id: true, domain: true, country: true, language: true, archivedAt: true, competitors: { select: { domain: true }, orderBy: { createdAt: "asc" } } },
        orderBy: { createdAt: "asc" },
      });
      return sites.map((s) => ({
        id: s.id,
        domain: normalizeDomain(s.domain),
        country: s.country,
        language: s.language,
        archived: s.archivedAt !== null,
        competitors: s.competitors.map((c) => normalizeDomain(c.domain)).filter(Boolean),
      }));
    },
  };
}

export interface HistoryDeps {
  store?: HistoryStore;
  /** Cache des résumés Backlinks (lecture seule, gratuite). Défaut : le cache partagé en base. */
  cache?: KeywordCacheStore;
  now?: () => Date;
  /** Journal des erreurs (défaut : console.error). */
  log?: (message: string, error?: unknown) => void;
}

const defaultLog = (message: string, error?: unknown) => console.error(`[historique-concurrents] ${message}`, error instanceof Error ? error.message : (error ?? ""));

async function defaultCache(): Promise<KeywordCacheStore> {
  const { createPrismaKeywordCache } = await import("./keywords-research/cache");
  return createPrismaKeywordCache();
}

/** Rang et domaines référents du résumé Backlinks en cache pour ce domaine ; null s'il n'y en a pas (aucun appel facturé). */
async function backlinksFromCache(deps: HistoryDeps, domain: string): Promise<BacklinksExtract | null> {
  const cache = deps.cache ?? (await defaultCache());
  const hit = await cachedSummary(cache, domain, (deps.now ?? (() => new Date()))());
  return hit ? { rank: hit.summary.rank ?? null, referringDomains: hit.summary.referringDomains ?? null } : null;
}

// ─────────────────────────────────────────────────────────────
// Enregistrement d'un instantané
// ─────────────────────────────────────────────────────────────

export interface RecordParams {
  siteId: string;
  domain: string;
  data: DomainViewData;
  /** Date de collecte des données (ISO ou Date), telle que donnée par l'enveloppe Labs. */
  collectedAt: Date | string | null | undefined;
  /** Résumé Backlinks déjà connu ; absent = lu dans le cache. */
  backlinks?: BacklinksExtract | null;
  deps?: HistoryDeps;
}

/**
 * Enregistre (ou complète) l'instantané du mois de collecte. Renvoie vrai si une ligne a été écrite ou modifiée.
 * N'écrit rien pour un domaine qui n'est ni le site ni un concurrent suivi. Ne lève jamais.
 */
export async function recordCompetitorSnapshot(p: RecordParams): Promise<boolean> {
  const deps = p.deps ?? {};
  const log = deps.log ?? defaultLog;
  try {
    const domain = normalizeDomain(p.domain);
    if (!domain || !monthOf(p.collectedAt)) return false;
    const store = deps.store ?? createPrismaHistoryStore();
    if (!(await store.isTracked(p.siteId, domain))) return false;
    let backlinks = p.backlinks;
    if (backlinks === undefined) {
      try {
        backlinks = await backlinksFromCache(deps, domain);
      } catch (err) {
        log("Résumé Backlinks illisible : l'instantané est enregistré sans autorité.", err);
        backlinks = null;
      }
    }
    const snapshot = snapshotFromDomainView(p.data, p.collectedAt, backlinks);
    if (!snapshot) return false;
    const { month, ...incoming } = snapshot;
    const existing = await store.getMetrics(p.siteId, domain, month);
    const merged = mergeMetrics(existing, incoming);
    if (existing && sameMetrics(existing, merged)) return false;
    await store.saveMetrics(p.siteId, domain, month, merged);
    return true;
  } catch (err) {
    log("Instantané non enregistré.", err);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────
// Lecture pour l'écran et la route
// ─────────────────────────────────────────────────────────────

export interface CompetitorHistory {
  site: { id: string; domain: string };
  /** Le site d'abord, puis ses concurrents suivis. */
  domains: DomainHistory[];
  /** Au moins un instantané existe. */
  hasAny: boolean;
}

/** Séries d'un site (lecture seule) ; null si le site n'existe pas. */
export async function loadCompetitorHistory(siteId: string, deps: Pick<HistoryDeps, "store"> = {}): Promise<CompetitorHistory | null> {
  const store = deps.store ?? createPrismaHistoryStore();
  const site = await store.loadSite(siteId);
  if (!site) return null;
  const rows = await store.listRows(siteId);
  const domains = buildHistorySeries(rows, site.domain, site.competitors);
  return { site: { id: siteId, domain: site.domain }, domains, hasAny: domains.some((d) => d.points.length > 0) };
}

// ─────────────────────────────────────────────────────────────
// Rafraîchissement mensuel (worker)
// ─────────────────────────────────────────────────────────────

export interface RefreshReport {
  sites: number;
  /** Domaines examinés (le site et ses concurrents suivis, sans instantané du mois courant). */
  domains: number;
  recorded: number;
  skipped: number;
  spentUsd: number;
  stoppedByBudget: boolean;
}

export interface RefreshDeps extends HistoryDeps {
  /** Dépendances Labs (défaut : `defaultLabsDeps()`, créées une fois par exécution). */
  labs?: () => LabsDeps;
  /** Service Labs (défaut : `getDomainView`). */
  getDomainView?: typeof getDomainView;
}

/**
 * Domaines à relever pour un site : son propre domaine d'abord (normalisé), puis ses concurrents suivis, sans doublon.
 * Un site sans concurrent suivi n'a rien à relever (le site seul ne déclenche aucune dépense).
 */
export function domainsToRefresh(site: Pick<RefreshSite, "domain" | "competitors">): string[] {
  const competitors = site.competitors.map((d) => normalizeDomain(d)).filter(Boolean);
  if (competitors.length === 0) return [];
  const own = normalizeDomain(site.domain);
  return [...new Set([...(own ? [own] : []), ...competitors])];
}

const roundUsd = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * Rafraîchissement mensuel, pour le worker. Pour chaque site non archivé ayant des concurrents suivis et un code de lieu,
 * et pour chaque domaine (le site lui-même et ses concurrents) SANS instantané du mois courant : lit la vue du domaine (cache d'abord, gratuit) ; si un appel
 * facturé est nécessaire, il n'est lancé que si l'estimation (lue avant, sans appel) tient dans `maxUsd`. S'arrête dès
 * que le budget ou le plafond mensuel DataForSEO ne le permet plus, ou si DataForSEO n'est pas configuré.
 * Idempotent : tout est à jour = aucun appel. Fréquence conseillée : une fois par jour (ne fait rien si tout est à jour).
 */
export async function refreshCompetitorSnapshotsMonthly(p: { now?: Date; maxUsd?: number; deps?: RefreshDeps } = {}): Promise<RefreshReport> {
  const deps = p.deps ?? {};
  const log = deps.log ?? defaultLog;
  const now = p.now ?? (deps.now ? deps.now() : new Date());
  const maxUsd = p.maxUsd ?? COMPETITOR_REFRESH_MAX_USD_PER_RUN;
  const store = deps.store ?? createPrismaHistoryStore();
  const read = deps.getDomainView ?? getDomainView;
  const month = monthOf(now) as string;
  const report: RefreshReport = { sites: 0, domains: 0, recorded: 0, skipped: 0, spentUsd: 0, stoppedByBudget: false };

  let labs: LabsDeps | null = null;
  const sites = await store.listSitesToRefresh();
  // Les dépendances de lecture/écriture des enregistrements portent l'horloge de l'exécution (cache Backlinks).
  const recordDeps: HistoryDeps = { ...deps, store, now: () => now };

  outer: for (const site of sites) {
    if (site.archived || site.competitors.length === 0) continue;
    const locationCode = locationCodeForCountry(site.country) ?? null;
    if (locationCode === null) {
      report.skipped += domainsToRefresh(site).length;
      continue;
    }
    report.sites += 1;
    const labsSite: LabsSite = { id: site.id, domain: site.domain, locationCode, languageCode: languageCodeFor(site.language), archivedAt: null };

    for (const domain of domainsToRefresh(site)) {
      try {
        if (await store.hasMonth(site.id, domain, month)) continue;
        report.domains += 1;
        labs ??= (deps.labs ?? defaultLabsDeps)();
        const labsDeps: LabsDeps = labs.now ? labs : { ...labs, now: () => now };

        const peek: DomainViewEnvelope = await read(labsDeps, { site: labsSite, domain, execute: false, refresh: false });
        let envelope = peek;
        if (peek.status === "not_configured" || peek.status === "cap_reached") {
          // Situation commune à tous les sites : inutile d'insister.
          report.skipped += 1;
          break outer;
        }
        if (peek.status === "unsupported_location") {
          report.skipped += 1;
          continue;
        }
        if (peek.status === "needs_call") {
          if (roundUsd(report.spentUsd + peek.estimateUsd) > maxUsd) {
            report.stoppedByBudget = true;
            break outer;
          }
          envelope = await read(labsDeps, { site: labsSite, domain, execute: true, refresh: false });
          report.spentUsd = roundUsd(report.spentUsd + (envelope.chargedUsd ?? 0));
        }
        if (envelope.status !== "ready" || !envelope.data || !envelope.collectedAt) {
          report.skipped += 1;
          continue;
        }
        const written = await recordCompetitorSnapshot({ siteId: site.id, domain, data: envelope.data, collectedAt: envelope.collectedAt, deps: recordDeps });
        if (written) report.recorded += 1;
        else report.skipped += 1;
      } catch (err) {
        report.skipped += 1;
        log(`Relevé mensuel impossible pour un domaine (${domain}).`, err);
      }
    }
  }
  return report;
}
