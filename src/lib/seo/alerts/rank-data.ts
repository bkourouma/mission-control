/**
 * Lecture des relevés de positions pour les alertes : convertit les `SeoRankCheck` d'un site en `RankPair` (semaine courante
 * contre semaine précédente, par mot-clé suivi et par appareil). Lecture seule.
 *
 * Choix de lecture :
 * - seuls les mots-clés TRACKED rattachés au site (`seoSiteId`) comptent ;
 * - semaine courante d'un appareil = le dernier relevé du site pour cet appareil ; un mot-clé sans relevé cette semaine-là
 *   (retiré, collecte partielle) n'est pas évalué ;
 * - semaine précédente = le dernier relevé MESURÉ d'avant (`measureCheck`) du même mot-clé, même appareil et MÊME lieu
 *   (`locationCode`), dans la limite de `MAX_WEEK_GAP_DAYS` (14 jours max : un relevé trop ancien ne sert jamais à calculer une
 *   variation trompeuse) ;
 * - lieu : strictement celui du mot-clé, sinon celui du pays du site (aucun fallback silencieux multi-lieux — ne jamais
 *   mélanger ex. `locationCode = 0` Serper avec un lieu DataForSEO) ;
 * - la colonne `results` (gros JSON) n'est lue que pour les mots-clés prioritaires, et seulement si le site a des concurrents ;
 * - un relevé sans position dont la page de résultats n'a pas été lue (`results` vide) est inexploitable : il est écarté comme
 *   s'il n'existait pas, jamais compté comme une sortie du top 100 (même garde-fou que le collecteur « Positions ») ;
 * - une chute dont la confirmation peut encore arriver (`SUSPECT` en attente depuis moins de 24 h) n'est pas lue : le mot-clé attend ;
 *   passé ce délai, ou si la confirmation n'est jamais venue, le relevé compte comme relevé faible (`weak`) ;
 * - chaque paire porte tous les relevés lus (`history`, `otherDevice`), profondeur comprise : voir `assessDecline`.
 */
import { prisma } from "@/lib/db";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { shiftDays } from "@/lib/seo/period";
import { isAwaitingConfirmation, isWeakCheck, measureCheck } from "@/lib/seo/rank-measure";
import { isRankCheckStatus, isRankConfirmStatus, parseRankResults, parseTags, UNKNOWN_LOCATION_CODE } from "@/lib/seo/rank-types";
import { MAX_WEEK_GAP_DAYS, weekGapDays, type RankReading } from "./decline-runs";
import { normalizeDomain, pendingKey, priorityPairs, type CompetitorRanks, type RankPair } from "./rank-rules";
import type { AlertRuleDevice } from "./types";

/** Au-delà, un relevé n'est plus lu dans l'historique récent. */
export const HISTORY_WEEKS = 12;
export { MAX_WEEK_GAP_DAYS };
const DEVICES: readonly AlertRuleDevice[] = ["desktop", "mobile"];
const CHUNK = 500;
const otherOf = (device: AlertRuleDevice): AlertRuleDevice => (device === "mobile" ? "desktop" : "mobile");
const newestFirst = (a: { weekStart: string }, b: { weekStart: string }): number => (a.weekStart < b.weekStart ? 1 : a.weekStart > b.weekStart ? -1 : 0);

export interface RankData {
  pairs: RankPair[];
  /** Vrai si au moins un mot-clé suivi du site porte l'étiquette prioritaire (avec ou sans relevé). */
  hasTaggedKeywords: boolean;
  /** Domaines des concurrents suivis, normalisés. */
  competitorDomains: string[];
  /**
   * Couples (mot-clé suivi, appareil) qui ont un historique mais pas encore de relevé pour la semaine courante de l'appareil
   * (collecte de la semaine en cours). Clés : `pendingKey` de rank-rules.ts.
   */
  pending: Set<string>;
}

export interface LoadRankOptions {
  /** Étiquette des mots-clés prioritaires (minuscules). */
  priorityTag: string;
  /** Lire `results` pour les concurrents (inutile si l'alerte est éteinte). */
  withCompetitors: boolean;
  /** Instant de l'évaluation (délai d'attente des confirmations). Défaut : maintenant. */
  now?: Date;
}

interface CheckRow {
  id: number;
  keywordId: string;
  device: string;
  locationCode: number;
  weekStart: string;
  position: number | null;
  url: string | null;
  status: string;
  confirmStatus: string;
  checkedAt: Date;
  depthRead: number | null;
}

/** Colonnes lues pour juger un relevé (partagées avec cannibalisation-data.ts). */
export const MEASURE_SELECT = { position: true, status: true, confirmStatus: true, checkedAt: true, depthRead: true } as const;

/** Relevé à ne pas lire du tout : erreur de collecte, ou confirmation encore attendue. */
export const isSetAside = (r: Pick<CheckRow, "status" | "confirmStatus" | "checkedAt">, now: Date): boolean => r.status === "ERREUR" || isAwaitingConfirmation(r, now);

/** Rangs des concurrents dans un `results` décodé ; null si le relevé n'a aucun résultat enregistré. */
export function competitorRanksOf(resultsText: string | null | undefined, domains: readonly string[]): CompetitorRanks | null {
  const results = parseRankResults(resultsText);
  if (results.length === 0) return null;
  const out: CompetitorRanks = {};
  for (const d of domains) out[d] = null;
  for (const [rank, domain] of results) {
    const d = normalizeDomain(domain);
    if (!(d in out)) continue;
    const current = out[d];
    if (current === null || rank < current) out[d] = rank;
  }
  return out;
}

/** Un relevé par semaine (le premier rencontré), du plus récent au plus ancien, jusqu'à `maxWeek` comprise. */
function readingsUpTo(list: readonly CheckRow[], maxWeek: string, now: Date): RankReading[] {
  const out: RankReading[] = [];
  const seen = new Set<string>();
  for (const r of [...list].sort(newestFirst)) {
    if (r.weekStart > maxWeek || seen.has(r.weekStart)) continue;
    seen.add(r.weekStart);
    out.push({ weekStart: r.weekStart, position: r.position, status: isRankCheckStatus(r.status) ? r.status : "OK", weak: isWeakCheck(r, now), depthRead: r.depthRead });
  }
  return out;
}

/** Relevés sans position dont la page de résultats n'a pas été lue (`results` vide) : inexploitables. */
export async function unreadCheckIds(rows: readonly Pick<CheckRow, "id" | "position">[]): Promise<Set<number>> {
  const ids = rows.filter((r) => r.position === null).map((r) => r.id);
  const out = new Set<number>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const found = await prisma.seoRankCheck.findMany({ where: { id: { in: ids.slice(i, i + CHUNK) }, results: { in: ["", "[]"] } }, select: { id: true } });
    for (const f of found) out.add(f.id);
  }
  return out;
}

export async function loadRankData(siteId: string, options: LoadRankOptions): Promise<RankData> {
  const empty: RankData = { pairs: [], hasTaggedKeywords: false, competitorDomains: [], pending: new Set() };
  const [site, keywordRows, competitorRows] = await Promise.all([
    prisma.site.findUnique({ where: { id: siteId }, select: { country: true } }),
    prisma.seoKeyword.findMany({
      where: { seoSiteId: siteId, status: "TRACKED" },
      select: { id: true, query: true, tags: true, page: true, locationCode: true },
    }),
    options.withCompetitors ? prisma.siteCompetitor.findMany({ where: { siteId }, select: { domain: true } }) : Promise.resolve([]),
  ]);
  if (!site || keywordRows.length === 0) return empty;
  const now = options.now ?? new Date();

  const tag = options.priorityTag.trim().toLowerCase();
  const siteLocation = locationCodeForCountry(site.country) ?? UNKNOWN_LOCATION_CODE;
  const keywords = new Map(keywordRows.map((k) => [k.id, { ...k, tags: parseTags(k.tags) }]));
  const hasTaggedKeywords = [...keywords.values()].some((k) => k.tags.includes(tag));
  const competitorDomains = [...new Set(competitorRows.map((c) => normalizeDomain(c.domain)).filter(Boolean))].sort();

  const latest = await prisma.seoRankCheck.aggregate({ where: { siteId, keywordId: { in: [...keywords.keys()] } }, _max: { weekStart: true } });
  const lastWeek = latest._max.weekStart;
  if (!lastWeek) {
    // Aucun relevé du tout : la donnée manque pour tous les mots-clés suivis, leurs alertes ouvertes sont gardées.
    const pendingAll = new Set<string>();
    for (const id of keywords.keys()) for (const device of DEVICES) pendingAll.add(pendingKey(id, device));
    return { ...empty, hasTaggedKeywords, competitorDomains, pending: pendingAll };
  }
  const since = shiftDays(lastWeek, -7 * HISTORY_WEEKS);

  const rows: CheckRow[] = [];
  const ids = [...keywords.keys()];
  for (let i = 0; i < ids.length; i += CHUNK) {
    rows.push(
      ...(await prisma.seoRankCheck.findMany({
        where: { siteId, keywordId: { in: ids.slice(i, i + CHUNK) }, device: { in: [...DEVICES] }, weekStart: { gte: since } },
        select: { id: true, keywordId: true, device: true, locationCode: true, weekStart: true, url: true, ...MEASURE_SELECT },
      })),
    );
  }

  // Filtrage strict sur le lieu attendu de chaque mot-clé (aucun fallback silencieux multi-lieux).
  const expectedLocationOf = (keywordId: string): number => keywords.get(keywordId)?.locationCode ?? siteLocation;
  const matchingRows = rows.filter((r) => r.locationCode === expectedLocationOf(r.keywordId));
  if (matchingRows.length === 0) {
    const pendingAll = new Set<string>();
    for (const id of keywords.keys()) for (const device of DEVICES) pendingAll.add(pendingKey(id, device));
    return { ...empty, hasTaggedKeywords, competitorDomains, pending: pendingAll };
  }

  // Semaine courante de chaque appareil = dernier relevé du site pour cet appareil au lieu attendu (exploitable ou non).
  const currentWeek = new Map<string, string>();
  for (const r of matchingRows) if (r.weekStart > (currentWeek.get(r.device) ?? "")) currentWeek.set(r.device, r.weekStart);

  // Les relevés inexploitables (`ERREUR`, `SUSPECT` en attente de confirmation `:cf`, ou sans résultats lus) sont retirés des
  // listes, mais le couple (mot-clé, appareil) reste connu : il passe en `pending` en attendant un relevé exploitable.
  const unread = await unreadCheckIds(matchingRows);
  const isUnusable = (r: CheckRow): boolean => isSetAside(r, now) || unread.has(r.id);
  const byKeywordDevice = new Map<string, CheckRow[]>();
  for (const r of matchingRows) {
    const key = `${r.keywordId}\u0000${r.device}`;
    const list = byKeywordDevice.get(key) ?? [];
    if (!isUnusable(r)) list.push(r);
    byKeywordDevice.set(key, list);
  }

  const pairs: RankPair[] = [];
  const pending = new Set<string>();
  const rowIds = new Map<RankPair, { current: number; previous: number | null }>();
  for (const [key, list] of byKeywordDevice) {
    const [keywordId, device] = key.split("\u0000") as [string, AlertRuleDevice];
    const keyword = keywords.get(keywordId);
    const week = currentWeek.get(device);
    if (!keyword || !week) continue;
    const usable = [...list].sort(newestFirst);
    const current = usable.find((r) => r.weekStart === week);
    if (!current) {
      pending.add(pendingKey(keywordId, device));
      continue;
    }
    const prior = usable.find((r) => r.weekStart < week && measureCheck(r) !== "unknown") ?? null;
    // Borne de fraîcheur : si le relevé antérieur date de plus de MAX_WEEK_GAP_DAYS (14 j), aucune comparaison trompeuse.
    const previous = prior && weekGapDays(week, prior.weekStart) <= MAX_WEEK_GAP_DAYS ? prior : null;
    const pair: RankPair = {
      keywordId,
      query: keyword.query,
      device,
      tags: keyword.tags,
      page: keyword.page && keyword.page.trim() ? keyword.page.trim() : null,
      weekStart: week,
      previousWeek: previous?.weekStart ?? null,
      hasPrevious: previous !== null,
      position: current.position,
      previousPosition: previous?.position ?? null,
      url: current.url,
      status: isRankCheckStatus(current.status) ? current.status : "OK",
      confirmStatus: isRankConfirmStatus(current.confirmStatus) ? current.confirmStatus : "NONE",
      weak: isWeakCheck(current, now),
      depthRead: current.depthRead,
      history: readingsUpTo(usable, week, now),
      // Autre appareil : même mot-clé, même lieu que le relevé courant, jusqu'à la semaine courante de CET appareil.
      otherDevice: readingsUpTo(
        (byKeywordDevice.get(`${keywordId}\u0000${otherOf(device)}`) ?? []).filter((r) => r.locationCode === current.locationCode),
        week,
        now,
      ),
    };
    pairs.push(pair);
    rowIds.set(pair, { current: current.id, previous: previous?.id ?? null });
  }
  pairs.sort((a, b) => (a.query < b.query ? -1 : a.query > b.query ? 1 : a.device < b.device ? -1 : 1));

  if (options.withCompetitors && competitorDomains.length > 0) {
    await attachCompetitors(pairs, rowIds, competitorDomains, { priorityTag: tag, hasTaggedKeywords });
  }
  return { pairs, hasTaggedKeywords, competitorDomains, pending };
}

/** Lit `results` des relevés courant et précédent des mots-clés prioritaires seulement. */
async function attachCompetitors(
  pairs: RankPair[],
  rowIds: ReadonlyMap<RankPair, { current: number; previous: number | null }>,
  domains: readonly string[],
  ctx: { priorityTag: string; hasTaggedKeywords: boolean },
): Promise<void> {
  const wanted = priorityPairs(pairs, ctx);
  const needed = new Set<number>();
  for (const p of wanted) {
    const ids = rowIds.get(p);
    if (!ids) continue;
    needed.add(ids.current);
    if (ids.previous !== null) needed.add(ids.previous);
  }
  const resultsById = new Map<number, string>();
  const list = [...needed];
  for (let i = 0; i < list.length; i += CHUNK) {
    const found = await prisma.seoRankCheck.findMany({ where: { id: { in: list.slice(i, i + CHUNK) } }, select: { id: true, results: true } });
    for (const f of found) resultsById.set(f.id, f.results);
  }
  for (const p of wanted) {
    const ids = rowIds.get(p);
    if (!ids) continue;
    const current = competitorRanksOf(resultsById.get(ids.current), domains);
    if (!current) continue;
    const previous = ids.previous !== null ? competitorRanksOf(resultsById.get(ids.previous), domains) : null;
    p.competitors = { current, previous };
  }
}
