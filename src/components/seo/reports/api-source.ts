/**
 * Choix de l'accès aux données des écrans de rapports et du réglage « Structure ».
 *
 * Les routes d'API des rapports ne sont pas encore branchées : les écrans lisent les données de démonstration,
 * signalées par un bandeau. Le magasin de démonstration est partagé par tous les écrans pendant la navigation (un rapport
 * créé dans la liste reste visible sur sa page), et se réinitialise au rechargement de la page. Le branchement réel
 * remplacera le corps de ces deux fonctions.
 */
import type { BrandingApi, ReportsApi } from "./api-types";
import { createDemoBrandingApi } from "./branding-demo";
import { createDemoReportsApi } from "./reports-demo";

let sharedReports: ReportsApi | null = null;
let sharedBranding: BrandingApi | null = null;

export function createReportsApi(siteId: string): ReportsApi {
  void siteId; // accès de démonstration : indépendant du site
  sharedReports ??= createDemoReportsApi();
  return sharedReports;
}

export function createBrandingApi(): BrandingApi {
  sharedBranding ??= createDemoBrandingApi();
  return sharedBranding;
}
