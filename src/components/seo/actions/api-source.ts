/**
 * Choix de l'accès aux données des écrans du plan d'actions.
 *
 * Les écrans travaillent sur les routes réelles du site. Les données de démonstration (`actions-demo.ts`, `demo-ideas.ts`,
 * `demo-tasks.ts`) ne servent plus qu'aux tests des écrans : elles ne sont pas importées ici, donc absentes du code envoyé
 * au navigateur. `USE_DEMO_DATA` reste à `false` pour que cet état soit lisible (et vérifié par un test).
 */
import { createRemoteActionsApi } from "./actions-api";
import type { ActionsApi } from "./api-types";

export const USE_DEMO_DATA = false;

export function createActionsApi(siteId: string): ActionsApi {
  return createRemoteActionsApi(siteId);
}
