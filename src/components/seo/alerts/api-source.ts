/**
 * Choix de l'accès aux données des écrans d'alertes.
 *
 * Les routes d'API des alertes ne sont pas encore branchées : les écrans lisent les données de démonstration, signalées
 * par un bandeau. Le branchement réel remplacera le corps de `createAlertsApi` par un accès aux routes du site.
 */
import { createDemoAlertsApi } from "./alerts-demo";
import type { AlertsApi } from "./api-types";

export function createAlertsApi(siteId: string): AlertsApi {
  void siteId; // accès de démonstration : indépendant du site
  return createDemoAlertsApi();
}
