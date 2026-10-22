/**
 * Choix de l'accès aux données de la recherche de mots-clés.
 *
 * Les écrans travaillent sur les routes réelles du site. Les données de démonstration (`keywords-demo.ts`) ne servent
 * plus qu'aux tests des écrans : elles ne sont pas importées ici, donc absentes du code envoyé au navigateur.
 * `USE_DEMO_DATA` reste à `false` pour que cet état soit lisible (et vérifié par un test).
 */
import type { KeywordsApi } from "./api-types";
import { createRemoteKeywordsApi } from "./keywords-api";

export const USE_DEMO_DATA = false;

export function createKeywordsApi(siteId: string): KeywordsApi {
  return createRemoteKeywordsApi(siteId);
}
