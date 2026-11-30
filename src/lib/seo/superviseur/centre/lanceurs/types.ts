import type { CentreActionId, CentreCodeErreur, CentreDeclencheur } from "../types";

/**
 * Contrat interne des lanceurs du centre (un fichier par action dans ce dossier). Le dispatcher (`index.ts`) vérifie le site,
 * applique les règles de devis et de plafond, journalise et isole les erreurs ; un lanceur ne fait QUE l'appel au service existant
 * de la rubrique, avec exactement les garde-fous de la route de rubrique correspondante.
 */

/** Refus normal d'un lanceur (pas une panne) : le dispatcher le transforme en résultat `ok: false` avec ce code. */
export class RefusLanceur extends Error {
  constructor(
    readonly code: CentreCodeErreur,
    message: string,
    readonly devis?: { coutUsd: number | null },
  ) {
    super(message);
    this.name = "RefusLanceur";
  }
}

/** Devis et disponibilité d'une action pour un site, sans rien dépenser ni écrire (hors lecture). */
export interface LanceurDevis {
  /** Coût estimé en dollars ; 0 pour une action gratuite ; `null` si non estimable. */
  coutUsd: number | null;
  /** Ce que couvre le devis (ex. « 10 mots-clés, ordinateur »). */
  detail?: string;
  /** Faux : l'action ne peut pas partir pour ce site (voir `raison`, en français). */
  disponible: boolean;
  raison?: string;
  /** Vrai avec `disponible: false` : le blocage est un travail identique déjà en cours ou trop récent (le dispatcher répond DEJA_EN_COURS, pas INDISPONIBLE). */
  dejaEnCours?: boolean;
}

export interface LancementContexte {
  siteId: string;
  /** Plafond accepté par l'utilisateur. Toujours présent pour une action `devisRequis` (le dispatcher refuse sinon) ; le lanceur le contrôle une seconde fois. */
  maxCostUsd?: number;
  declencheur: CentreDeclencheur;
}

/** Résultat d'un lancement réussi. */
export interface LancementSortie {
  /** `EN_FILE` / `EN_COURS` : un travail de fond est parti ; `OK` : terminé à la fin de l'appel. */
  statut: "EN_FILE" | "EN_COURS" | "OK";
  /** Identifiant du run de la rubrique (audit, collecte, relevé, rapport...), pour le suivi. */
  refId?: string;
  message?: string;
  costUsd?: number;
  /**
   * Travail de fond sans run suivable en base (vitesse, backlinks) : le dispatcher clôt la ligne du journal (OK, ou ECHEC si la
   * promesse est rejetée) quand elle se termine. Elle ne doit jamais rester sans `catch` côté lanceur.
   */
  enFond?: Promise<{ message?: string; costUsd?: number; refId?: string }>;
}

export interface Lanceur {
  actionId: CentreActionId;
  /** Devis + disponibilité. Pour une action gratuite : `coutUsd: 0` et `disponible` selon les prérequis. Lève `RefusLanceur` seulement pour un site inconnu. */
  devis(siteId: string): Promise<LanceurDevis>;
  /** Lance l'action. Lève `RefusLanceur` pour un refus normal (déjà en cours, indisponible, plafond) ; toute autre erreur devient `ERREUR`. */
  lancer(ctx: LancementContexte): Promise<LancementSortie>;
}
