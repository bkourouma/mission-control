/**
 * Appels Labs de la recherche d'idées de mots-clés : un seul appel facturé par recherche.
 *
 * Hypothèses (corps de requête d'après la documentation DataForSEO, à confirmer au premier appel réel) :
 *  - keyword_ideas : `keywords: [départ]`, tri par volume décroissant ;
 *  - related_keywords : `depth: 3`. La profondeur multiplie les résultats possibles, mais le prix suit le nombre de
 *    résultats renvoyés (`limit`), pas la profondeur : l'estimation reste donc celle de `limit` résultats ;
 *  - keyword_suggestions : `keyword: départ`, tri par volume décroissant ;
 *  - mode « questions » : keyword_suggestions avec UNE SEULE condition de filtre (regex sur les mots interrogatifs au
 *    début du mot-clé), car DataForSEO limite le nombre de conditions. Hypothèse : la syntaxe regex est acceptée.
 * Le filtre par mode (large, expression, exacte) se fait ensuite en local (voir ideas-match.ts).
 */
import { LABS_CALLS, QUESTION_WORDS, clampIdeasLimit, estimateIdeasCost } from "./cost";
import type { Billed, IdeasProviderCall, IdeasProviderRequest, IdeasProviderResult, LabsRunner } from "./engine-types";
import { parseIdeasResult } from "./ideas-parse";
import { normalizeKeyword, type IdeaMode } from "./types";

/** Mode qui sert à chiffrer chaque appel (même appel, même tarif). */
const MODE_OF_CALL: Record<IdeasProviderCall, IdeaMode> = {
  keyword_ideas: "broad",
  related_keywords: "related",
  keyword_suggestions: "suggestions",
};

/** Libellé du compteur de dépense. */
const SERVICE_OF_CALL: Record<IdeasProviderCall, string> = {
  keyword_ideas: "kw_ideas",
  related_keywords: "kw_related",
  keyword_suggestions: "kw_suggestions",
};

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Une seule condition : le mot-clé commence par un mot interrogatif suivi d'une espace. */
function questionsFilter(): string[] {
  const words = QUESTION_WORDS.map(escapeRegex).join("|");
  return ["keyword", "regex", `^(${words}) `];
}

function endpointOf(call: IdeasProviderCall): string {
  const found = LABS_CALLS.find((c) => c.id === call);
  if (!found) throw new Error(`Appel Labs inconnu : ${call}`);
  return found.endpoint;
}

function buildBody(p: IdeasProviderRequest, seed: string, limit: number): Record<string, unknown> {
  const place = { location_code: p.locationCode, language_code: p.languageCode };
  switch (p.call) {
    case "keyword_ideas":
      return {
        keywords: [seed],
        ...place,
        limit,
        include_serp_info: true,
        order_by: ["keyword_info.search_volume,desc"],
      };
    case "related_keywords":
      return {
        keyword: seed,
        ...place,
        limit,
        depth: 3,
        include_serp_info: true,
        order_by: ["keyword_data.keyword_info.search_volume,desc"],
      };
    case "keyword_suggestions":
      return {
        keyword: seed,
        ...place,
        limit,
        include_serp_info: true,
        order_by: ["keyword_info.search_volume,desc"],
        ...(p.questionsOnly ? { filters: questionsFilter() } : {}),
      };
  }
}

export async function fetchIdeas(runner: LabsRunner, p: IdeasProviderRequest): Promise<Billed<IdeasProviderResult>> {
  const seed = normalizeKeyword(p.seed);
  const limit = clampIdeasLimit(p.limit);
  const response = await runner.call({
    id: p.call,
    service: SERVICE_OF_CALL[p.call],
    path: endpointOf(p.call),
    body: buildBody(p, seed, limit),
    estimatedUsd: estimateIdeasCost(MODE_OF_CALL[p.call], limit).usd,
  });
  return { data: parseIdeasResult(p.call, response.result), costUsd: response.costUsd };
}
