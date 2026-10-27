import { prisma } from "@/lib/db";
import { keyOf } from "../empreinte";
import { TITLE_MAX_CHARS, type RecommendationCandidate, type RecommendationPriority } from "../types";
import { changedSince, contentKind, unchangedResult, type CollectResult, type Collector } from "./types";

/**
 * Collecteur « Positions » : mots-clés suivis dont la position Google recule entre les deux derniers relevés hebdomadaires.
 * Lecture seule dans la base (aucun appel DataForSEO).
 */

/** Recul minimal (en places) pour signaler une chute, et recul à partir duquel la priorité est haute. */
export const DROP_MIN_PLACES = 3;
export const DROP_HIGH_PLACES = 6;
/** Dernière place du top 10. */
export const TOP_TEN = 10;
/** Relevé considéré comme ancien au-delà de ce délai (millisecondes). */
export const STALE_CHECK_MS = 21 * 24 * 3_600_000;

const PRIORITY_RANK: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
const clip = (s: string) => (s.length > TITLE_MAX_CHARS ? `${s.slice(0, TITLE_MAX_CHARS - 1)}…` : s);
const place = (p: number | null) => (p === null ? "hors des 100 premiers" : `${p}`);

interface Check {
  device: string;
  locationCode: number;
  weekStart: string;
  checkedAt: Date;
  position: number | null;
  url: string | null;
}

/** Série retenue d'un mot-clé : celle du relevé le plus récent (égalité : mobile, puis lieu le plus petit), semaines décroissantes. */
function pickSeries(checks: Check[]): Check[] {
  const series = new Map<string, Check[]>();
  for (const c of checks) {
    const k = `${c.device}|${c.locationCode}`;
    const list = series.get(k);
    if (list) list.push(c);
    else series.set(k, [c]);
  }
  const latestOf = (list: Check[]) => Math.max(...list.map((c) => c.checkedAt.getTime()));
  const best = [...series.values()].sort((a, b) => {
    const diff = latestOf(b) - latestOf(a);
    if (diff !== 0) return diff;
    const mobile = Number(b[0].device === "mobile") - Number(a[0].device === "mobile");
    return mobile !== 0 ? mobile : a[0].locationCode - b[0].locationCode;
  })[0];
  return best ? [...best].sort((a, b) => b.weekStart.localeCompare(a.weekStart)) : [];
}

export const collectePositions: Collector = async (ctx): Promise<CollectResult> => {
  const siteId = ctx.site.id;
  const keywords = await prisma.seoKeyword.findMany({
    where: { seoSiteId: siteId, status: "TRACKED" },
    select: { id: true, query: true, page: true },
    orderBy: { query: "asc" },
  });
  if (keywords.length === 0) return { source: "POSITIONS", unchanged: false, candidates: [] };

  const ids = keywords.map((k) => k.id);
  const latest = await prisma.seoRankCheck.aggregate({ where: { keywordId: { in: ids } }, _max: { checkedAt: true } });
  const lastCheckedAt = latest._max.checkedAt ?? null;
  const stale = lastCheckedAt === null || ctx.now.getTime() - lastCheckedAt.getTime() > STALE_CHECK_MS;
  // La règle « relevé ancien » dépend de l'heure : tant qu'elle s'applique, on relit même sans nouveau relevé.
  if (!stale && !changedSince(lastCheckedAt, ctx.since)) return unchangedResult("POSITIONS");

  const checks = await prisma.seoRankCheck.findMany({
    where: { keywordId: { in: ids } },
    select: { keywordId: true, device: true, locationCode: true, weekStart: true, checkedAt: true, position: true, url: true },
  });
  const byKeyword = new Map<string, Check[]>();
  for (const c of checks) {
    const list = byKeyword.get(c.keywordId);
    if (list) list.push(c);
    else byKeyword.set(c.keywordId, [c]);
  }

  const content = contentKind(ctx.site);
  const ranked: Array<{ candidate: RecommendationCandidate; severity: number }> = [];
  for (const kw of keywords) {
    const series = pickSeries(byKeyword.get(kw.id) ?? []);
    if (series.length < 2) continue;
    const [now, before] = series;
    const p1 = before.position;
    const p2 = now.position;
    const pageUrl = kw.page?.trim() || now.url || before.url || null;
    const exitsTopTen = p1 !== null && p1 <= TOP_TEN && (p2 === null || p2 > TOP_TEN);
    const drop = p1 !== null && p2 !== null ? p2 - p1 : 0;
    const base = { siteId, source: "POSITIONS" as const, pageUrl, effort: "MEDIUM" as const, kind: content };
    const weeks = `entre les semaines du ${before.weekStart} et du ${now.weekStart}`;

    if (exitsTopTen) {
      ranked.push({
        severity: p2 === null ? 101 - (p1 as number) : p2 - (p1 as number),
        candidate: {
          ...base,
          key: keyOf("sortie-top10", kw.query),
          title: clip(`Sortie du top 10 : « ${kw.query} »`),
          detail:
            "Ce mot-clé suivi n'apparaît plus parmi les dix premiers résultats de Google. Vérifiez la page qui le porte et renforcez-la (contenu, titres, liens internes) avant de perdre davantage de visibilité.",
          rationale: `Position passée de ${place(p1)} à ${place(p2)} ${weeks}.`,
          priority: "HIGH",
        },
      });
    } else if (drop >= DROP_MIN_PLACES) {
      ranked.push({
        severity: drop,
        candidate: {
          ...base,
          key: keyOf("chute", kw.query),
          title: clip(`Position en baisse : « ${kw.query} »`),
          detail:
            "La position de ce mot-clé suivi recule d'une semaine à l'autre. Comparez votre page avec les résultats qui vous dépassent et mettez-la à jour.",
          rationale: `Position passée de ${place(p1)} à ${place(p2)} (${drop} places perdues) ${weeks}.`,
          priority: drop >= DROP_HIGH_PLACES ? "HIGH" : "MEDIUM",
        },
      });
    }
  }

  if (stale) {
    const days = lastCheckedAt ? Math.floor((ctx.now.getTime() - lastCheckedAt.getTime()) / 86_400_000) : null;
    ranked.push({
      severity: 0,
      candidate: {
        siteId,
        source: "POSITIONS",
        key: "releve-ancien",
        title: "Le relevé des positions est ancien",
        detail: "Les positions de vos mots-clés suivis ne sont plus relevées régulièrement. Relancez un relevé depuis l'écran Positions pour retrouver un suivi à jour.",
        rationale: days === null ? "Aucun relevé de position n'existe encore pour les mots-clés suivis." : `Dernier relevé il y a ${days} jours.`,
        pageUrl: null,
        priority: "LOW",
        effort: "SMALL",
        kind: "EXTERNAL_AUTO",
      },
    });
  }

  ranked.sort(
    (a, b) =>
      PRIORITY_RANK[a.candidate.priority ?? "MEDIUM"] - PRIORITY_RANK[b.candidate.priority ?? "MEDIUM"] ||
      b.severity - a.severity ||
      a.candidate.key.localeCompare(b.candidate.key),
  );
  return { source: "POSITIONS", unchanged: false, candidates: ranked.map((r) => r.candidate) };
};
