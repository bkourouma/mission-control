import { READABLE_CHECK, measureCheck } from "@/lib/seo/rank-measure";
import type { Prisma, SeoKeyword, SerpCheck } from "@/generated/prisma/client";
import type { SiteInfo } from "@/lib/analytics";
import { isDataForSeoConfigured } from "@/lib/dataforseo/config";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { repoKey } from "@/lib/repos";
import type { DossierSerp, DossierTargets } from "@/lib/seo";
import { countryLabelFor } from "@/lib/seo/keyword-location";
import { preferredRowByQuery, SITE_PLACE_KEY } from "@/lib/seo/keyword-place-key";
import { hasOwnPlace, keywordPlacePhrase } from "@/lib/seo/rank-keyword-place";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { parseRankResults, UNKNOWN_LOCATION_CODE, weekStartOf, type RankDevice } from "@/lib/seo/rank-types";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { addSiteKeyword, MAX_SITE_KEYWORDS as MAX_TRACKED, updateSiteKeyword } from "@/lib/seo/site-keywords";
import {
  AGENT_PROPOSALS_MAX,
  CHECK_EVERY_DAYS,
  competitorStats,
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
 * Mots-clés suivis d'un site pour les anciennes routes (`/api/analytics/[id]/…`, où `id` est l'identifiant Umami), l'ancien
 * écran Positions, l'Agent SEO et le rapport d'analyse.
 *
 * Schéma de rattachement : un mot-clé appartient à un Site du module SEO par `seoSiteId` (= `Site.id`). Son `siteId` est
 * l'identifiant Umami du site s'il en a un, sinon `Site.id` (règle `siteId = umamiWebsiteId ?? id`). Un mot-clé hérité n'a
 * pas de `seoSiteId` (« orphelin ») : il reste lisible ici, via son `siteId`, et se rattache depuis l'écran des mots-clés.
 * Sans Site (repli Umami seul), l'ancien comportement est conservé : le mot-clé est écrit en orphelin (`siteId` = Umami).
 *
 * Les fonctions prennent toujours l'identifiant UMAMI du site en 1er argument. Il n'y a plus de relevé à la demande : les
 * positions sont relevées chaque semaine par `seo/rank-collect.ts` (DataForSEO) dans `SeoRankCheck`, et seulement lues ici.
 */

/** Relevés gardés à l'écran par mot-clé (≈ 6 mois à raison d'un par semaine). */
const HISTORY = 26;
/** Domaines tracés dans la courbe de visibilité : le site + les principaux concurrents. */
const SERIES_COMPETITORS = 4;
/** Mots-clés suivis détaillés dans le dossier d'une analyse (les plus importants) : au-delà, le dossier serait trop gros. */
export const AUDIT_TRACKED_DETAIL = 60;
/** Sommet de page retenu pour ce DTO et le dossier (le relevé en garde 100). */
const TOP = 10;

// ─────────────────────────────────────────────────────────────
// Site et mots-clés d'un identifiant Umami
// ─────────────────────────────────────────────────────────────

interface SiteRef {
  id: string;
  umamiWebsiteId: string | null;
  country: string;
  language: string;
}

/** Le Site du module SEO relié à cet identifiant Umami ; null = site connu d'Umami seulement (repli). */
async function siteOfUmami(umamiId: string): Promise<SiteRef | null> {
  return prisma.site.findUnique({ where: { umamiWebsiteId: umamiId }, select: { id: true, umamiWebsiteId: true, country: true, language: true } });
}

/** Mots-clés du site : rattachés au Site, ou hérités qui portent son identifiant Umami. */
const keywordWhere = (umamiId: string, site: SiteRef | null): Prisma.SeoKeywordWhereInput =>
  site ? { OR: [{ seoSiteId: site.id }, { siteId: umamiId }] } : { siteId: umamiId };

// ─────────────────────────────────────────────────────────────
// Lecture des relevés
// ─────────────────────────────────────────────────────────────

/** Un relevé tel que les écrans le voient : sommet de page seulement, titres vides. */
interface Check {
  checkedAt: Date;
  ownPosition: number | null;
  ownUrl: string | null;
  results: SerpResult[];
}

interface RankCheck extends Check {
  device: RankDevice;
  /** Position réelle du site (1-100) ; null = non classé. `ownPosition` n'en garde que la 1re page. */
  position: number | null;
}

/** Résultats compacts [[rang, domaine, url?]] -> top 10 au format de l'ancien écran (`title` vide). */
function topResults(raw: string): SerpResult[] {
  return parseRankResults(raw)
    .filter(([rank]) => rank >= 1 && rank <= TOP)
    .map(([rank, domain, url]) => ({ position: rank, domain, url: url ?? "", title: "" }))
    .sort((a, b) => a.position - b.position);
}

/**
 * Relevés SeoRankCheck de mots-clés d'un site, en UNE requête : appareils demandés, lieu du mot-clé (les relevés repris de
 * Serper, sans lieu connu, comptent aussi), 26 dernières semaines. Du plus récent au plus ancien, au plus HISTORY par
 * (mot-clé, appareil). Lit `results` (nécessaire aux concurrents) mais aucune autre colonne inutile.
 */
async function loadRankChecks(site: SiteRef, keywords: readonly SeoKeyword[], devices: readonly RankDevice[], now: number): Promise<Map<string, RankCheck[]>> {
  const out = new Map<string, RankCheck[]>();
  if (!keywords.length) return out;
  const wanted = new Map(keywords.map((k) => [k.id, resolveKeywordPlace(k, site)?.locationCode ?? null]));
  const rows = await prisma.seoRankCheck.findMany({
    where: { siteId: site.id, keywordId: { in: [...wanted.keys()] }, device: { in: [...devices] }, weekStart: { gte: weekStartOf(new Date(now - HISTORY * 7 * 86_400_000)) }, ...READABLE_CHECK },
    select: { keywordId: true, device: true, locationCode: true, weekStart: true, checkedAt: true, position: true, url: true, results: true, status: true, depthRead: true },
    orderBy: { checkedAt: "desc" },
  });
  // Une seule ligne par (mot-clé, appareil, semaine) : le lieu du mot-clé l'emporte sur un lieu inconnu.
  const kept = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const code = wanted.get(r.keywordId);
    if (r.locationCode !== code && r.locationCode !== UNKNOWN_LOCATION_CODE) continue;
    if (measureCheck(r) === "unknown") continue;
    const key = `${r.keywordId}|${r.device}|${r.weekStart}`;
    const cur = kept.get(key);
    if (!cur || (cur.locationCode === UNKNOWN_LOCATION_CODE && r.locationCode === code)) kept.set(key, r);
  }
  const perDevice = new Map<string, number>();
  for (const r of [...kept.values()].sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())) {
    const count = perDevice.get(`${r.keywordId}|${r.device}`) ?? 0;
    if (count >= HISTORY) continue;
    perDevice.set(`${r.keywordId}|${r.device}`, count + 1);
    const inTop = r.position !== null && r.position >= 1 && r.position <= TOP;
    const list = out.get(r.keywordId) ?? [];
    list.push({ checkedAt: r.checkedAt, device: r.device as RankDevice, position: r.position, ownPosition: inTop ? r.position : null, ownUrl: inTop ? r.url : null, results: topResults(r.results) });
    out.set(r.keywordId, list);
  }
  return out;
}

function readSerpResults(raw: string): SerpResult[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? (v as SerpResult[]) : [];
  } catch {
    return [];
  }
}

/** Mots-clés hérités sans relevé SeoRankCheck : l'ancien historique SerpCheck. La position est recalculée avec le domaine actuel. */
async function loadLegacyChecks(ids: readonly string[], domain: string, now: number): Promise<Map<string, Check[]>> {
  const out = new Map<string, Check[]>();
  if (!ids.length) return out;
  const rows: SerpCheck[] = await prisma.serpCheck.findMany({
    where: { keywordId: { in: [...ids] }, checkedAt: { gte: new Date(now - HISTORY * 7 * 86_400_000) } },
    orderBy: { checkedAt: "desc" },
  });
  for (const c of rows) {
    const list = out.get(c.keywordId) ?? [];
    if (list.length >= HISTORY) continue;
    const results = readSerpResults(c.results);
    const own = ownResult(results, domain);
    list.push({ checkedAt: c.checkedAt, ownPosition: own?.position ?? null, ownUrl: own?.url ?? null, results });
    out.set(c.keywordId, list);
  }
  return out;
}

const checkDto = (c: Check): KeywordCheckDto => ({ checkedAt: c.checkedAt.toISOString(), ownPosition: c.ownPosition, ownUrl: c.ownUrl });

function toDto(k: SeoKeyword, checks: readonly Check[]): KeywordTargetDto {
  // `checks` : du plus récent au plus ancien.
  return {
    id: k.id,
    query: k.query,
    status: k.status as KeywordStatus,
    reason: k.reason,
    page: k.page,
    createdAt: k.createdAt.toISOString(),
    latest: checks[0] ? { ...checkDto(checks[0]), results: checks[0].results } : null,
    previous: checks[1] ? checkDto(checks[1]) : null,
    history: checks.map(checkDto).reverse(),
  };
}

const snapshot = (query: string, c: Check): Snapshot => ({ query, checkedAt: c.checkedAt.toISOString(), results: c.results });

/**
 * Identité d'un mot-clé dans les calculs de concurrence (`competitorStats`, `visibilitySeries` rapprochent les relevés par
 * `Snapshot.query`) : la requête seule au lieu du site, la requête et sa clé de lieu sinon. Deux lieux d'une même requête
 * restent ainsi deux mots-clés distincts au lieu de se confondre.
 */
const snapshotKey = (k: Pick<SeoKeyword, "query" | "placeKey">): string => (k.placeKey === SITE_PLACE_KEY ? k.query : `${k.query}|${k.placeKey}`);

/**
 * Aligne le domaine mémorisé sur les mots-clés du site (`SeoKeyword.siteDomain`) sur le domaine actuel. Le domaine a pu changer
 * (réglage du site) depuis le relevé. C'est une écriture : jamais appelée en lecture, seulement par les chemins d'écriture
 * (ajout, analyse SEO). Renvoie le nombre de mots-clés mis à jour.
 */
export async function syncKeywordDomain(siteId: string, domain: string): Promise<number> {
  if (!domain) return 0;
  const site = await siteOfUmami(siteId);
  const { count } = await prisma.seoKeyword.updateMany({ where: { AND: [keywordWhere(siteId, site), { siteDomain: { not: domain } }] }, data: { siteDomain: domain } });
  return count;
}

const ARCHIVED_MESSAGE = (what: string) => `Ce site est archivé : réactivez-le pour ${what}.`;

/** Refuse (400) toute écriture sur un site ARCHIVÉ du module SEO (`Site.archivedAt`). Site inconnu ou actif : rien. */
export async function assertSiteWritable(siteId: string, what = "modifier ses mots-clés"): Promise<void> {
  // L'identifiant est celui d'Umami ou, pour un site sans Umami, le Site.id (clé `umamiWebsiteId ?? id`).
  const site = (await prisma.site.findUnique({ where: { umamiWebsiteId: siteId }, select: { archivedAt: true } })) ?? (await prisma.site.findUnique({ where: { id: siteId }, select: { archivedAt: true } }));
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

/**
 * Tout ce que montre l'ancien écran des mots-clés d'un site. `configured` n'est conservé que pour la signature : la valeur
 * renvoyée dit si DataForSEO est configuré. Les relevés viennent de SeoRankCheck (ordinateur, lieu du mot-clé, 26 semaines) ;
 * un mot-clé hérité sans rattachement ni relevé garde son historique SerpCheck.
 */
export async function getKeywords(siteId: string, domain: string, configured: boolean): Promise<KeywordsDto> {
  void configured;
  const now = Date.now();
  const site = await siteOfUmami(siteId);
  const rows = await prisma.seoKeyword.findMany({ where: keywordWhere(siteId, site), orderBy: { createdAt: "asc" } });
  const live = rows.filter((k) => k.status !== "REJECTED");

  const ranks = site ? await loadRankChecks(site, live, ["desktop"], now) : new Map<string, RankCheck[]>();
  const legacy = await loadLegacyChecks(
    live.filter((k) => !k.seoSiteId && !ranks.get(k.id)?.length).map((k) => k.id),
    domain,
    now,
  );
  const checksOf = (k: SeoKeyword): readonly Check[] => ranks.get(k.id) ?? legacy.get(k.id) ?? [];

  const tracked = rows.filter((k) => k.status === "TRACKED");
  const latest = tracked.flatMap((k) => (checksOf(k)[0] ? [snapshot(snapshotKey(k), checksOf(k)[0])] : []));
  const previous = tracked.flatMap((k) => (checksOf(k)[1] ? [snapshot(snapshotKey(k), checksOf(k)[1])] : []));
  const competitors = competitorStats(latest, previous, domain);
  const seriesDomains = [...competitors.filter((c) => c.self), ...competitors.filter((c) => !c.self).slice(0, SERIES_COMPETITORS)].map((c) => c.domain);
  const all = tracked.flatMap((k) => checksOf(k).map((c) => snapshot(snapshotKey(k), c)));
  const lastCheckAt = all.reduce<string | null>((max, s) => (!max || s.checkedAt > max ? s.checkedAt : max), null);

  return {
    configured: isDataForSeoConfigured(),
    country: SERP_COUNTRY,
    countryLabel: SERP_COUNTRY_LABEL,
    maxTracked: MAX_TRACKED,
    checkEveryDays: CHECK_EVERY_DAYS,
    domain,
    tracked: tracked.map((k) => toDto(k, checksOf(k))),
    proposed: rows.filter((k) => k.status === "PROPOSED").map((k) => toDto(k, checksOf(k))),
    rejected: rows.filter((k) => k.status === "REJECTED").map((k) => ({ id: k.id, query: k.query })),
    competitors,
    series: visibilitySeries(all, seriesDomains, domain),
    seriesDomains,
    lastCheckAt,
    orphans: rows.filter((k) => !k.seoSiteId).length,
  };
}

// ─────────────────────────────────────────────────────────────
// Ajout et décision
// ─────────────────────────────────────────────────────────────

/** Place restante parmi les mots-clés suivis du site (plafond `MAX_SITE_KEYWORDS`, 500 par défaut) (repli sans Site : mots-clés hérités de cet identifiant Umami). */
async function assertRoom(umamiId: string, site: SiteRef | null, exceptId?: string): Promise<void> {
  const count = await prisma.seoKeyword.count({ where: { AND: [keywordWhere(umamiId, site), { status: "TRACKED" }, ...(exceptId ? [{ id: { not: exceptId } }] : [])] } });
  if (count >= MAX_TRACKED) throw new HttpError(409, `Déjà ${MAX_TRACKED} mots-clés suivis : retirez-en un avant d'en suivre un autre.`);
}

/**
 * Ajout à la main : le mot-clé devient tout de suite un mot-clé suivi (relevé au prochain tour du worker, jamais tout de suite).
 * Avec un Site : délégué à `addSiteKeyword` (source « manual »). Sans Site : mot-clé hérité (orphelin), même plafond.
 */
export async function addKeyword(siteId: string, domain: string, query: string): Promise<SeoKeyword> {
  const q = normalizeQuery(query);
  if (q.length < 2) throw new HttpError(400, "Mot-clé trop court.");
  const site = await siteOfUmami(siteId);
  if (site) {
    const report = await addSiteKeyword(site.id, { query: q }, { source: "manual" });
    if (report.alreadyTracked > 0 && report.added === 0 && report.reactivated === 0) throw new HttpError(409, `« ${q} » est déjà suivi.`);
    // Ajout sans lieu = lieu du site : parmi les lieux de la requête, la ligne suivie du lieu du site (choix déterministe).
    const rows = await prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, query: q } });
    const row = preferredRowByQuery(rows, locationCodeForCountry(site.country) ?? null).get(q);
    if (!row) throw notFound("Mot-clé");
    return row;
  }
  await syncKeywordDomain(siteId, domain);
  // Repli sans Site (mot-clé hérité, toujours au lieu du site) : déjà suivi dans un lieu quelconque = déjà suivi.
  const rows = await prisma.seoKeyword.findMany({ where: { siteId, query: q } });
  if (rows.some((r) => r.status === "TRACKED")) throw new HttpError(409, `« ${q} » est déjà suivi.`);
  const existing = rows.find((r) => r.placeKey === SITE_PLACE_KEY) ?? null;
  await assertRoom(siteId, null);
  return existing
    ? prisma.seoKeyword.update({ where: { id: existing.id }, data: { status: "TRACKED" } })
    : prisma.seoKeyword.create({ data: { siteId, siteDomain: domain, query: q, status: "TRACKED", source: "manual" } });
}

/** Suivre, écarter (retrait : l'historique est gardé, Claude ne le repropose plus) ou remettre en proposition. */
export async function setKeywordStatus(siteId: string, id: string, status: KeywordStatus): Promise<SeoKeyword> {
  const site = await siteOfUmami(siteId);
  const kw = await prisma.seoKeyword.findFirst({ where: { AND: [{ id }, keywordWhere(siteId, site)] } });
  if (!kw) throw notFound("Mot-clé");
  if (site && kw.seoSiteId === site.id) {
    await updateSiteKeyword(site.id, id, { status });
    return prisma.seoKeyword.findUniqueOrThrow({ where: { id } });
  }
  // Mot-clé hérité sans rattachement (ou site sans Site) : l'ancien chemin, qui ne change que le statut.
  await assertSiteWritable(siteId);
  if (status === "TRACKED" && kw.status !== "TRACKED") await assertRoom(siteId, site, id);
  return prisma.seoKeyword.update({ where: { id }, data: { status } });
}

// ─────────────────────────────────────────────────────────────
// Dossier d'une analyse SEO
// ─────────────────────────────────────────────────────────────

export const NO_CREDENTIALS_MESSAGE = "Pas d'identifiants DataForSEO (DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD) : aucune 1re page Google relevée, la recherche web les remplace.";
export const NO_RANK_YET_MESSAGE = "Aucun relevé de positions pour l'instant : la collecte est hebdomadaire, le premier relevé arrivera au prochain passage du worker. La recherche web remplace la 1re page Google.";

/** Les mots-clés suivis les plus importants : volume de recherche décroissant (SeoKeywordMetric), puis les plus anciens. */
async function topTracked(site: SiteRef | null, tracked: readonly SeoKeyword[], max: number): Promise<SeoKeyword[]> {
  const volumes = new Map<string, number>();
  if (site && tracked.length) {
    const metrics = await prisma.seoKeywordMetric.findMany({
      where: { query: { in: [...new Set(tracked.map((k) => k.query))] }, volume: { not: null } },
      select: { query: true, locationCode: true, languageCode: true, volume: true },
    });
    const byKey = new Map(metrics.map((m) => [`${m.query}|${m.locationCode}|${m.languageCode}`, m.volume ?? 0]));
    for (const k of tracked) {
      const place = resolveKeywordPlace(k, site);
      const v = place ? byKey.get(`${k.query}|${place.locationCode}|${place.languageCode}`) : undefined;
      if (v !== undefined) volumes.set(k.id, v);
    }
  }
  const volumeOf = (k: SeoKeyword) => volumes.get(k.id) ?? -1;
  return [...tracked]
    .sort((a, b) => volumeOf(b) - volumeOf(a) || a.createdAt.getTime() - b.createdAt.getTime() || a.query.localeCompare(b.query))
    .slice(0, max);
}

/**
 * Pour une analyse SEO : les mots-clés suivis les plus importants (60 au plus, le total est renseigné), leurs dernières
 * positions et 1res pages (SeoRankCheck : ordinateur, à défaut mobile), puis le classement des concurrents. Aucun relevé
 * en direct : la collecte est hebdomadaire et asynchrone. Sans identifiants DataForSEO ou sans relevé, le dossier le dit et
 * Claude se rabat sur sa recherche web.
 */
export async function prepareTargets(siteId: string, domain: string, now = Date.now()): Promise<DossierTargets> {
  await syncKeywordDomain(siteId, domain);
  const site = await siteOfUmami(siteId);
  const rows = await prisma.seoKeyword.findMany({ where: keywordWhere(siteId, site), orderBy: { createdAt: "asc" } });
  const tracked = rows.filter((k) => k.status === "TRACKED");
  const top = await topTracked(site, tracked, AUDIT_TRACKED_DETAIL);
  const ranks = site ? await loadRankChecks(site, top, ["desktop", "mobile"], now) : new Map<string, RankCheck[]>();

  // Par mot-clé : l'historique de l'ordinateur, à défaut celui du mobile.
  const seriesOf = (k: SeoKeyword): RankCheck[] => {
    const all = ranks.get(k.id) ?? [];
    const desktop = all.filter((c) => c.device === "desktop");
    return desktop.length ? desktop : all.filter((c) => c.device === "mobile");
  };

  // Lieu propre d'un mot-clé (une requête peut être suivie dans plusieurs lieux) : dit à côté de la requête.
  const sitePlace = site ? { country: site.country, countryLabel: countryLabelFor(site.country), locationCode: locationCodeForCountry(site.country) ?? null } : null;
  const placeOf = (k: SeoKeyword): string | undefined => (sitePlace && hasOwnPlace(k, sitePlace) ? keywordPlacePhrase(k, sitePlace) : undefined);

  const serp: DossierSerp[] = [];
  const latest: Snapshot[] = [];
  const previous: Snapshot[] = [];
  for (const k of top) {
    const series = seriesOf(k);
    if (!series[0]) continue;
    const place = placeOf(k);
    serp.push({ query: k.query, ...(place ? { place } : {}), tracked: true, checkedAt: series[0].checkedAt.toISOString(), ownPosition: series[0].ownPosition, results: series[0].results });
    latest.push(snapshot(snapshotKey(k), series[0]));
    if (series[1]) previous.push(snapshot(snapshotKey(k), series[1]));
  }

  const serpError = serp.length > 0 ? null : isDataForSeoConfigured() ? NO_RANK_YET_MESSAGE : NO_CREDENTIALS_MESSAGE;

  return {
    country: site?.country?.trim() || SERP_COUNTRY,
    maxTracked: MAX_TRACKED,
    trackedTotal: tracked.length,
    tracked: top.map((k) => {
      const series = seriesOf(k);
      const place = placeOf(k);
      return {
        query: k.query,
        ...(place ? { place } : {}),
        page: k.page,
        reason: k.reason,
        googlePosition: series[0]?.position ?? null,
        history: [...series].reverse().map((c) => ({ date: c.checkedAt.toISOString().slice(0, 10), position: c.position })),
        searchConsole: null,
      };
    }),
    // Une requête par liste, même si elle existe dans plusieurs lieux.
    proposed: [...new Set(rows.filter((k) => k.status === "PROPOSED").map((k) => k.query))],
    rejected: [...new Set(rows.filter((k) => k.status === "REJECTED").map((k) => k.query))],
    competitors: competitorStats(latest, previous, domain),
    serp,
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
 * Les mots-clés que Claude propose deviennent des propositions à valider (source « agent », rattachées au Site quand il existe),
 * AGENT_PROPOSALS_MAX au plus. Celles d'une analyse précédente restées sans réponse sont remplacées ; un mot-clé déjà suivi ou
 * écarté n'est jamais touché. `run.siteId` est l'identifiant Umami du site.
 */
export async function saveProposals(tx: Prisma.TransactionClient, run: { id: string; siteId: string; siteDomain: string }, targets: ProposedTarget[]): Promise<number> {
  const wanted = new Map<string, ProposedTarget>();
  for (const t of targets) {
    const q = normalizeQuery(t.query);
    if (q.length >= 2 && !wanted.has(q) && wanted.size < AGENT_PROPOSALS_MAX) wanted.set(q, t);
  }
  const site = await tx.site.findUnique({ where: { umamiWebsiteId: run.siteId }, select: { id: true } });
  const existing = await tx.seoKeyword.findMany({
    where: site ? { OR: [{ seoSiteId: site.id }, { siteId: run.siteId }] } : { siteId: run.siteId },
    select: { id: true, query: true, status: true, seoSiteId: true },
    orderBy: [{ createdAt: "asc" }, { placeKey: "asc" }, { id: "asc" }],
  });
  const stale = existing.filter((k) => k.status === "PROPOSED" && !wanted.has(k.query)).map((k) => k.id);
  if (stale.length) await tx.seoKeyword.deleteMany({ where: { id: { in: stale } } });
  // Une ligne par requête : une requête suivie ou écartée dans N'IMPORTE QUEL lieu n'est jamais reproposée (elle l'emporte sur
  // une proposition) ; à égalité, la ligne du site plutôt qu'un orphelin, puis la plus ancienne (ordre de lecture fixé ci-dessus).
  const rank = (k: (typeof existing)[number]) => (k.status === "PROPOSED" ? 2 : 0) + (k.seoSiteId === site?.id ? 0 : 1);
  const byQuery = new Map<string, (typeof existing)[number]>();
  for (const k of existing) {
    const cur = byQuery.get(k.query);
    if (!cur || rank(k) < rank(cur)) byQuery.set(k.query, k);
  }
  let saved = 0;
  for (const [query, t] of wanted) {
    const cur = byQuery.get(query);
    const data = { reason: t.reason || null, page: t.page || null, auditId: run.id, siteDomain: run.siteDomain };
    if (!cur) await tx.seoKeyword.create({ data: { siteId: run.siteId, seoSiteId: site?.id ?? null, query, status: "PROPOSED", source: "agent", ...data } });
    else if (cur.status === "PROPOSED") await tx.seoKeyword.update({ where: { id: cur.id }, data: { ...data, ...(site && !cur.seoSiteId ? { seoSiteId: site.id } : {}) } });
    else continue;
    saved++;
  }
  return saved;
}
