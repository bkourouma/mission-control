/**
 * Choix de l'accès aux données des écrans de rapports et du réglage « Structure ».
 *
 * Les écrans travaillent sur les routes réelles. Les données de démonstration (`reports-demo.ts`, `branding-demo.ts`,
 * `demo-preview.ts`) ne servent plus qu'aux tests des écrans : elles ne sont pas importées ici, donc absentes du code
 * envoyé au navigateur. `USE_DEMO_DATA` reste à `false` pour que cet état soit lisible (et vérifié par un test).
 */
import type { BrandingApi, ReportsApi } from "./api-types";
import { createRemoteBrandingApi } from "./branding-api";
import { createRemoteReportsApi } from "./reports-api";

export const USE_DEMO_DATA = false;

export function createReportsApi(siteId: string): ReportsApi {
  return createRemoteReportsApi(siteId);
}

export function createBrandingApi(): BrandingApi {
  return createRemoteBrandingApi();
}
