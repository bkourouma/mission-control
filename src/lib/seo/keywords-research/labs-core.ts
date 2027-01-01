/**
 * Appels de la fiche d'un mot-clé (hors idées) au-dessus du runner facturé : fiche, 10 premiers résultats,
 * trafic des pages, nombre de mots-clés d'une page.
 *
 * Les mots-clés sont envoyés normalisés. Le coût de chaque appel est celui renvoyé par le runner (réel, sinon estimé) ;
 * le trafic des pages est découpé en lots de `maxItemsPerRequest` pages, les coûts s'additionnent.
 * Forme des réponses : voir `kw-parse.ts` (à confirmer au premier appel réel).
 */
import { roundUsd } from "@/lib/dataforseo/config";
import { seDomainForLocationCode } from "@/lib/dataforseo/locations";
import { chunk } from "@/lib/dataforseo/util";
import { LABS_CALLS, estimateKeywordOverviewCost, estimatePageMetricsCost, estimateSerpTop10Cost, type LabsCallId } from "./cost";
import type { KeywordLabsClient, LabsRunner, PageMetric } from "./engine-types";
import { parseOverviewResult, parsePageMetrics, parseRankedCount, parseSerpTop10 } from "./kw-parse";
import { RANKED_COUNT_ENDPOINT, estimateRankedCountCost } from "./ranked-cost";
import { SERP_OVERVIEW_SIZE, normalizeKeyword } from "./types";

export type CoreLabsClient = Omit<KeywordLabsClient, "ideas">;

/** Libellés du compteur de dépense. */
export const CORE_SERVICES = {
  overview: "labs_keyword_overview",
  serp: "kw_serp_top10",
  pages: "kw_page_metrics",
  ranked: "kw_ranked_count",
} as const;

function endpointOf(id: LabsCallId): string {
  const call = LABS_CALLS.find((c) => c.id === id);
  if (!call) throw new Error(`Appel inconnu : ${id}`);
  return call.endpoint;
}

function maxPagesPerRequest(): number {
  return LABS_CALLS.find((c) => c.id === "bulk_traffic_estimation")?.maxItemsPerRequest ?? 1000;
}

export function createCoreLabsClient(runner: LabsRunner, options: { now?: () => Date } = {}): CoreLabsClient {
  const now = options.now ?? (() => new Date());

  return {
    async overview({ keyword, locationCode, languageCode }) {
      const query = normalizeKeyword(keyword);
      const res = await runner.call({
        id: "keyword_overview",
        service: CORE_SERVICES.overview,
        path: endpointOf("keyword_overview"),
        body: { keywords: [query], location_code: locationCode, language_code: languageCode, include_serp_info: true },
        estimatedUsd: estimateKeywordOverviewCost(1).usd,
      });
      return { data: parseOverviewResult(res.result, query, { locationCode, languageCode }, now()), costUsd: res.costUsd };
    },

    async serpTop10({ keyword, locationCode, languageCode }) {
      const seDomain = seDomainForLocationCode(locationCode);
      const res = await runner.call({
        id: "serp_top10",
        service: CORE_SERVICES.serp,
        path: endpointOf("serp_top10"),
        body: {
          keyword: normalizeKeyword(keyword),
          location_code: locationCode,
          language_code: languageCode,
          ...(seDomain ? { se_domain: seDomain } : {}),
          device: "desktop",
          os: "windows",
          depth: SERP_OVERVIEW_SIZE,
          resolve_poisoned_results: true,
          resolve_goto_urls: true,
        },
        estimatedUsd: estimateSerpTop10Cost().usd,
      });
      return { data: parseSerpTop10(res.result), costUsd: res.costUsd };
    },

    async pageMetrics({ urls, locationCode, languageCode }) {
      const data: PageMetric[] = [];
      let costUsd = 0;
      for (const batch of chunk(urls, maxPagesPerRequest())) {
        const res = await runner.call({
          id: "bulk_traffic_estimation",
          service: CORE_SERVICES.pages,
          path: endpointOf("bulk_traffic_estimation"),
          body: { targets: batch, location_code: locationCode, language_code: languageCode, item_types: ["organic"] },
          estimatedUsd: estimatePageMetricsCost(batch.length).usd,
        });
        data.push(...parsePageMetrics(res.result, batch));
        costUsd = roundUsd(costUsd + res.costUsd);
      }
      return { data, costUsd };
    },

    async rankedKeywordCount({ url, locationCode, languageCode }) {
      const res = await runner.call({
        // Pas d'identifiant dédié dans le catalogue des appels : le plus proche est le trafic des pages.
        id: "bulk_traffic_estimation",
        service: CORE_SERVICES.ranked,
        path: RANKED_COUNT_ENDPOINT,
        // L'URL COMPLÈTE est envoyée telle quelle : un domaine nu donnerait le total du site entier.
        body: { target: url, location_code: locationCode, language_code: languageCode, limit: 1 },
        estimatedUsd: estimateRankedCountCost(1).usd,
      });
      return { data: parseRankedCount(res.result), costUsd: res.costUsd };
    },
  };
}
