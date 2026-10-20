import type { ImportSummary } from "@/lib/seo/types";

/**
 * Import quotidien GA4 de tous les sites actifs qui ont un identifiant de propriété (`ga4PropertyId`) :
 * sessions venues de la recherche organique Google et conversions, par page d'arrivée et par jour
 * (table `Ga4DailyPage`). Appelé par le worker toutes les heures (`seoTick`, src/worker/index.ts), même contrat
 * que `runGscImports()` : idempotent, rapide s'il n'y a rien à faire, collectes tracées dans `SeoSyncRun`.
 *
 * STUB du lot 0 : ne fait rien pour l'instant. Le lot 3 remplit cette fonction (fichier `ga4*.ts`).
 * Ne doit jamais lever d'exception pour un site en échec : l'échec est consigné et compté dans `failures`.
 */
export async function runGa4Imports(): Promise<ImportSummary> {
  return { sites: 0, rows: 0, failures: 0 };
}
