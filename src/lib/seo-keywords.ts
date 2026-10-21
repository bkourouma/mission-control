import type { Prisma, SeoKeyword, SerpCheck } from "@/generated/prisma/client";
import { mapLimit } from "@/lib/async";
import type { SiteInfo } from "@/lib/analytics";
import { prisma } from "@/lib/db";
import { repoKey } from "@/lib/repos";
import { HttpError, notFound } from "@/lib/http";
import type { DossierSerp, DossierTargets } from "@/lib/seo";
import type { SerpFetch } from "@/lib/serper";
import {
  CHECK_EVERY_DAYS,
  competitorStats,
  isDue,
  MAX_TRACKED,
  normalizeQuery,
  ownResult,
  SERP_COUNTRY,
  SERP_COUNTRY_LABEL,
  visibilitySeries,
  type KeywordCheckDto,
  type KeywordsDto,
  type KeywordStatus,
  type KeywordTargetDto,
  type SerpResult,
  type Snapshot,
} from "@/lib/serp";
import { findSite, sharedClient, type UmamiClient } from "@/lib/umami";

/**
 * Mots-clés objectifs d'un site, côté serveur : liste et statistiques (concurrents, part de visibilité), décisions
 * (suivre / écarter), relevé de la 1re page Google (chaque semaine par le worker, et pour chaque analyse SEO), et
 * propositions de Claude reçues avec le rapport d'une analyse.
 */

/** Relevés gardés à l'écran par mot-clé (≈ 6 mois à raison d'un par semaine). */
const HISTORY = 26;
/** Pour une analyse, un relevé de moins de 3 jours est assez frais : pas de nouvelle recherche payante. */
const FRESH_FOR_AUDIT_MS = 3 * 86_400_000;
/** Mots-clés de Search Console relevés en plus des objectifs pour une analyse (les plus affichés). */
const AUDIT_EXTRA_QUERIES = 6;
/** Domaines tracés dans la courbe de visibilité : le site + les principaux concurrents. */
const SERIES_COMPETITORS = 4;

type KeywordWithChecks = SeoKeyword & { checks: SerpCheck[] };

function readResults(raw: string): SerpResult[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as SerpResult[]) : [];
  } catch {
    return [];
  }
}

/** La position du site est recalculée avec le domaine actuel (il a pu changer dans Umami depuis le relevé). */
function checkDto(c: SerpCheck, domain: string): KeywordCheckDto & { results: SerpResult[] } {
  const results = readResults(c.results);
  const own = ownResult(results, domain);
  return { checkedAt: c.checkedAt.toISOString(), ownPosition: own?.position ?? null, ownUrl: own?.url ?? null, results };
}

function toDto(k: KeywordWithChecks, domain: string): KeywordTargetDto {
  const checks = k.checks.map((c) => checkDto(c, domain)); // du plus récent au plus ancien
  const strip = (c: KeywordCheckDto): KeywordCheckDto => ({ checkedAt: c.checkedAt, ownPosition: c.ownPosition, ownUrl: c.ownUrl });
  return {
    id: k.id,
    query: k.query,
    status: k.status as KeywordStatus,
    reason: k.reason,
    page: k.page,
    createdAt: k.createdAt.toISOString(),
    latest: checks[0] ?? null,
    previous: checks[1] ? strip(checks[1]) : null,
    history: checks.map(strip).reverse(),
  };
}

const snapshot = (query: string, c: { checkedAt: string; results: SerpResult[] }): Snapshot => ({ query, checkedAt: c.checkedAt, results: c.results });

async function loadKeywords(siteId: string, where: Prisma.SeoKeywordWhereInput = {}): Promise<KeywordWithChecks[]> {
  return prisma.seoKeyword.findMany({ where: { siteId, ...where }, include: { checks: { orderBy: { checkedAt: "desc" }, take: HISTORY } }, orderBy: { createdAt: "asc" } });
}

/**
 * Aligne le domaine mémorisé sur les mots-clés du site (`SeoKeyword.siteDomain`) sur le domaine actuel. Le domaine a pu changer
 * (réglage du site) depuis le relevé : il sert au calcul de la position au prochain relevé. C'est une écriture : jamais appelée
 * en lecture, seulement par les chemins d'écriture (ajout, analyse SEO, relevé hebdomadaire). Renvoie le nombre de mots-clés mis à jour.
 */
export async function syncKeywordDomain(siteId: string, domain: string): Promise<number> {
  if (!domain) return 0;
  const { count } = await prisma.seoKeyword.updateMany({ where: { siteId, siteDomain: { not: domain } }, data: { siteDomain: domain } });
  return count;
}

const ARCHIVED_MESSAGE = (what: string) => `Ce site est archivé : réactivez-le pour ${what}.`;

/** Refuse (400) toute écriture sur un site ARCHIVÉ du module SEO (`Site.archivedAt`). Site inconnu ou actif : rien. */
export async function assertSiteWritable(siteId: string, what = "modifier ses mots-clés"): Promise<void> {
  const site = await prisma.site.findUnique({ where: { umamiWebsiteId: siteId }, select: { archivedAt: true } });
  if (site?.archivedAt) throw new HttpError(400, ARCHIVED_MESSAGE(what));
}

/**
 * Refuse (400) une écriture confiée à un dépôt relié (`ProjectRepo.siteId`) à un site ARCHIVÉ du module SEO. Dépôt sans lien
 * avec un site, ou site actif ou absent : rien (la route de délégation sert aussi aux projets sans SEO).
 */
export async function assertRepoSiteWritable(repoFullName: string, what = "lui confier une tâche"): Promise<void> {
  const linked = await prisma.projectRepo.findMany({ where: { siteId: { not: null } }, select: { fullName: true, siteId: true } });
  const repo = linked.find((r) => repoKey(r.fullName) === repoKey(repoFullName));
  if (repo?.siteId) await assertSiteWritable(repo.siteId, what);
}

/**
 * Site des anciennes routes (`/api/analytics/[id]/…`, où `id` est l'identifiant Umami). Le domaine vient d'abord du Site du module
 * SEO (`Site.umamiWebsiteId = id`) ; Umami n'est qu'un repli pour un site pas encore créé dans le module. Avec `write`, un site
 * archivé est refusé. L'`id` renvoyé reste celui d'Umami : c'est la clé des mots-clés et des analyses existants.
 */
export async function resolveLegacySite(id: string, opts: { write?: boolean; what?: string; umami?: UmamiClient | null } = {}): Promise<SiteInfo> {
  const site = await prisma.site.findUnique({ where: { umamiWebsiteId: id }, select: { name: true, domain: true, archivedAt: true } });
  if (site) {
    if (opts.write && site.archivedAt) throw new HttpError(400, ARCHIVED_MESSAGE(opts.what ?? "modifier ses mots-clés"));
    if (site.domain.trim()) return { id, name: site.name, domain: site.domain };
  }
  const umami = opts.umami === undefined ? sharedClient() : opts.umami;
  if (!umami) throw new HttpError(400, site ? "Ce site n'a pas de domaine : renseignez-le dans les paramètres du site." : "Umami n'est pas relié : impossible de retrouver ce site.");
  const found = await findSite(umami, id);
  if (!found) throw notFound("Site");
  return found;
}

/** Tout ce que montre la section « Mots-clés objectifs » de la page d'un site. */
export async function getKeywords(siteId: string, domain: string, configured: boolean): Promise<KeywordsDto> {
  // Lecture seule : le domaine mémorisé sur les mots-clés est mis à jour par `syncKeywordDomain`, lors d'une écriture.
  const rows = await loadKeywords(siteId);
  const tracked = rows.filter((k) => k.status === "TRACKED");

  const fullChecks = new Map(tracked.map((k) => [k.id, k.checks.map((c) => checkDto(c, domain))]));
  const latest = tracked.flatMap((k) => (fullChecks.get(k.id)![0] ? [snapshot(k.query, fullChecks.get(k.id)![0])] : []));
  const previous = tracked.flatMap((k) => (fullChecks.get(k.id)![1] ? [snapshot(k.query, fullChecks.get(k.id)![1])] : []));
  const competitors = competitorStats(latest, previous, domain);
  const seriesDomains = [...competitors.filter((c) => c.self), ...competitors.filter((c) => !c.self).slice(0, SERIES_COMPETITORS)].map((c) => c.domain);
  const all = tracked.flatMap((k) => fullChecks.get(k.id)!.map((c) => snapshot(k.query, c)));
  const lastCheckAt = all.reduce<string | null>((max, s) => (!max || s.checkedAt > max ? s.checkedAt : max), null);

  return {
    configured,
    country: SERP_COUNTRY,
    countryLabel: SERP_COUNTRY_LABEL,
    maxTracked: MAX_TRACKED,
    checkEveryDays: CHECK_EVERY_DAYS,
    domain,
    tracked: tracked.map((k) => toDto(k, domain)),
    proposed: rows.filter((k) => k.status === "PROPOSED").map((k) => toDto(k, domain)),
    rejected: rows.filter((k) => k.status === "REJECTED").map((k) => ({ id: k.id, query: k.query })),
    competitors,
    series: visibilitySeries(all, seriesDomains, domain),
    seriesDomains,
    lastCheckAt,
  };
}

async function assertRoom(siteId: string, exceptId?: string): Promise<void> {
  const count = await prisma.seoKeyword.count({ where: { siteId, status: "TRACKED", ...(exceptId ? { id: { not: exceptId } } : {}) } });
  if (count >= MAX_TRACKED) throw new HttpError(409, `Déjà ${MAX_TRACKED} mots-clés objectifs : retirez-en un avant d'en suivre un autre.`);
}

/** Ajout à la main : le mot-clé devient tout de suite un objectif suivi. */
export async function addKeyword(siteId: string, domain: string, query: string): Promise<SeoKeyword> {
  const q = normalizeQuery(query);
  if (q.length < 2) throw new HttpError(400, "Mot-clé trop court.");
  await syncKeywordDomain(siteId, domain);
  const existing = await prisma.seoKeyword.findUnique({ where: { siteId_query: { siteId, query: q } } });
  if (existing?.status === "TRACKED") throw new HttpError(409, `« ${q} » est déjà suivi.`);
  await assertRoom(siteId);
  return existing
    ? prisma.seoKeyword.update({ where: { id: existing.id }, data: { status: "TRACKED" } })
    : prisma.seoKeyword.create({ data: { siteId, siteDomain: domain, query: q, status: "TRACKED" } });
}

/** Suivre (objectif), écarter (Claude ne le repropose plus) ou remettre en proposition. */
export async function setKeywordStatus(siteId: string, id: string, status: KeywordStatus): Promise<SeoKeyword> {
  const kw = await prisma.seoKeyword.findFirst({ where: { id, siteId } });
  if (!kw) throw notFound("Mot-clé");
  if (status === "TRACKED" && kw.status !== "TRACKED") await assertRoom(siteId, id);
  return prisma.seoKeyword.update({ where: { id }, data: { status } });
}

// ─────────────────────────────────────────────────────────────
// Relevés de la 1re page Google
// ─────────────────────────────────────────────────────────────

/** Relève la 1re page Google d'un mot-clé et l'enregistre. */
export async function checkKeyword(serp: SerpFetch, kw: Pick<SeoKeyword, "id" | "query" | "siteDomain">, now = new Date()): Promise<DossierSerp> {
  const results = await serp(kw.query);
  const own = ownResult(results, kw.siteDomain);
  await prisma.serpCheck.create({ data: { keywordId: kw.id, country: SERP_COUNTRY, ownPosition: own?.position ?? null, ownUrl: own?.url ?? null, results: JSON.stringify(results), checkedAt: now } });
  return { query: kw.query, tracked: true, checkedAt: now.toISOString(), ownPosition: own?.position ?? null, results };
}

/**
 * Worker : relève les objectifs dont le dernier relevé date d'une semaine (ou jamais relevés : un objectif tout juste
 * validé est relevé au tour suivant). Une recherche après l'autre ; une erreur Serper (clé, crédits) arrête le tour.
 */
export async function runDueChecks(serp: SerpFetch, now = Date.now(), max = 40): Promise<{ checked: number; error: string | null }> {
  const tracked = await prisma.seoKeyword.findMany({ where: { status: "TRACKED" }, include: { checks: { orderBy: { checkedAt: "desc" }, take: 1, select: { checkedAt: true } } }, orderBy: { createdAt: "asc" } });
  const due = tracked.filter((k) => isDue(k.checks[0]?.checkedAt ?? null, now)).slice(0, max);
  // Le domaine du site a pu changer depuis le dernier relevé : on repart du domaine actuel (c'est ici, en écriture, pas à la lecture).
  const siteIds = [...new Set(due.map((k) => k.siteId))];
  const sites = siteIds.length ? await prisma.site.findMany({ where: { umamiWebsiteId: { in: siteIds } }, select: { umamiWebsiteId: true, domain: true } }) : [];
  for (const s of sites) if (s.umamiWebsiteId) await syncKeywordDomain(s.umamiWebsiteId, s.domain);
  const domainOf = new Map(sites.map((s) => [s.umamiWebsiteId, s.domain]));
  let checked = 0;
  for (const kw of due) {
    try {
      await checkKeyword(serp, { ...kw, siteDomain: domainOf.get(kw.siteId)?.trim() || kw.siteDomain }, new Date(now));
      checked++;
    } catch (err) {
      return { checked, error: (err as Error).message };
    }
  }
  return { checked, error: null };
}

/**
 * Pour une analyse SEO : les objectifs (relevé frais réutilisé, sinon relevé maintenant et enregistré) et quelques
 * mots-clés importants de Search Console (relevés pour l'analyse seulement), puis le classement des concurrents.
 * Sans clé Serper, ou si Serper échoue, le dossier le dit et Claude se rabat sur sa recherche web.
 */
export async function prepareTargets(serp: SerpFetch | null, siteId: string, domain: string, searchConsoleQueries: string[], now = Date.now()): Promise<DossierTargets> {
  await syncKeywordDomain(siteId, domain);
  const rows = await loadKeywords(siteId);
  const tracked = rows.filter((k) => k.status === "TRACKED");
  let serpError: string | null = serp ? null : "Pas de clé Serper (SERPER_API_KEY) : aucune 1re page Google relevée, la recherche web les remplace.";
  const guard = async <T>(fn: () => Promise<T>): Promise<T | null> => {
    if (serpError && serp) return null; // Serper a déjà échoué (clé, crédits) : on n'insiste pas
    try {
      return await fn();
    } catch (err) {
      serpError = (err as Error).message;
      return null;
    }
  };

  const serpTracked: (DossierSerp | null)[] = await mapLimit(tracked, 3, async (k) => {
    const last = k.checks[0];
    if (last && now - last.checkedAt.getTime() < FRESH_FOR_AUDIT_MS) {
      const c = checkDto(last, domain);
      return { query: k.query, tracked: true, checkedAt: c.checkedAt, ownPosition: c.ownPosition, results: c.results };
    }
    return serp ? guard(() => checkKeyword(serp, { ...k, siteDomain: domain }, new Date(now))) : null;
  });

  const known = new Set(tracked.map((k) => k.query));
  const extras = [...new Set(searchConsoleQueries.map(normalizeQuery))].filter((q) => q && !known.has(q)).slice(0, AUDIT_EXTRA_QUERIES);
  const serpExtra: (DossierSerp | null)[] = serp
    ? await mapLimit(extras, 3, (query) =>
        guard(async () => {
          const results = await serp(query);
          return { query, tracked: false, checkedAt: new Date(now).toISOString(), ownPosition: ownResult(results, domain)?.position ?? null, results };
        }),
      )
    : [];

  // Concurrents : dernier relevé de chaque objectif (y compris celui qu'on vient de faire) contre le précédent.
  const latestByQuery = new Map(serpTracked.filter((s): s is DossierSerp => !!s).map((s) => [s.query, s]));
  const latest = tracked.flatMap((k) => (latestByQuery.has(k.query) ? [snapshot(k.query, latestByQuery.get(k.query)!)] : []));
  const previous = tracked.flatMap((k) => {
    const cur = latestByQuery.get(k.query);
    const before = k.checks.map((c) => checkDto(c, domain)).find((c) => cur && c.checkedAt < cur.checkedAt);
    return before ? [snapshot(k.query, before)] : [];
  });

  return {
    country: SERP_COUNTRY,
    maxTracked: MAX_TRACKED,
    tracked: tracked.map((k) => {
      const history = k.checks.map((c) => checkDto(c, domain)).reverse();
      const cur = latestByQuery.get(k.query);
      if (cur && !history.some((h) => h.checkedAt === cur.checkedAt)) history.push({ ...cur, ownUrl: null });
      return { query: k.query, page: k.page, reason: k.reason, googlePosition: cur?.ownPosition ?? null, history: history.map((h) => ({ date: h.checkedAt.slice(0, 10), position: h.ownPosition })), searchConsole: null };
    }),
    proposed: rows.filter((k) => k.status === "PROPOSED").map((k) => k.query),
    rejected: rows.filter((k) => k.status === "REJECTED").map((k) => k.query),
    competitors: competitorStats(latest, previous, domain),
    serp: [...serpTracked, ...serpExtra].filter((s): s is DossierSerp => !!s),
    serpError,
  };
}

// ─────────────────────────────────────────────────────────────
// Propositions de Claude (rapport d'une analyse)
// ─────────────────────────────────────────────────────────────

export interface ProposedTarget {
  query: string;
  reason: string;
  page?: string | null;
}

/**
 * Les mots-clés que Claude propose comme objectifs deviennent des propositions à valider. Celles d'une analyse
 * précédente restées sans réponse sont remplacées ; un mot-clé déjà suivi ou écarté n'est jamais touché.
 */
export async function saveProposals(tx: Prisma.TransactionClient, run: { id: string; siteId: string; siteDomain: string }, targets: ProposedTarget[]): Promise<number> {
  const wanted = new Map<string, ProposedTarget>();
  for (const t of targets) {
    const q = normalizeQuery(t.query);
    if (q.length >= 2 && !wanted.has(q) && wanted.size < MAX_TRACKED) wanted.set(q, t);
  }
  const existing = await tx.seoKeyword.findMany({ where: { siteId: run.siteId }, select: { id: true, query: true, status: true } });
  const stale = existing.filter((k) => k.status === "PROPOSED" && !wanted.has(k.query)).map((k) => k.id);
  if (stale.length) await tx.seoKeyword.deleteMany({ where: { id: { in: stale } } });
  const byQuery = new Map(existing.map((k) => [k.query, k]));
  let saved = 0;
  for (const [query, t] of wanted) {
    const cur = byQuery.get(query);
    const data = { reason: t.reason || null, page: t.page || null, auditId: run.id, siteDomain: run.siteDomain };
    if (!cur) await tx.seoKeyword.create({ data: { siteId: run.siteId, query, status: "PROPOSED", ...data } });
    else if (cur.status === "PROPOSED") await tx.seoKeyword.update({ where: { id: cur.id }, data });
    else continue;
    saved++;
  }
  return saved;
}
