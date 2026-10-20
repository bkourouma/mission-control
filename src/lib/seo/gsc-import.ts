import type { ImportSummary } from "@/lib/seo/types";

/**
 * Import quotidien Search Console de tous les sites actifs (non archivés, avec une propriété `gscProperty`).
 * Appelé par le worker toutes les heures (`seoTick`, src/worker/index.ts). Chaque appel doit être idempotent
 * et rapide quand il n'y a rien à faire : reprise de l'historique au premier import (BACKFILL), puis import
 * incrémental en réimportant les 4 derniers jours (DAILY). Les collectes sont tracées dans `SeoSyncRun`
 * (3 tentatives, puis statut FAILED).
 *
 * STUB du lot 0 : ne fait rien pour l'instant. Le lot 2 remplit cette fonction (fichier `gsc-import*.ts`).
 * Ne doit jamais lever d'exception pour un site en échec : l'échec est consigné et compté dans `failures`.
 */
export async function runGscImports(): Promise<ImportSummary> {
  return { sites: 0, rows: 0, failures: 0 };
}
