/**
 * Choix de l'accès aux données de la recherche de mots-clés.
 *
 * Tant que `USE_DEMO_DATA` vaut `true`, les écrans travaillent sur les données de démonstration (aucun appel réseau,
 * aucune dépense). Le branchement aux routes réelles bascule cette constante sur `false`.
 */
import type { KeywordsApi } from "./api-types";
import { createRemoteKeywordsApi } from "./keywords-api";
import { createDemoKeywordsApi } from "./keywords-demo";

export const USE_DEMO_DATA = true;

export function createKeywordsApi(siteId: string): KeywordsApi {
  return USE_DEMO_DATA ? createDemoKeywordsApi({ siteId }) : createRemoteKeywordsApi(siteId);
}
