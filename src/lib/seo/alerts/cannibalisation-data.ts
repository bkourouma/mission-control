/**
 * Lecture des données de l'alerte « Cannibalisation possible » (règle pure : cannibalisation-rules.ts). Lecture seule, appelée
 * seulement quand l'interrupteur est actif.
 *
 * - mots-clés TRACKED du site (`seoSiteId`) dont la page cible (`SeoKeyword.page`) n'est pas vide ;
 * - changements de page enregistrés (`RankedPageChange`) de ces mots-clés, lus par lots : pas de changement = pas de série ;
 * - lieu d'une série = celui que lit `loadRankData` : celui du mot-clé, sinon le pays du site ; si le mot-clé n'a aucun relevé
 *   à ce lieu, repli sur le lieu de son changement le plus récent ;
 * - relevés `SeoRankCheck` de la série depuis le plus ancien changement : weekStart, position, url seulement (jamais `results`) ;
 *   un relevé sans position dont la page de résultats n'a pas été lue est écarté, comme dans `loadRankData`.
 */
import { prisma } from "@/lib/db";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { UNKNOWN_LOCATION_CODE } from "@/lib/seo/rank-types";
import { unreadCheckIds } from "./rank-data";
import type { ChangementCannibalisation, ReleveCannibalisation, SerieCannibalisation } from "./cannibalisation-rules";
import type { AlertRuleDevice } from "./types";

const DEVICES: readonly AlertRuleDevice[] = ["desktop", "mobile"];
const CHUNK = 500;

const isDevice = (d: string): d is AlertRuleDevice => d === "desktop" || d === "mobile";

export async function loadCannibalisationSeries(siteId: string): Promise<SerieCannibalisation[]> {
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

  // Changements de page : ce sont les faits datés qui ouvrent une série.
  const changes: Array<{ motCleId: string; appareil: string; codeLieu: number; date: string; pageAvant: string; pageApres: string; positionAvant: number | null; positionApres: number | null }> = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    changes.push(
      ...(await prisma.rankedPageChange.findMany({
        where: { siteId, motCleId: { in: ids.slice(i, i + CHUNK) }, appareil: { in: [...DEVICES] } },
        select: { motCleId: true, appareil: true, codeLieu: true, date: true, pageAvant: true, pageApres: true, positionAvant: true, positionApres: true },
      })),
    );
  }
  if (changes.length === 0) return [];

  // Mots-clés qui ont des relevés à leur lieu attendu (sinon repli sur le lieu des changements).
  const withChanges = [...new Set(changes.map((c) => c.motCleId))];
  const placesWithChecks = new Set<string>();
  for (let i = 0; i < withChanges.length; i += CHUNK) {
    const groups = await prisma.seoRankCheck.groupBy({
      by: ["keywordId", "device", "locationCode"],
      where: { siteId, keywordId: { in: withChanges.slice(i, i + CHUNK) }, device: { in: [...DEVICES] } },
    });
    for (const g of groups) placesWithChecks.add(`${g.keywordId}\u0000${g.device}\u0000${g.locationCode}`);
  }

  // Lieu retenu par couple (mot-clé, appareil).
  const chosen = new Map<string, number>();
  const sortedChanges = [...changes].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const id of withChanges) {
    const keyword = keywords.get(id)!;
    const expected = keyword.locationCode ?? siteLocation;
    for (const device of DEVICES) {
      const key = `${id}\u0000${device}`;
      if (placesWithChecks.has(`${key}\u0000${expected}`)) chosen.set(key, expected);
      else {
        const latest = sortedChanges.find((c) => c.motCleId === id && c.appareil === device);
        if (latest) chosen.set(key, latest.codeLieu);
      }
    }
  }

  const oldest = changes.reduce((min, c) => (c.date < min ? c.date : min), changes[0]!.date);
  const rows: Array<{ id: number; keywordId: string; device: string; locationCode: number; weekStart: string; position: number | null; url: string | null; status: string; confirmStatus: string }> = [];
  for (let i = 0; i < withChanges.length; i += CHUNK) {
    rows.push(
      ...(await prisma.seoRankCheck.findMany({
        where: { siteId, keywordId: { in: withChanges.slice(i, i + CHUNK) }, device: { in: [...DEVICES] }, weekStart: { gte: oldest } },
        select: { id: true, keywordId: true, device: true, locationCode: true, weekStart: true, position: true, url: true, status: true, confirmStatus: true },
      })),
    );
  }
  const unread = await unreadCheckIds(rows);

  const series: SerieCannibalisation[] = [];
  for (const [key, locationCode] of chosen) {
    const [keywordId, device] = key.split("\u0000") as [string, string];
    if (!isDevice(device)) continue;
    const keyword = keywords.get(keywordId)!;
    const changements: ChangementCannibalisation[] = changes
      .filter((c) => c.motCleId === keywordId && c.appareil === device && c.codeLieu === locationCode)
      .map((c) => ({ date: c.date, pageAvant: c.pageAvant, pageApres: c.pageApres, positionAvant: c.positionAvant, positionApres: c.positionApres }));
    if (changements.length === 0) continue;
    const releves: ReleveCannibalisation[] = rows
      .filter(
        (r) =>
          r.keywordId === keywordId &&
          r.device === device &&
          r.locationCode === locationCode &&
          r.status !== "ERREUR" &&
          !(r.status === "SUSPECT" && r.confirmStatus === "PENDING") &&
          !unread.has(r.id),
      )
      .map((r) => ({ weekStart: r.weekStart, position: r.position, url: r.url }));
    series.push({ keywordId, query: keyword.query, device, targetPage: keyword.page!.trim(), releves, changements });
  }
  return series;
}
