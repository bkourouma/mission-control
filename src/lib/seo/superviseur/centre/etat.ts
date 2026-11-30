import type { CentreActionEtat } from "./types";

/**
 * STUB (lot A) : renvoie l'état de chaque action pour chaque site (`siteIds` absent = tous les sites actifs), à partir du
 * journal `SeoCentreExecution` et des runs des rubriques. Pour le moment : liste vide.
 */
export async function lireEtatCentre(opts?: { siteIds?: string[] }): Promise<CentreActionEtat[]> {
  void opts;
  return [];
}
