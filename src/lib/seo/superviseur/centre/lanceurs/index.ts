import { HttpError } from "@/lib/http";
import type { CentreActionId, CentreDevis, CentreLancementEntree, CentreLancementResultat } from "../types";

/**
 * STUB (lot A) : le lot A remplace ces deux fonctions par les vrais lanceurs (un par action du registre : audit, vitesse,
 * Search Console, idées, originalité, positions, visibilité IA, backlinks, rapports, Agent SEO, passage). Ils doivent
 * journaliser chaque lancement dans `SeoCentreExecution`, refuser un lancement payant sans devis accepté (`DEVIS_REQUIS`)
 * ou au-dessus du plafond (`PLAFOND`), et renvoyer un résultat par site, dans l'ordre de `siteIds`.
 */
export async function lancerAction(entree: CentreLancementEntree): Promise<CentreLancementResultat[]> {
  void entree;
  throw new HttpError(501, "Non implémenté : les lanceurs du centre arrivent avec le lot A.");
}

/** STUB (lot A) : devis (coût estimé) d'une action pour un site, sans rien dépenser. */
export async function devisAction(actionId: CentreActionId, siteId: string): Promise<CentreDevis> {
  void actionId;
  void siteId;
  throw new HttpError(501, "Non implémenté : les devis du centre arrivent avec le lot A.");
}
