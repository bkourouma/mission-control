/**
 * Lecture des données de l'alerte « Cannibalisation possible » (règle pure : cannibalisation-rules.ts). Lecture seule, appelée
 * seulement quand l'interrupteur est actif.
 *
 * - mots-clés TRACKED du site (`seoSiteId`) dont la page cible (`SeoKeyword.page`) n'est pas vide ;
 * - charge TOUTES les séries avec relevés exploitables au lieu attendu du mot-clé (même sans `RankedPageChange`), afin de
 *   détecter aussi la mauvaise page cible persistante et le co-classement intra-SERP via `ownUrls` ;
 * - lieu d'une série = strictement celui du mot-clé, sinon celui du pays du site (aucun fallback silencieux multi-lieux) ;
 * - relevés `SeoRankCheck` : weekStart, position, url, ownUrls, status, confirmStatus (jamais `results`) ;
 *   les relevés en erreur, dont la confirmation est attendue, sans page de résultats lue, ou non mesurés (site absent d'une page lue
 *   en partie) sont écartés : aucun n'est une perte après un changement de page.
 */
import { prisma } from "@/lib/db";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { shiftDays } from "@/lib/seo/period";
import { isRankCheckStatus, parseOwnUrls, UNKNOWN_LOCATION_CODE } from "@/lib/seo/rank-types";
import { isFullDepth } from "@/lib/seo/rank-measure";
import { HISTORY_WEEKS, isSetAside, MEASURE_SELECT, unreadCheckIds } from "./rank-data";
import type { ChangementCannibalisation, ReleveCannibalisation, SerieCannibalisation } from "./cannibalisation-rules";
import type { AlertRuleDevice } from "./types";

const DEVICES: readonly AlertRuleDevice[] = ["desktop", "mobile"];
const CHUNK = 500;

const isDevice = (d: string): d is AlertRuleDevice => d === "desktop" || d === "mobile";

export async function loadCannibalisationSeries(siteId: string, now: Date = new Date()): Promise<SerieCannibalisation[]> {
  const [site, keywordRows] = await Promise.all([
    prisma.site.findUnique({ where: { id: siteId }, select: { country: true } }),
    prisma.seoKeyword.findMany({
      where: { seoSiteId: siteId, status: "TRACKED", page: { not: null } },
      select: { id: true, query: true, page: true, locationCode: true },
    }),
  ]);
  const keywords = new Map(keywordRows.filter((k) => k.page && k.page.trim()).map((k) => [k.id, k]));
  if (!site || keywords.size === 0) return [];
  const siteLocation = locationCodeForCountry(site.country) ?? UNKNOWN_LOCATION_CODE;
  const ids = [...keywords.keys()];
  const expectedLocationOf = (keywordId: string): number => keywords.get(keywordId)?.locationCode ?? siteLocation;

  // Changements de page enregistrés (facultatifs : une mauvaise page cible persistante ou un co-classement intra-SERP
  // peuvent exister sans aucun RankedPageChange).
  const rawChanges: Array<{ motCleId: string; appareil: string; codeLieu: number; date: string; pageAvant: string; pageApres: string; positionAvant: number | null; positionApres: number | null }> = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    rawChanges.push(
      ...(await prisma.rankedPageChange.findMany({
        where: { siteId, motCleId: { in: ids.slice(i, i + CHUNK) }, appareil: { in: [...DEVICES] } },
        select: { motCleId: true, appareil: true, codeLieu: true, date: true, pageAvant: true, pageApres: true, positionAvant: true, positionApres: true },
      })),
    );
  }
  const changes = rawChanges.filter((c) => c.codeLieu === expectedLocationOf(c.motCleId));

  // Fenêtre de lecture des relevés : au moins HISTORY_WEEKS depuis la dernière semaine connue, étendue au plus ancien changement.
  const latest = await prisma.seoRankCheck.aggregate({
    where: { siteId, keywordId: { in: ids }, device: { in: [...DEVICES] } },
    _max: { weekStart: true },
  });
  const lastWeek = latest._max.weekStart;
  const historySince = lastWeek ? shiftDays(lastWeek, -7 * HISTORY_WEEKS) : null;
  const oldestChange = changes.length > 0 ? changes.reduce((min, c) => (c.date < min ? c.date : min), changes[0]!.date) : null;
  const since =
    historySince && oldestChange
      ? oldestChange < historySince
        ? oldestChange
        : historySince
      : (historySince ?? oldestChange);
  if (!since) return [];

  const rawRows: Array<{
    id: number;
    keywordId: string;
    device: string;
    locationCode: number;
    weekStart: string;
    position: number | null;
    url: string | null;
    ownUrls: string;
    status: string;
    confirmStatus: string;
    checkedAt: Date;
    depthRead: number | null;
  }> = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    rawRows.push(
      ...(await prisma.seoRankCheck.findMany({
        where: { siteId, keywordId: { in: ids.slice(i, i + CHUNK) }, device: { in: [...DEVICES] }, weekStart: { gte: since } },
        select: { id: true, keywordId: true, device: true, locationCode: true, weekStart: true, url: true, ownUrls: true, ...MEASURE_SELECT },
      })),
    );
  }
  const rows = rawRows.filter((r) => r.locationCode === expectedLocationOf(r.keywordId));
  const unread = await unreadCheckIds(rows);

  // Regroupement par couple (mot-clé, appareil) présent dans les relevés ou dans les changements.
  const changesByKey = new Map<string, ChangementCannibalisation[]>();
  for (const c of changes) {
    if (!isDevice(c.appareil)) continue;
    const key = `${c.motCleId}\u0000${c.appareil}`;
    const list = changesByKey.get(key) ?? [];
    list.push({ date: c.date, pageAvant: c.pageAvant, pageApres: c.pageApres, positionAvant: c.positionAvant, positionApres: c.positionApres });
    changesByKey.set(key, list);
  }

  const relevesByKey = new Map<string, ReleveCannibalisation[]>();
  for (const r of rows) {
    if (!isDevice(r.device)) continue;
    if (isSetAside(r, now) || unread.has(r.id) || (r.position === null && !isFullDepth(r.depthRead))) continue;
    const key = `${r.keywordId}\u0000${r.device}`;
    const list = relevesByKey.get(key) ?? [];
    list.push({
      weekStart: r.weekStart,
      position: r.position,
      url: r.url,
      ownUrls: r.ownUrls && r.ownUrls !== "[]" ? parseOwnUrls(r.ownUrls) : [],
      status: isRankCheckStatus(r.status) ? r.status : "OK",
    });
    relevesByKey.set(key, list);
  }

  const allKeys = new Set<string>([...relevesByKey.keys(), ...changesByKey.keys()]);
  const series: SerieCannibalisation[] = [];
  for (const key of allKeys) {
    const [keywordId, device] = key.split("\u0000") as [string, AlertRuleDevice];
    const keyword = keywords.get(keywordId);
    if (!keyword || !isDevice(device)) continue;
    const releves = relevesByKey.get(key) ?? [];
    const changements = changesByKey.get(key) ?? [];
    if (releves.length === 0 && changements.length === 0) continue;
    series.push({ keywordId, query: keyword.query, device, targetPage: keyword.page!.trim(), releves, changements });
  }
  return series;
}
