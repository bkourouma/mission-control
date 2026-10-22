/**
 * Réponses communes des routes de recherche de mots-clés (côté serveur) : valeurs par défaut du site, statut HTTP
 * d'une enveloppe du moteur, construction de la vue des idées (filtre, tri, pagination et groupes faits ici).
 *
 * Statut d'une enveloppe : GET → toujours 200 (l'écran lit `status` et `message`) ; POST → 402 `cap_reached` et
 * 503 `not_configured` avec `{ error, code, envelope }`, sinon 200.
 */
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";
import { buildKeywordClusters } from "@/lib/seo/keywords-research/clusters";
import type { KeywordEnvelope } from "@/lib/seo/keywords-research/engine-types";
import { filterSortPaginate, formatSort } from "@/lib/seo/keywords-research/filters";
import { jsonNoStore, type KeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { applyKeywordFilter, type KeywordIdeasResult } from "@/lib/seo/keywords-research/types";
import type { IdeasParams, SearchDefaults } from "./recherche-params";
import type { IdeasView } from "./recherche-types";

type ViewParams = Pick<IdeasParams, "filter" | "sort" | "page" | "pageSize" | "clusters">;

/** Pays et langue du site, pour compléter un GET sans `lieu` ni `langue`. */
export function siteDefaults(site: Pick<KeywordSite, "country" | "language">): SearchDefaults {
  return { locationCode: locationCodeForCountry(site.country), languageCode: languageCodeFor(site.language) };
}

/** Réponse HTTP d'une enveloppe du moteur. */
export function envelopeResponse<T>(envelope: KeywordEnvelope<T>, method: "GET" | "POST"): Response {
  if (method === "POST" && envelope.status === "cap_reached") {
    return jsonNoStore({ error: envelope.message ?? "Le plafond mensuel est atteint.", code: "cap_reached", envelope }, 402);
  }
  if (method === "POST" && envelope.status === "not_configured") {
    return jsonNoStore({ error: envelope.message ?? "DataForSEO n'est pas configuré.", code: "not_configured", envelope }, 503);
  }
  return jsonNoStore(envelope, 200);
}

/** Vue d'une recherche d'idées : filtre, tri et page sur toutes les idées du mode ; groupes sur toutes les idées filtrées. */
export function buildIdeasView(data: KeywordIdeasResult, params: ViewParams): IdeasView {
  const result = filterSortPaginate(data.ideas, { filter: params.filter, sort: params.sort, page: params.page, pageSize: params.pageSize });
  const clusters = params.clusters
    ? buildKeywordClusters(applyKeywordFilter(data.ideas, params.filter).map((idea) => ({ keyword: idea.keyword, volume: idea.volume, difficulty: idea.difficulty })))
    : null;
  return {
    mode: data.mode,
    seed: data.seed,
    locationCode: data.locationCode,
    languageCode: data.languageCode,
    providerTotal: data.total,
    fetchedCount: result.total,
    filteredCount: result.filtered,
    page: result.page,
    pageSize: result.pageSize,
    pageCount: result.pageCount,
    sort: formatSort(params.sort),
    ideas: result.rows,
    clusters,
    estimatedCostUsd: data.estimatedCostUsd,
    actualCostUsd: data.actualCostUsd,
    fromCache: data.fromCache,
    collectedAt: data.collectedAt,
  };
}

/** Enveloppe du moteur dont `data` est remplacée par la vue (`data` nul reste nul). */
export function ideasEnvelope(envelope: KeywordEnvelope<KeywordIdeasResult>, params: ViewParams): KeywordEnvelope<IdeasView> {
  return { ...envelope, data: envelope.data ? buildIdeasView(envelope.data, params) : null };
}
