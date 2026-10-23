/**
 * Accès de démonstration aux alertes : assemble les deux moitiés (liste, puis réglages et règles). Aucune requête réseau,
 * données françaises entièrement déterministes (les dates se calculent à partir de `options.now`).
 */
import type { AlertsApi, AlertsDemoOptions } from "./api-types";
import { createDemoAlertSettingsApi } from "./demo-alert-settings";
import { createDemoAlertsListApi } from "./demo-alerts-list";

export function createDemoAlertsApi(options: AlertsDemoOptions = {}): AlertsApi {
  return { demo: true, ...createDemoAlertsListApi(options), ...createDemoAlertSettingsApi(options) };
}
