/**
 * Choix de l'accès aux données des écrans d'alertes.
 *
 * Les écrans travaillent sur les routes réelles du site. Les données de démonstration (`alerts-demo.ts`) ne servent
 * plus qu'aux tests des écrans : elles ne sont pas importées ici, donc absentes du code envoyé au navigateur.
 * `USE_DEMO_DATA` reste à `false` pour que cet état soit lisible (et vérifié par un test).
 */
import { createRemoteAlertsApi } from "./alerts-api";
import type { AlertsApi } from "./api-types";

export const USE_DEMO_DATA = false;

export function createAlertsApi(siteId: string): AlertsApi {
  return createRemoteAlertsApi(siteId);
}
