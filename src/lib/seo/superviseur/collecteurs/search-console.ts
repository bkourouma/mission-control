import { prisma } from "@/lib/db";
import { getGscBounds, getGscDimension, getGscMovers, getGscSyncState } from "@/lib/seo/gsc-queries";
import { GSC_LAG_DAYS, resolvePeriod, todayIso } from "@/lib/seo/period";
import { keyOf } from "../empreinte";
import { TITLE_MAX_CHARS, type RecommendationCandidate, type RecommendationPriority } from "../types";
import { changedSince, contentKind, unchangedResult, type CollectResult, type Collector } from "./types";

/**
 * Collecteur « Search Console » : règles calculées localement sur les données déjà importées (28 derniers jours, comparés aux
 * 28 précédents). Aucun appel à Google. Au plus MAX_PER_RULE candidates par règle, les plus affichées d'abord.
 */

export const MAX_PER_RULE = 10;
/** Règle « page très affichée mais peu cliquée ». */
export const LOW_CTR_MIN_IMPRESSIONS = 200;
export const LOW_CTR_HIGH_IMPRESSIONS = 1000;
export const LOW_CTR_MAX_CTR = 0.02;
export const LOW_CTR_MAX_POSITION = 10;
/** Règle « requête proche de la page 1 ». */
export const NEAR_PAGE_ONE_MIN_IMPRESSIONS = 50;
export const NEAR_PAGE_ONE_MIN_POSITION = 8;
export const NEAR_PAGE_ONE_MAX_POSITION = 20;
/** Règle « chute de clics » : perte d'au moins 20 clics et de 30 % (50 % : priorité haute). */
export const DROP_MIN_CLICKS = 20;
export const DROP_MIN_CHANGE = -0.3;
export const DROP_HIGH_CHANGE = -0.5;
/** Règle « import ancien » : dernière collecte réussie plus vieille que ce délai (millisecondes). */
export const STALE_IMPORT_MS = 3 * 24 * 3_600_000;

/** Lignes lues par dimension. */
const READ_LIMIT = 5_000;
const MOVERS_LIMIT = 500;
const PRIORITY_RANK: Record<RecommendationPriority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

const clip = (s: string) => (s.length > TITLE_MAX_CHARS ? `${s.slice(0, TITLE_MAX_CHARS - 1)}…` : s);
const int = (n: number) => Math.round(n).toLocaleString("fr-FR").replace(/[  ]/g, " ");
const dec = (n: number) => n.toFixed(1).replace(".", ",");
const pct = (fraction: number) => `${dec(fraction * 100)} %`;

interface Ranked {
  candidate: RecommendationCandidate;
  impressions: number;
}

export const collecteSearchConsole: Collector = async (ctx): Promise<CollectResult> => {
  const siteId = ctx.site.id;
  const [bounds, sync, site] = await Promise.all([
    getGscBounds(siteId),
    getGscSyncState(siteId, ctx.now),
    prisma.site.findUnique({ where: { id: siteId }, select: { gscProperty: true } }),
  ]);
  if (!bounds.latest) return { source: "SEARCH_CONSOLE", unchanged: false, candidates: [] };

  const finishedAt = sync.lastSuccess?.finishedAt ? new Date(sync.lastSuccess.finishedAt) : null;
  const staleImport = !!site?.gscProperty?.trim() && finishedAt !== null && ctx.now.getTime() - finishedAt.getTime() > STALE_IMPORT_MS;
  // La règle « import ancien » dépend de l'heure : tant qu'elle s'applique, on relit même si les données n'ont pas changé.
  if (!staleImport && !changedSince(finishedAt, ctx.since)) return unchangedResult("SEARCH_CONSOLE");

  const period = resolvePeriod({ key: "28d", compare: true, today: todayIso(ctx.now), lagDays: GSC_LAG_DAYS });
  const [pages, queries, movers] = await Promise.all([
    getGscDimension(siteId, period, "page", { limit: READ_LIMIT }),
    getGscDimension(siteId, period, "query", { limit: READ_LIMIT }),
    getGscMovers(siteId, period, "page", { limit: MOVERS_LIMIT }),
  ]);
  const content = contentKind(ctx.site);
  const ranked: Ranked[] = [];
  const take = (rule: Ranked[]) =>
    ranked.push(...rule.sort((a, b) => b.impressions - a.impressions || a.candidate.key.localeCompare(b.candidate.key)).slice(0, MAX_PER_RULE));

  // a) Page très affichée mais peu cliquée.
  take(
    pages.rows
      .filter((r) => r.impressions >= LOW_CTR_MIN_IMPRESSIONS && r.ctr < LOW_CTR_MAX_CTR && r.position <= LOW_CTR_MAX_POSITION)
      .map((r) => ({
        impressions: r.impressions,
        candidate: {
          siteId,
          source: "SEARCH_CONSOLE",
          key: keyOf("faible-ctr", r.key),
          title: clip(`Page très affichée mais peu cliquée : ${r.key}`),
          detail:
            "Cette page apparaît souvent en bonne position sur Google, mais peu de visiteurs cliquent. Réécrivez son titre et sa description pour les rendre plus engageants (bénéfice annoncé, mot-clé principal, appel à l'action).",
          rationale: `${int(r.impressions)} impressions, ${pct(r.ctr)} de clics, position ${dec(r.position)} sur ${period.days} jours.`,
          pageUrl: r.key,
          priority: r.impressions >= LOW_CTR_HIGH_IMPRESSIONS ? "HIGH" : "MEDIUM",
          effort: "SMALL",
          kind: content,
        },
      })),
  );

  // b) Requête proche de la page 1.
  // Règle de sélection : agrège clics et impressions par requête et page dans la même période
  // (évite d'élire une ancienne ligne historique ou de faire une requête DB par candidat).
  const queryCandidates: Ranked[] = [];
  const eligibleQueries = queries.rows.filter(
    (r) => r.impressions >= NEAR_PAGE_ONE_MIN_IMPRESSIONS && r.position >= NEAR_PAGE_ONE_MIN_POSITION && r.position <= NEAR_PAGE_ONE_MAX_POSITION,
  );
  const queryKeys = eligibleQueries.map((q) => q.key);

  const periodRows = queryKeys.length > 0
    ? await prisma.gscRow.findMany({
        where: {
          siteId,
          date: { gte: period.current.from, lte: period.current.to },
          query: { in: queryKeys },
        },
        select: { query: true, page: true, clicks: true, impressions: true },
      })
    : [];

  interface PageAgg {
    page: string;
    clicks: number;
    impressions: number;
  }
  const pagesByQuery = new Map<string, Map<string, PageAgg>>();
  for (const row of periodRows) {
    if (!row.page) continue;
    let qMap = pagesByQuery.get(row.query);
    if (!qMap) {
      qMap = new Map();
      pagesByQuery.set(row.query, qMap);
    }
    const cur = qMap.get(row.page) ?? { page: row.page, clicks: 0, impressions: 0 };
    cur.clicks += row.clicks ?? 0;
    cur.impressions += row.impressions ?? 0;
    qMap.set(row.page, cur);
  }

  for (const r of eligibleQueries) {
    const qMap = pagesByQuery.get(r.key);
    const sortedPages = qMap
      ? [...qMap.values()].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      : [];
    const dominantPage = sortedPages[0] ?? null;

    const isDiagnostic = !dominantPage;
    const competingPages = sortedPages.length > 1 && dominantPage && sortedPages[1].clicks > 0
      && sortedPages[1].clicks >= dominantPage.clicks * 0.3
        ? sortedPages.slice(1, 3).map((p) => p.page)
        : [];

    let detail = "Cette requête vous place juste derrière la première page de Google. Enrichir la page qui la porte (section dédiée, titres, liens internes) peut suffire à la faire entrer dans les premiers résultats.";
    let rationale = `${int(r.impressions)} impressions, ${int(r.clicks)} clics, position ${dec(r.position)} sur ${period.days} jours.`;

    if (isDiagnostic) {
      detail = "Aucune URL fiable n'est associée à cette requête sur la période analysée. Un diagnostic d'indexation et d'association de page est recommandé.";
    } else if (competingPages.length > 0) {
      rationale += ` Plusieurs pages concurrentes captent des clics : ${dominantPage.page} (principale), ${competingPages.join(", ")}.`;
    }

    queryCandidates.push({
      impressions: r.impressions,
      candidate: {
        siteId,
        source: "SEARCH_CONSOLE",
        key: keyOf("proche-page-1", r.key),
        title: clip(`Requête proche de la page 1 : « ${r.key} »`),
        detail,
        rationale,
        pageUrl: dominantPage?.page ?? null,
        priority: "MEDIUM",
        effort: "MEDIUM",
        kind: content,
      },
    });
  }
  take(queryCandidates);

  // c) Chute de clics d'une page.
  take(
    movers.losses
      .filter((m) => m.delta <= -DROP_MIN_CLICKS && m.change !== null && m.change <= DROP_MIN_CHANGE)
      .map((m) => ({
        impressions: m.impressions,
        candidate: {
          siteId,
          source: "SEARCH_CONSOLE",
          key: keyOf("chute-clics", m.key),
          title: clip(`Chute de clics : ${m.key}`),
          detail:
            "Les clics de cette page ont fortement reculé. Dans Search Console, vérifiez son indexation (inspection d'URL) et les requêtes qu'elle a perdues, puis corrigez le contenu ou la technique en cause.",
          rationale: `${int(m.clicks)} clics contre ${int(m.previousClicks)} sur la période précédente (${int(m.delta)} clics, ${pct(m.change as number)}), sur ${period.days} jours.`,
          pageUrl: m.key,
          priority: (m.change as number) <= DROP_HIGH_CHANGE ? "HIGH" : "MEDIUM",
          effort: "MEDIUM",
          kind: "EXTERNAL_MANUAL",
        },
      })),
  );

  // d) Import ancien.
  if (staleImport && finishedAt) {
    const days = Math.floor((ctx.now.getTime() - finishedAt.getTime()) / 86_400_000);
    ranked.push({
      impressions: 0,
      candidate: {
        siteId,
        source: "SEARCH_CONSOLE",
        key: "import-ancien",
        title: "La collecte Search Console n'a pas abouti depuis plusieurs jours",
        detail:
          "Les chiffres Search Console de ce site ne sont plus à jour. Relancez un relevé depuis l'écran Search Console ; si l'échec persiste, vérifiez la connexion à la propriété.",
        rationale: `Dernière collecte réussie il y a ${days} jours (${finishedAt.toISOString().slice(0, 10)}).`,
        pageUrl: null,
        priority: "MEDIUM",
        effort: "SMALL",
        kind: "EXTERNAL_AUTO",
      },
    });
  }

  // Tri global : priorité, puis impressions décroissantes, puis clé (déterministe).
  ranked.sort(
    (a, b) =>
      PRIORITY_RANK[a.candidate.priority ?? "MEDIUM"] - PRIORITY_RANK[b.candidate.priority ?? "MEDIUM"] ||
      b.impressions - a.impressions ||
      a.candidate.key.localeCompare(b.candidate.key),
  );
  return { source: "SEARCH_CONSOLE", unchanged: false, candidates: ranked.map((r) => r.candidate) };
};
