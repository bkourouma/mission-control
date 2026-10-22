/**
 * Choix de l'accès aux données des écrans du plan d'actions.
 *
 * Les routes d'API du plan d'actions ne sont pas encore branchées : les écrans lisent les données de démonstration,
 * signalées par un bandeau. Le branchement réel remplacera le corps de `createActionsApi`.
 */
import { createDemoActionsApi } from "./actions-demo";
import type { ActionsApi } from "./api-types";

export function createActionsApi(siteId: string): ActionsApi {
  void siteId; // accès de démonstration : indépendant du site
  return createDemoActionsApi();
}
