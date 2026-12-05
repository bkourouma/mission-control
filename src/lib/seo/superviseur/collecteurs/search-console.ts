import { prisma } from "@/lib/db";
import { shiftWindowsToDataEnd } from "@/lib/seo/data-end";
import { getGscBounds, getGscDimension, getGscMovers, getGscSyncState } from "@/lib/seo/gsc-queries";
import { GSC_LAG_DAYS, resolvePeriod, todayIso } from "@/lib/seo/period";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { fingerprintOf, keyOf } from "../empreinte";
import {
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  TITLE_MAX_CHARS,
  type RecommendationCandidate,
  type RecommendationKind,
  type RecommendationPriority,
} from "../types";
import { changedSince, contentKind, unchangedResult, type CollectResult, type Collector } from "./types";

/**
 * Collecteur « Search Console » : règles calculées localement sur les données déjà importées (28 derniers jours, comparés aux
 * 28 précédents). Aucun appel à Google. Au plus MAX_PER_RULE candidates par règle, les plus affichées d'abord.
 *
 * Fin des fenêtres : Google livre ses chiffres avec 2 à 3 jours de retard. Les deux fenêtres (courante et précédente) sont
 * ramenées ensemble au dernier jour réellement importé (`shiftWindowsToDataEnd`) : un jour pas encore livré n'est jamais lu
 * comme un zéro, ce qui fabriquerait une « chute de clics ».
 *
 * Données arrêtées depuis plus de `DATA_END_STALE_DAYS` jours (`stale`) : AUCUNE des trois règles n'est évaluée (rien ne permet
 * de conclure, ni à une situation nouvelle, ni à une situation disparue).
 *  - Import réussi récemment (Google ne livre plus rien) : réponse « inchangé » (`unchangedResult`) ; le passage ne crée, ne
 *    rafraîchit, ne rouvre ni ne résout aucune recommandation de cette source.
 *  - Import en échec (règle « import ancien ») : l'échec doit rester signalé, ce qu'une réponse « inchangé » masquerait. La réponse
 *    contient donc « import ancien » et les recommandations encore proposées des trois règles, redéposées telles quelles (même clé,
 *    même titre, même priorité, détail et justification non réécrits), pour que le passage ne les déclare pas résolues.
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

/** Préfixes des clés des règles (clé = règle + page, ou règle + requête pour « proche de la page 1 »). */
const RULE_LOW_CTR = "faible-ctr";
const RULE_NEAR_PAGE_ONE = "proche-page-1";
const RULE_DROP = "chute-clics";
const NEAR_TITLE_START = "Requête proche de la page 1 : « ";
const NEAR_TITLE_END = " »";

const pickOf = <T extends string>(allowed: readonly T[], value: string): T | undefined => ((allowed as readonly string[]).includes(value) ? (value as T) : undefined);

/** Clés possibles d'une recommandation déjà déposée : chute et faible CTR par page, proche de la page 1 par requête (lue dans le titre). */
function possibleKeys(row: { title: string; pageUrl: string | null }): string[] {
  const keys: string[] = [];
  if (row.pageUrl) keys.push(keyOf(RULE_DROP, row.pageUrl), keyOf(RULE_LOW_CTR, row.pageUrl));
  if (row.title.startsWith(NEAR_TITLE_START) && row.title.endsWith(NEAR_TITLE_END)) {
    keys.push(keyOf(RULE_NEAR_PAGE_ONE, row.title.slice(NEAR_TITLE_START.length, -NEAR_TITLE_END.length)));
  }
  return keys;
}

/**
 * Recommandations encore proposées (PROPOSED) des trois règles de données, redéposées à l'identique : même clé (retrouvée par son
 * empreinte), même titre, même page, même priorité ; détail et justification non fournis, donc non réécrits. Seules les PROPOSED sont
 * relues : une recommandation résolue n'est pas rouverte, une décidée n'est pas touchée. Limite : une requête « proche de la page 1 »
 * dont le titre a été tronqué (requête de plus de 160 caractères environ) ne peut pas être retrouvée.
 */
async function keepProposedRecommendations(siteId: string): Promise<RecommendationCandidate[]> {
  const rows = await prisma.seoRecommendation.findMany({
    where: { siteId, source: "SEARCH_CONSOLE", status: "PROPOSED" },
    select: { fingerprint: true, title: true, pageUrl: true, priority: true, kind: true },
  });
  const out: RecommendationCandidate[] = [];
  for (const r of rows) {
    const key = possibleKeys(r).find((k) => fingerprintOf({ siteId, source: "SEARCH_CONSOLE", key: k }) === r.fingerprint);
    if (!key) continue; // « import ancien » (recalculé à part) ou situation introuvable
    out.push({
      siteId,
      source: "SEARCH_CONSOLE",
      key,
      title: r.title,
      pageUrl: r.pageUrl,
      priority: pickOf<RecommendationPriority>(RECOMMENDATION_PRIORITIES, r.priority),
      kind: pickOf<RecommendationKind>(RECOMMENDATION_KINDS, r.kind),
    });
  }
  return out;
}

/** Recommandation « import ancien » : la dernière collecte réussie date de plus de 3 jours. */
function staleImportCandidate(siteId: string, now: Date, finishedAt: Date): RecommendationCandidate {
  const days = Math.floor((now.getTime() - finishedAt.getTime()) / 86_400_000);
  return {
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
  };
}

/** Tri global : priorité, puis impressions décroissantes, puis clé (déterministe). */
function sortRanked(ranked: Ranked[]): RecommendationCandidate[] {
  ranked.sort(
    (a, b) =>
      PRIORITY_RANK[a.candidate.priority ?? "MEDIUM"] - PRIORITY_RANK[b.candidate.priority ?? "MEDIUM"] ||
      b.impressions - a.impressions ||
      a.candidate.key.localeCompare(b.candidate.key),
  );
  return ranked.map((r) => r.candidate);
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

  const nominal = resolvePeriod({ key: "28d", compare: true, today: todayIso(ctx.now), lagDays: GSC_LAG_DAYS });
  // Données à jour : fenêtres identiques à `nominal`. Retard de 1 à 3 jours : les deux fenêtres reculent ensemble (même longueur).
  const windows = shiftWindowsToDataEnd(nominal.current, nominal.previous, bounds.latest);
  if (windows.stale) {
    // Données arrêtées : aucune règle de données n'est évaluée (voir l'en-tête du fichier).
    if (!staleImport || !finishedAt) return unchangedResult("SEARCH_CONSOLE");
    const kept = await keepProposedRecommendations(siteId);
    const keptRanked: Ranked[] = [...kept, staleImportCandidate(siteId, ctx.now, finishedAt)].map((candidate) => ({ candidate, impressions: 0 }));
    return { source: "SEARCH_CONSOLE", unchanged: false, candidates: sortRanked(keptRanked) };
  }
  const period: ResolvedPeriod = { ...nominal, current: windows.current, previous: windows.previous };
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
          key: keyOf(RULE_LOW_CTR, r.key),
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
        key: keyOf(RULE_NEAR_PAGE_ONE, r.key),
        title: clip(`${NEAR_TITLE_START}${r.key}${NEAR_TITLE_END}`),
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
          key: keyOf(RULE_DROP, m.key),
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
  if (staleImport && finishedAt) ranked.push({ impressions: 0, candidate: staleImportCandidate(siteId, ctx.now, finishedAt) });

  return { source: "SEARCH_CONSOLE", unchanged: false, candidates: sortRanked(ranked) };
};
