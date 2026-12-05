/**
 * Contrat partagé du « centre de pilotage » du superviseur SEO (lot 0).
 *
 * Le centre permet de lancer, relancer et planifier toutes les actions SEO de tous les sites depuis `/seo/superviseur`,
 * sans entrer dans les rubriques. Ce fichier ne contient que des types et des constantes : aucune logique.
 * Les lots suivants le remplissent : A (lanceurs + état), B (automatisation), C1 (écran Pilotage), C2 (écrans
 * Automatisations et Journal).
 *
 * Règles d'automatisation décidées par l'utilisateur (à appliquer par le lot B, jamais par le client) :
 * - H1 : les actions GRATUITES et `automatisable` sont ACTIVÉES par défaut pour tous les sites (règle globale `"*"`
 *   active, intervalle = `intervalleParDefautHeures` du registre).
 * - H2 : une action PAYANTE (DATAFORSEO, IA, CLAUDE) ne part automatiquement que si une règle est active ET que
 *   `maxCostUsd` est fixé (le devis ou le coût estimé ne doit jamais dépasser ce plafond).
 * - H3 : relance automatique après un échec : oui, pour les gratuites ET les payantes (les payantes dans la limite du
 *   plafond `maxCostUsd`), `maxRelances` = 2 par défaut. Au-delà, la règle enregistre l'échec et attend le prochain
 *   créneau ; elle ne boucle jamais.
 * - Le client ne peut jamais envoyer le déclencheur `AUTO` : la route le force à `MANUEL` ou `RELANCE`.
 */

/** Identifiants des actions du centre. L'ordre est celui de l'affichage. */
export const CENTRE_ACTION_IDS = [
  "PASSAGE_SUPERVISEUR",
  "AUDIT_TECHNIQUE",
  "VITESSE_PAGESPEED",
  "SEARCH_CONSOLE_SYNC",
  "IDEES_ACTUALISER",
  "ORIGINALITE_PAGES",
  "POSITIONS_RELEVE",
  "VISIBILITE_IA",
  "BACKLINKS_RELEVE",
  "RAPPORTS_PRODUIRE",
  "AGENT_SEO",
] as const;
export type CentreActionId = (typeof CENTRE_ACTION_IDS)[number];

export const isCentreActionId = (value: unknown): value is CentreActionId =>
  typeof value === "string" && (CENTRE_ACTION_IDS as readonly string[]).includes(value);

/** Nature du coût d'une action : GRATUIT, DATAFORSEO (crédit fournisseur), IA (modèles de visibilité IA), CLAUDE (abonnement/API Claude). */
export const CENTRE_COUTS = ["GRATUIT", "DATAFORSEO", "IA", "CLAUDE"] as const;
export type CentreCout = (typeof CENTRE_COUTS)[number];

/** SYNC : le résultat est connu à la fin de l'appel ; ASYNC : un travail de fond est mis en file, son suivi se lit dans la rubrique. */
export const CENTRE_MODES = ["SYNC", "ASYNC"] as const;
export type CentreMode = (typeof CENTRE_MODES)[number];

/** Définition statique d'une action (registre `CENTRE_ACTIONS`, voir `registre.ts`). */
export interface CentreActionDef {
  id: CentreActionId;
  /** Libellé court, en français. */
  libelle: string;
  /** Une phrase : ce que fait l'action. */
  description: string;
  rubrique: {
    /** Nom de la rubrique du site qui détaille l'action (ex. « Audit »). */
    libelle: string;
    /** Chemin relatif à `/seo/{siteId}` (ex. `/audit/vitesse` ; chaîne vide = vue d'ensemble). */
    suffixe: string;
  };
  /** Lien vers la page existante de la rubrique pour un site (`/seo/{siteId}{suffixe}`). */
  lienRubrique: (siteId: string) => string;
  cout: CentreCout;
  mode: CentreMode;
  /** Vrai si un devis (coût estimé) doit être obtenu et accepté avant de lancer (actions payantes). */
  devisRequis: boolean;
  /** Vrai si l'action peut être planifiée par une règle d'automatisation (lot B). */
  automatisable: boolean;
  /** Intervalle proposé entre deux lancements automatiques, en heures. */
  intervalleParDefautHeures: number;
}

/** Version sérialisable d'une définition (sans fonction) : réponse de `GET .../centre/actions`. */
export type CentreActionDto = Omit<CentreActionDef, "lienRubrique">;

/** Statut d'une action pour un site, tel que lu par `lireEtatCentre`. */
/**
 * Échec à NE PAS relancer : le message dit lui-même qu'un nouvel essai serait facturé pour rien (réponse payée mais illisible,
 * voir `backlinksCall` dans `src/lib/dataforseo/client.ts`). Ni relance automatique (H3), ni bouton « Relancer » au journal.
 */
export const MARQUEUR_NON_RELANCABLE = "Inutile de relancer";
export const echecNonRelancable = (message: string | null | undefined): boolean =>
  typeof message === "string" && message.includes(MARQUEUR_NON_RELANCABLE);

export const CENTRE_STATUTS = ["JAMAIS", "EN_FILE", "EN_COURS", "OK", "ECHEC", "INDISPONIBLE"] as const;
export type CentreStatut = (typeof CENTRE_STATUTS)[number];

/** État d'une action pour un site. Les dates sont des chaînes ISO 8601. */
export interface CentreActionEtat {
  siteId: string;
  actionId: CentreActionId;
  statut: CentreStatut;
  /** Dernier lancement (quel que soit son résultat). */
  derniereExecution?: string;
  /** Dernier lancement réussi. */
  dernierSucces?: string;
  /** Résumé lisible du dernier résultat (ou de l'erreur). */
  message?: string;
  /** Pour `INDISPONIBLE` : pourquoi l'action ne peut pas partir (ex. « aucun site Umami lié »). */
  raisonIndisponible?: string;
  /** Identifiant du run de la rubrique (audit, relevé, rapport...), pour le suivi. */
  refId?: string;
  /** Lien vers la page de suivi (rubrique) quand il existe. */
  lienSuivi?: string;
}

export const CENTRE_DECLENCHEURS = ["MANUEL", "AUTO", "RELANCE"] as const;
export type CentreDeclencheur = (typeof CENTRE_DECLENCHEURS)[number];

/** Déclencheurs que le client peut demander ; `AUTO` est réservé au tick du serveur. */
export const CENTRE_DECLENCHEURS_CLIENT = ["MANUEL", "RELANCE"] as const;
export type CentreDeclencheurClient = (typeof CENTRE_DECLENCHEURS_CLIENT)[number];

/** Nombre maximal de sites par lancement. */
export const CENTRE_MAX_SITES = 200;

/** Entrée de `lancerAction`. */
export interface CentreLancementEntree {
  actionId: CentreActionId;
  /** 1 à `CENTRE_MAX_SITES` sites. */
  siteIds: string[];
  /** Plafond en dollars accepté par l'utilisateur (actions payantes). Un devis supérieur refuse le lancement (`PLAFOND`). */
  maxCostUsd?: number;
  declencheur: CentreDeclencheur;
}

export const CENTRE_CODES_ERREUR = ["DEVIS_REQUIS", "PLAFOND", "DEJA_EN_COURS", "INDISPONIBLE", "ERREUR"] as const;
export type CentreCodeErreur = (typeof CENTRE_CODES_ERREUR)[number];

/** Devis d'une action pour un site. */
export interface CentreDevis {
  siteId: string;
  actionId: CentreActionId;
  /** Faux si l'action est gratuite ou n'a pas besoin de devis. */
  requis: boolean;
  /** Coût estimé en dollars ; `null` si non estimable. */
  coutUsd: number | null;
  /** Texte lisible : ce que le devis couvre (ex. « 10 mots-clés, mobile »). */
  detail?: string;
  /** Faux si l'action ne peut pas être lancée pour ce site (voir `raison`). */
  disponible: boolean;
  raison?: string;
}

/** Résultat d'un lancement pour UN site (un élément par site demandé, dans l'ordre de `siteIds`). */
export interface CentreLancementResultat {
  siteId: string;
  actionId: CentreActionId;
  ok: boolean;
  statut: CentreStatut;
  /** Identifiant du run démarré dans la rubrique. */
  refId?: string;
  message?: string;
  /** Présent quand le refus vient d'un devis (`DEVIS_REQUIS`, `PLAFOND`). */
  devis?: { coutUsd: number | null };
  /** Présent quand `ok` est faux. */
  code?: CentreCodeErreur;
}

export const CENTRE_STATUTS_EXECUTION = ["EN_FILE", "EN_COURS", "OK", "ECHEC"] as const;
export type CentreStatutExecution = (typeof CENTRE_STATUTS_EXECUTION)[number];

/** Une ligne du journal (`SeoCentreExecution`). Dates ISO. */
export interface CentreExecutionDto {
  id: string;
  siteId: string;
  actionId: string;
  trigger: CentreDeclencheur;
  status: CentreStatutExecution;
  refId: string | null;
  costUsd: number | null;
  message: string | null;
  attempt: number;
  startedAt: string;
  finishedAt: string | null;
}

/** `siteId` de la règle par défaut qui s'applique à tous les sites (valeur stockée dans `SeoCentreRegle.siteId`). */
export const CENTRE_SITE_GLOBAL = "*";

/** Règle d'automatisation d'une action. `siteId` nul = tous les sites (stocké `"*"`). Dates ISO. */
export interface CentreRegleAuto {
  siteId: string | null;
  actionId: CentreActionId;
  active: boolean;
  intervalleHeures: number;
  maxCostUsd?: number;
  relanceAuto: boolean;
  maxRelances: number;
  prochaineExecution: string | null;
  derniereExecution: string | null;
  echecsConsecutifs: number;
}

/** Entrée de `enregistrerRegle` : les champs d'état (prochaine exécution, échecs) sont gérés par le serveur. */
export type CentreRegleEntree = Pick<CentreRegleAuto, "siteId" | "actionId" | "active" | "intervalleHeures" | "relanceAuto" | "maxRelances"> & {
  maxCostUsd?: number | null;
};

/** Réponse de `GET .../centre/etat`. */
export interface CentreEtatReponse {
  etats: CentreActionEtat[];
}

/** Réponse de `GET .../centre/actions`. */
export interface CentreActionsReponse {
  actions: CentreActionDto[];
}

/** Réponse de `POST .../centre/lancer`. */
export interface CentreLancerReponse {
  resultats: CentreLancementResultat[];
}

/** Réponse de `GET .../centre/regles`. */
export interface CentreReglesReponse {
  regles: CentreRegleAuto[];
}

/** Réponse de `GET .../centre/journal`. */
export interface CentreJournalReponse {
  executions: CentreExecutionDto[];
}
