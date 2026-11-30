import { HttpError } from "@/lib/http";
import type { CentreRegleAuto, CentreRegleEntree } from "./types";

/**
 * STUBS (lot B). Règles applicables (voir l'en-tête de `types.ts`) : actions gratuites automatisables actives par défaut ;
 * actions payantes seulement avec règle active ET `maxCostUsd` ; relance automatique (maxRelances = 2) gratuites et payantes
 * dans la limite du plafond. Le lot B branche `runCentreAutoTick` sur le worker et implémente les deux autres fonctions
 * sur `SeoCentreRegle` (`siteId` `"*"` = règle globale).
 */
export async function runCentreAutoTick(now: Date = new Date()): Promise<{ lances: number; relances: number; erreurs: number }> {
  void now;
  return { lances: 0, relances: 0, erreurs: 0 };
}

/** STUB (lot B) : toutes les règles (globales et par site). Pour le moment : liste vide. */
export async function listerRegles(): Promise<CentreRegleAuto[]> {
  return [];
}

/** STUB (lot B) : crée ou met à jour une règle (unique par site et action). */
export async function enregistrerRegle(entree: CentreRegleEntree): Promise<CentreRegleAuto> {
  void entree;
  throw new HttpError(501, "Non implémenté : les règles d'automatisation arrivent avec le lot B.");
}
