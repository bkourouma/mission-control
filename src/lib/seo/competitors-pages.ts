/**
 * Veille GRATUITE des nouvelles pages des concurrents, par différence de sitemap (table `SeoCompetitorPage`).
 *
 * Aucun appel payant : on lit le plan du site (sitemap) PUBLIC du concurrent, une fois par semaine (worker) ou à la demande
 * (« Vérifier maintenant »), puis on compare avec les pages déjà connues (voir competitors-pages-logic.ts pour les règles).
 *
 * Politesse et sécurité :
 *  - robots.txt est lu en premier et RESPECTÉ : un sitemap dont le chemin est interdit à notre robot (jeton du robot d'audit)
 *    n'est jamais lu ; il est alors rangé sous le statut `error` (voir `statusMessage`) ;
 *  - toutes les requêtes passent par le récupérateur protégé de l'audit (anti-SSRF : seul l'hôte du concurrent, ports web,
 *    adresses publiques, redirections revérifiées) ;
 *  - bornes STRICTES (`SITEMAP_LIMITS`) : 10 fichiers, profondeur 2, 5 000 adresses, 5 Mo par fichier (avant ET après gzip),
 *    10 s par requête, au moins 1 s entre deux requêtes vers le même concurrent ;
 *  - un échec réseau du concurrent ne lève jamais : il devient le statut `error`.
 *
 * Écriture : une lecture réussie crée les pages nouvelles avec UN SEUL `firstSeenAt` pour tout le lot (la première lecture d'un
 * domaine est l'état de référence) et met à jour `lastSeenAt` des pages toujours présentes ; rien n'est jamais supprimé.
 * Choix prudent : si la lecture de RÉFÉRENCE est incomplète (un fichier du sitemap n'a pas pu être lu), rien n'est enregistré
 * (statut `error`) : une référence partielle ferait passer de vieilles pages pour des nouveautés au contrôle suivant.
 * Prisma, le récupérateur, l'horloge et l'attente sont injectables (tests sans réseau).
 */
import { createGunzip } from "node:zlib";
import type { PrismaClient } from "@/generated/prisma/client";
import { getEnv } from "@/lib/env";
import { AUDIT_BOT_TOKEN, type GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { buildUserAgent, createGuardedFetcher } from "@/lib/seo/audit/fetch-guard";
import { describeFetchError, isAgentAllowed, loadRobots, type ParsedRobots } from "@/lib/seo/audit/robots";
import { parseSitemapXml, sitemapCandidates } from "@/lib/seo/audit/sitemap";
import {
  baselineOf,
  cooldownRemainingMs,
  diffSitemap,
  displayTitle,
  isDueForWeeklyCheck,
  isReferenceOnly,
  isSitemapStatus,
  MAX_NEW_PAGES_PER_COMPETITOR,
  MANUAL_CHECK_COOLDOWN_MINUTES,
  NEW_PAGES_WINDOW_DAYS,
  normalizeCompetitorUrl,
  PagesCheckRefusal,
  RECHECK_AFTER_DAYS,
  SITEMAP_LIMITS,
  statusMessage,
  windowStart,
  type CompetitorPagesCard,
  type CompetitorPagesReport,
  type SitemapCheckResult,
  type SitemapStatus,
  type WeeklyPagesSummary,
} from "./competitors-pages-logic";

// ─────────────────────────────────────────────────────────────
// Dépendances injectables
// ─────────────────────────────────────────────────────────────

export interface PagesDeps {
  /** Client Prisma ; défaut : celui du dashboard (chargé à la demande). */
  prisma?: PrismaClient;
  /** Fabrique du récupérateur protégé pour un domaine de concurrent. */
  createFetcher: (domain: string) => GuardedFetcher;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

function appUrl(): string {
  try {
    return getEnv().APP_URL;
  } catch {
    return "http://localhost:3000";
  }
}

export function defaultPagesDeps(): PagesDeps {
  return {
    createFetcher: (domain) =>
      createGuardedFetcher({
        domain,
        // Le robot se présente comme le robot d'audit (même jeton dans robots.txt) ; aucun identifiant n'est jamais envoyé.
        userAgent: buildUserAgent("DESKTOP", appUrl()),
        defaultTimeoutMs: SITEMAP_LIMITS.requestTimeoutMs,
        defaultMaxBytes: SITEMAP_LIMITS.maxFileBytes,
      }),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

async function db(deps: Pick<PagesDeps, "prisma">): Promise<PrismaClient> {
  return deps.prisma ?? (await import("@/lib/db")).prisma;
}

function withDefaults(deps?: Partial<PagesDeps>): PagesDeps {
  return { ...defaultPagesDeps(), ...(deps ?? {}) };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

/** Un contrôle à la fois par concurrent dans ce processus (le bouton et le worker ne se marchent pas dessus). */
const running = new Set<string>();

// ─────────────────────────────────────────────────────────────
// Lecture bornée d'un sitemap
// ─────────────────────────────────────────────────────────────

const GZIP_MAGIC = [0x1f, 0x8b];
const isGzip = (b: Buffer) => b.length >= 2 && b[0] === GZIP_MAGIC[0] && b[1] === GZIP_MAGIC[1];

/**
 * Décompresse un corps gzip EN FLUX, en s'arrêtant à `maxBytes` octets décompressés (une bombe de décompression ne remplit
 * jamais la mémoire). Renvoie ce qui a été décompressé et si la sortie a été coupée. Lève si le flux est corrompu.
 */
export function gunzipBounded(input: Buffer, maxBytes: number): Promise<{ data: Buffer; truncated: boolean }> {
  return new Promise((resolve, reject) => {
    const gunzip = createGunzip();
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const finish = (truncated: boolean) => {
      if (settled) return;
      settled = true;
      resolve({ data: Buffer.concat(chunks), truncated });
    };
    gunzip.on("data", (chunk: Buffer) => {
      if (settled) return;
      const room = maxBytes - size;
      if (chunk.length > room) {
        if (room > 0) chunks.push(chunk.subarray(0, room));
        size = maxBytes;
        finish(true);
        gunzip.destroy();
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
    });
    gunzip.on("end", () => finish(false));
    gunzip.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    gunzip.end(input);
  });
}

interface ReadOutcome {
  urls: string[];
  /** Sitemap de départ qui a été lu (suivi pour les prochains contrôles). */
  rootUrl: string | null;
  foundAny: boolean;
  /** Une borne a coupé la lecture. */
  truncated: boolean;
  /** Un fichier trouvé a échoué (enfant illisible, corrompu) : la lecture est incomplète. */
  incomplete: boolean;
  /** Premier motif d'échec réseau ou serveur. */
  failureReason: string | null;
  /** Nombre de fichiers non lus parce que robots.txt les interdit. */
  blocked: number;
  fetches: number;
}

const BLOCKED_REASON = "lecture interdite par le fichier robots.txt du concurrent";

/**
 * Découvre et lit le sitemap d'un concurrent. Ne lève jamais : tout échec est décrit dans le résultat.
 * Découverte : sitemap déjà suivi, sitemaps déclarés dans robots.txt, à défaut /sitemap.xml puis /sitemap_index.xml.
 */
async function readCompetitorSitemaps(args: { domain: string; knownSitemapUrl: string | null; fetcher: GuardedFetcher; sleep: (ms: number) => Promise<void> }): Promise<ReadOutcome> {
  const { domain, fetcher } = args;
  const limits = SITEMAP_LIMITS;
  const origin = `https://${domain}/`;
  const out: ReadOutcome = { urls: [], rootUrl: null, foundAny: false, truncated: false, incomplete: false, failureReason: null, blocked: 0, fetches: 0 };
  const seenUrls = new Set<string>();
  const visited = new Set<string>();

  /** Pause d'au moins 1 s avant chaque requête sauf la première. */
  let requests = 0;
  const pace = async () => {
    if (requests > 0) await args.sleep(limits.pauseBetweenRequestsMs);
    requests += 1;
  };

  // robots.txt d'abord (première requête). Absent ou illisible : rien n'est interdit.
  await pace();
  const robots = await loadRobots(fetcher, origin);
  const parsed: ParsedRobots | null = robots.parsed;
  const allowed = (url: string): boolean => {
    if (!parsed) return true;
    try {
      const u = new URL(url);
      return isAgentAllowed(parsed, AUDIT_BOT_TOKEN, `${u.pathname}${u.search}`);
    } catch {
      return false;
    }
  };

  const declared: string[] = [];
  for (const raw of parsed?.sitemaps ?? []) {
    const n = normalizeCompetitorUrl(raw, domain, origin);
    if (n && !declared.includes(n)) declared.push(n);
  }
  const starts: string[] = [];
  const known = args.knownSitemapUrl ? normalizeCompetitorUrl(args.knownSitemapUrl, domain, origin) : null;
  for (const c of [known, ...sitemapCandidates(origin, declared)]) {
    const n = c ? normalizeCompetitorUrl(c, domain, origin) : null;
    if (n && !starts.includes(n)) starts.push(n);
  }

  const addUrl = (raw: string, base: string): void => {
    const n = normalizeCompetitorUrl(raw, domain, base);
    if (!n || seenUrls.has(n)) return;
    if (out.urls.length >= limits.maxUrls) {
      out.truncated = true;
      return;
    }
    seenUrls.add(n);
    out.urls.push(n);
  };

  /** Lit un fichier ; renvoie les adresses enfants si c'est un index (à lire plus profond). */
  const readOne = async (url: string, depth: number, isRoot: boolean): Promise<{ found: boolean; children: string[] }> => {
    if (!allowed(url)) {
      out.blocked += 1;
      return { found: false, children: [] };
    }
    await pace();
    out.fetches += 1;
    const fail = (reason: string) => {
      if (!out.failureReason) out.failureReason = reason;
      if (!isRoot) out.incomplete = true;
    };
    try {
      const result = await fetcher.fetchFollow({ url, method: "GET", maxBytes: limits.maxFileBytes, timeoutMs: limits.requestTimeoutMs, accept: "application/xml,text/xml,text/plain,*/*;q=0.5" }, { maxHops: 5 });
      const res = result.response;
      if (res.status === 404 || res.status === 410) {
        if (!isRoot) out.incomplete = true;
        return { found: false, children: [] };
      }
      if (res.status < 200 || res.status >= 300) {
        if (res.status >= 300 && res.status < 400) fail(result.leftDomain ? "redirection vers un autre site, non suivie" : "redirections sans fin");
        else if (res.status >= 500) fail(`erreur du serveur ${res.status}`);
        else fail(`accès refusé (code ${res.status})`);
        return { found: false, children: [] };
      }
      if (res.truncated) out.truncated = true;
      // Défense en profondeur : le récupérateur borne déjà le corps, on ne fait pas confiance à une réponse plus grosse.
      let body = res.body.length > limits.maxFileBytes ? res.body.subarray(0, limits.maxFileBytes) : res.body;
      if (isGzip(body)) {
        try {
          const inflated = await gunzipBounded(body, limits.maxFileBytes);
          if (inflated.truncated) out.truncated = true;
          body = inflated.data;
        } catch {
          fail("fichier compressé illisible");
          return { found: false, children: [] };
        }
      }
      const sitemap = parseSitemapXml(body, { maxLocs: limits.maxUrls });
      if (sitemap.kind === "invalid") {
        // Page d'erreur « molle » (HTML en 200) ou fichier quelconque : ce n'est pas un sitemap.
        if (!isRoot) out.incomplete = true;
        return { found: false, children: [] };
      }
      if (sitemap.truncated) out.truncated = true;
      if (sitemap.kind === "urlset") {
        for (const loc of sitemap.locs) addUrl(loc, url);
        return { found: true, children: [] };
      }
      if (depth >= limits.maxDepth) {
        if (sitemap.locs.length > 0) out.truncated = true;
        return { found: true, children: [] };
      }
      return { found: true, children: sitemap.locs };
    } catch (error) {
      fail(describeFetchError(error));
      return { found: false, children: [] };
    }
  };

  for (const start of starts) {
    if (out.fetches >= limits.maxSitemapFiles) {
      out.truncated = true;
      break;
    }
    const startUrl = normalizeCompetitorUrl(start, domain, origin);
    if (!startUrl || visited.has(startUrl)) continue;
    visited.add(startUrl);
    const queue: Array<{ url: string; depth: number }> = [{ url: startUrl, depth: 0 }];
    let rootFound = false;
    while (queue.length > 0) {
      const item = queue.shift()!;
      if (out.fetches >= limits.maxSitemapFiles) {
        out.truncated = true;
        break;
      }
      if (out.urls.length >= limits.maxUrls) {
        out.truncated = true;
        break;
      }
      const isRoot = item.depth === 0;
      const { found, children } = await readOne(item.url, item.depth, isRoot);
      if (isRoot && found) {
        rootFound = true;
        out.foundAny = true;
        out.rootUrl ??= item.url;
      }
      for (const child of children) {
        const n = normalizeCompetitorUrl(child, domain, item.url);
        if (!n || visited.has(n)) continue;
        visited.add(n);
        queue.push({ url: n, depth: item.depth + 1 });
      }
    }
    // Sans sitemap déclaré, le premier candidat trouvé suffit ; sinon on lit tous ceux que robots.txt annonce.
    if (rootFound && declared.length === 0) break;
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Contrôle d'un concurrent
// ─────────────────────────────────────────────────────────────

const WRITE_CHUNK = 500;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Lit le sitemap d'un concurrent suivi, met à jour `SeoCompetitorPage` et les colonnes `sitemap*` de `SiteCompetitor`.
 * Ne lève pas pour un échec réseau du concurrent (statut `error`). Lève `PagesCheckRefusal` si le concurrent est inconnu
 * (`not_found`) ou déjà en cours de contrôle (`already_running`).
 */
export async function checkCompetitorSitemap(input: { siteId: string; competitorId: string; deps?: Partial<PagesDeps> }): Promise<SitemapCheckResult> {
  const deps = withDefaults(input.deps);
  const prisma = await db(deps);
  const competitor = await prisma.siteCompetitor.findFirst({ where: { id: input.competitorId, siteId: input.siteId }, select: { id: true, siteId: true, domain: true, sitemapUrl: true } });
  if (!competitor) throw new PagesCheckRefusal("not_found", "Concurrent introuvable pour ce site.");
  if (running.has(competitor.id)) throw new PagesCheckRefusal("already_running", "Un contrôle de ce concurrent est déjà en cours.");
  running.add(competitor.id);
  try {
    const checkedAt = deps.now();
    const outcome = await readCompetitorSitemaps({ domain: competitor.domain, knownSitemapUrl: competitor.sitemapUrl, fetcher: deps.createFetcher(competitor.domain), sleep: deps.sleep });

    const readKnown = () => prisma.seoCompetitorPage.findMany({ where: { siteId: competitor.siteId, domain: competitor.domain }, select: { url: true } });
    let knownRows = await readKnown();
    const isBaseline = knownRows.length === 0;

    let status: SitemapStatus;
    let reason: string | null = null;
    if (outcome.foundAny) {
      status = "ok";
      if (isBaseline && outcome.incomplete) {
        status = "error";
        reason = "lecture incomplète du plan du site : l'état de référence n'est pas enregistré";
      }
    } else if (outcome.failureReason) {
      status = "error";
      reason = outcome.failureReason;
    } else if (outcome.blocked > 0) {
      status = "error";
      reason = BLOCKED_REASON;
    } else {
      status = "not_found";
    }

    let newPages = 0;
    if (status === "ok") {
      const write = async () => {
        const diff = diffSitemap({ known: new Set(knownRows.map((r) => r.url)), current: outcome.urls, isBaseline });
        newPages = diff.newPages.length;
        await prisma.$transaction([
          // Un seul `firstSeenAt` pour tout le lot : c'est lui qui matérialise la lecture de référence.
          ...chunks(diff.added, WRITE_CHUNK).map((urls) =>
            prisma.seoCompetitorPage.createMany({ data: urls.map((url) => ({ siteId: competitor.siteId, domain: competitor.domain, url, firstSeenAt: checkedAt, lastSeenAt: checkedAt })) }),
          ),
          ...chunks(diff.stillPresent, WRITE_CHUNK).map((urls) => prisma.seoCompetitorPage.updateMany({ where: { siteId: competitor.siteId, url: { in: urls } }, data: { lastSeenAt: checkedAt } })),
          prisma.siteCompetitor.update({ where: { id: competitor.id }, data: { sitemapUrl: outcome.rootUrl ?? competitor.sitemapUrl, sitemapCheckedAt: checkedAt, sitemapStatus: status } }),
        ]);
      };
      try {
        await write();
      } catch (error) {
        // Le verrou `running` ne vaut que dans ce processus : un contrôle du worker et un clic peuvent s'écrire en même temps.
        // La contrainte d'unicité (siteId, url) annule alors toute la transaction : on relit l'état et on rejoue UNE fois
        // (les pages que l'autre contrôle vient d'ajouter sont alors connues ; l'état de référence reste celui du départ).
        if (!isUniqueViolation(error)) throw error;
        knownRows = await readKnown();
        await write();
      }
    } else {
      await prisma.siteCompetitor.update({ where: { id: competitor.id }, data: { sitemapCheckedAt: checkedAt, sitemapStatus: status } });
    }

    return {
      competitorId: competitor.id,
      domain: competitor.domain,
      status,
      reason,
      urlsRead: outcome.urls.length,
      newPages,
      baseline: status === "ok" && isBaseline,
      truncated: outcome.truncated,
      checkedAt: checkedAt.toISOString(),
    };
  } finally {
    running.delete(competitor.id);
  }
}

/**
 * Contrôle à la demande (bouton « Vérifier maintenant ») : refuse un site inconnu ou archivé et un concurrent contrôlé il y a
 * moins de `MANUAL_CHECK_COOLDOWN_MINUTES` minutes (`PagesCheckRefusal`, avec le délai restant).
 */
export async function checkCompetitorSitemapOnDemand(input: { siteId: string; competitorId: string; deps?: Partial<PagesDeps> }): Promise<SitemapCheckResult> {
  const deps = withDefaults(input.deps);
  const prisma = await db(deps);
  const competitor = await prisma.siteCompetitor.findFirst({
    where: { id: input.competitorId, siteId: input.siteId },
    select: { sitemapCheckedAt: true, site: { select: { archivedAt: true } } },
  });
  if (!competitor) throw new PagesCheckRefusal("not_found", "Concurrent introuvable pour ce site.");
  if (competitor.site.archivedAt) throw new PagesCheckRefusal("site_archived", "Ce site est archivé : la veille des concurrents est suspendue. Désarchivez-le pour vérifier.");
  const remaining = cooldownRemainingMs(competitor.sitemapCheckedAt, deps.now());
  if (remaining > 0) {
    const minutes = Math.max(1, Math.ceil(remaining / 60_000));
    throw new PagesCheckRefusal(
      "too_soon",
      `Ce concurrent a été vérifié il y a moins de ${MANUAL_CHECK_COOLDOWN_MINUTES} minutes. Réessayez dans ${minutes} minute${minutes > 1 ? "s" : ""}.`,
      Math.ceil(remaining / 1000),
    );
  }
  return checkCompetitorSitemap({ siteId: input.siteId, competitorId: input.competitorId, deps });
}

/**
 * Contrôle hebdomadaire (worker) : sites non archivés, concurrents jamais contrôlés ou contrôlés il y a plus de
 * `RECHECK_AFTER_DAYS` jours, UN PAR UN avec une pause entre deux concurrents. Ne lève pas pour un concurrent.
 * Exporté pour le worker (à câbler : une fois par jour suffit, seuls les concurrents échus sont lus).
 */
export async function checkCompetitorSitemapsWeekly(opts: { now?: Date; deps?: Partial<PagesDeps> } = {}): Promise<WeeklyPagesSummary> {
  const deps = withDefaults(opts.deps);
  const prisma = await db(deps);
  const now = opts.now ?? deps.now();
  const summary: WeeklyPagesSummary = { checked: 0, ok: 0, notFound: 0, errors: 0, newPages: 0 };

  const candidates = await prisma.siteCompetitor.findMany({
    where: { site: { archivedAt: null }, OR: [{ sitemapCheckedAt: null }, { sitemapCheckedAt: { lt: new Date(now.getTime() - RECHECK_AFTER_DAYS * 86_400_000) } }] },
    orderBy: [{ sitemapCheckedAt: "asc" }, { createdAt: "asc" }],
    select: { id: true, siteId: true, sitemapCheckedAt: true },
  });
  const due = candidates.filter((c) => isDueForWeeklyCheck(c.sitemapCheckedAt, now));

  let first = true;
  for (const c of due) {
    if (!first) await deps.sleep(SITEMAP_LIMITS.pauseBetweenCompetitorsMs);
    first = false;
    try {
      const result = await checkCompetitorSitemap({ siteId: c.siteId, competitorId: c.id, deps });
      summary.checked += 1;
      summary.newPages += result.newPages;
      if (result.status === "ok") summary.ok += 1;
      else if (result.status === "not_found") summary.notFound += 1;
      else summary.errors += 1;
    } catch (error) {
      // Déjà en cours (bouton) : on laisse faire. Toute autre panne (base) compte comme une erreur, sans arrêter la boucle.
      if (error instanceof PagesCheckRefusal) continue;
      summary.checked += 1;
      summary.errors += 1;
      console.error("[competitors-pages] contrôle du sitemap impossible", error instanceof Error ? error.message : "erreur");
    }
  }
  return summary;
}

// ─────────────────────────────────────────────────────────────
// Lecture pour l'écran
// ─────────────────────────────────────────────────────────────

/**
 * Pour chaque concurrent suivi : statut, dernier contrôle, nombre de pages connues et nouvelles pages de la fenêtre (les plus
 * récentes d'abord, `MAX_NEW_PAGES_PER_COMPETITOR` au plus). Null si le site n'existe pas. Lecture seule, aucun réseau.
 */
export async function loadCompetitorNewPages(siteId: string, opts: { days?: number; now?: Date; deps?: Pick<PagesDeps, "prisma"> } = {}): Promise<CompetitorPagesReport | null> {
  const prisma = await db(opts.deps ?? {});
  const days = opts.days ?? NEW_PAGES_WINDOW_DAYS;
  const now = opts.now ?? new Date();
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, archivedAt: true, competitors: { orderBy: { createdAt: "asc" }, select: { id: true, domain: true, name: true, sitemapCheckedAt: true, sitemapStatus: true } } },
  });
  if (!site) return null;

  const groups = await prisma.seoCompetitorPage.groupBy({ by: ["domain"], where: { siteId }, _count: { _all: true }, _min: { firstSeenAt: true } });
  const byDomain = new Map(groups.map((g) => [g.domain, { total: g._count._all, baseline: g._min.firstSeenAt ?? null }]));
  const cutoff = windowStart(now, days);

  const competitors: CompetitorPagesCard[] = [];
  for (const c of site.competitors) {
    const stats = byDomain.get(c.domain);
    const baselineAt = stats?.baseline ? baselineOf([stats.baseline]) : null;
    const status = isSitemapStatus(c.sitemapStatus) ? c.sitemapStatus : null;
    let newPages: CompetitorPagesCard["newPages"] = [];
    let newPagesCount = 0;
    if (baselineAt) {
      const where = { siteId, domain: c.domain, firstSeenAt: { gt: baselineAt, gte: cutoff } };
      const [rows, count] = await Promise.all([
        prisma.seoCompetitorPage.findMany({ where, orderBy: [{ firstSeenAt: "desc" }, { id: "desc" }], take: MAX_NEW_PAGES_PER_COMPETITOR, select: { url: true, title: true, firstSeenAt: true } }),
        prisma.seoCompetitorPage.count({ where }),
      ]);
      newPages = rows.map((r) => ({ url: r.url, title: displayTitle(r.url, r.title), firstSeenAt: r.firstSeenAt.toISOString() }));
      newPagesCount = count;
    }
    competitors.push({
      competitorId: c.id,
      domain: c.domain,
      name: c.name,
      status,
      statusMessage: statusMessage(status),
      checkedAt: c.sitemapCheckedAt ? c.sitemapCheckedAt.toISOString() : null,
      totalPages: stats ? stats.total : null,
      baselineAt: baselineAt ? baselineAt.toISOString() : null,
      referenceOnly: isReferenceOnly(baselineAt, c.sitemapCheckedAt),
      newPages,
      newPagesCount,
    });
  }
  return { siteId, siteArchived: site.archivedAt !== null, days, competitors };
}
