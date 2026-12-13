/**
 * Logique pure des appels d'outils affichés dans le fil : état de la carte de confirmation, ligne discrète d'un appel,
 * texte du coût estimé. Aucun React. La date courante est un paramètre (`maintenant`) pour des tests stables.
 */
import { LIBELLES, NBSP } from "./chat-libelles";
import { appelExpire, RESUME_APPEL_INTERROMPU } from "./chat-etat-logic";
import { formatCoutChat } from "./chat-formats";
import type { AppelAffiche } from "./chat-types";

export type EtatCarte = "attente" | "execution" | "refus_en_cours" | "interrompue" | "reussie" | "echouee" | "refusee" | "expiree";

export type StatutVisuelAppel = "en_cours" | "reussi" | "echoue" | "interrompu" | "attente";

export interface LigneAppel {
  icone: "lecture" | "ecriture";
  statutVisuel: StatutVisuelAppel;
  /** Résumé court affiché sur la ligne. */
  texte: string;
}

/** Textes propres à ce module (absents de `LIBELLES`). */
export const TEXTES_APPEL = {
  interrompu: "Interrompu",
  attente: "En attente",
  refuse: "Refusé",
  expire: "Expiré",
  confirmationEchecDefaut: "L'action n'a pas pu être exécutée.",
  actualiser: "Actualiser",
  patienterFlux: "Une réponse est en cours\u00a0: patientez avant de confirmer.",
} as const;

/**
 * État de la carte de confirmation pour un appel. `suiviActif` (vrai par défaut) : un flux suit cette carte. Faux, une carte
 * en exécution (CONFIRME / EN_COURS, ou action en cours) est « interrompue » : jamais d'« Exécution en cours… » éternelle.
 */
export function etatCarte(appel: AppelAffiche, maintenant: Date, options: { suiviActif?: boolean } = {}): EtatCarte {
  const suiviActif = options.suiviActif ?? true;
  switch (appel.statut) {
    case "EXPIRE":
      return "expiree";
    case "A_CONFIRMER":
      if (appel.action === "confirmation") return suiviActif ? "execution" : "interrompue";
      if (appel.action === "refus") return suiviActif ? "refus_en_cours" : "interrompue";
      return appelExpire(appel, maintenant) ? "expiree" : "attente";
    case "CONFIRME":
    case "EN_COURS":
      return suiviActif ? "execution" : "interrompue";
    case "REUSSI":
      return "reussie";
    case "ECHOUE":
      return "echouee";
    case "REFUSE":
      return "refusee";
  }
}

export function libelleEtatCarte(etat: EtatCarte): string {
  switch (etat) {
    case "attente":
      return LIBELLES.confirmationAttente;
    case "execution":
      return LIBELLES.confirmationEnCours;
    case "refus_en_cours":
      return LIBELLES.refusEnCours;
    case "interrompue":
      return RESUME_APPEL_INTERROMPU;
    case "reussie":
      return LIBELLES.confirmationReussie;
    case "echouee":
      return LIBELLES.confirmationEchouee;
    case "refusee":
      return LIBELLES.confirmationRefusee;
    case "expiree":
      return LIBELLES.confirmationExpiree;
  }
}

/** Libellé textuel d'un statut visuel (jamais la couleur seule). */
export function libelleStatutVisuel(statut: StatutVisuelAppel): string {
  switch (statut) {
    case "en_cours":
      return LIBELLES.appelEnCours;
    case "reussi":
      return LIBELLES.appelReussi;
    case "echoue":
      return LIBELLES.appelEchoue;
    case "interrompu":
      return TEXTES_APPEL.interrompu;
    case "attente":
      return TEXTES_APPEL.attente;
  }
}

export function libelleGenre(genre: AppelAffiche["genre"]): string {
  return genre === "ECRITURE" ? LIBELLES.appelEcriture : LIBELLES.appelLecture;
}

function premiereLigne(texte: string): string {
  return texte.trim().split(/\r?\n/)[0]?.trim() ?? "";
}

/**
 * Ligne d'un appel. « En cours » seulement si le message est celui du flux en cours (`enFlux`) : un appel resté
 * CONFIRME / EN_COURS dans un message qui ne coule plus est « interrompu » (le suivi a été perdu).
 */
export function lignePourAppel(appel: AppelAffiche, options: { enFlux: boolean }): LigneAppel {
  const icone = appel.genre === "ECRITURE" ? "ecriture" : "lecture";
  const resume = premiereLigne(appel.resume);
  switch (appel.statut) {
    case "A_CONFIRMER":
      return { icone, statutVisuel: "attente", texte: LIBELLES.confirmationAttente };
    case "CONFIRME":
    case "EN_COURS":
      return options.enFlux
        ? { icone, statutVisuel: "en_cours", texte: resume || LIBELLES.appelEnCours }
        : { icone, statutVisuel: "interrompu", texte: resume || RESUME_APPEL_INTERROMPU };
    case "REUSSI":
      return { icone, statutVisuel: "reussi", texte: resume || LIBELLES.appelReussi };
    case "ECHOUE":
      return {
        icone,
        statutVisuel: "echoue",
        texte: premiereLigne(appel.erreurMessage ?? "") || resume || LIBELLES.appelEchoue,
      };
    case "REFUSE":
      return { icone, statutVisuel: "interrompu", texte: LIBELLES.confirmationRefusee };
    case "EXPIRE":
      return { icone, statutVisuel: "interrompu", texte: LIBELLES.confirmationExpiree };
  }
}

/** « Coût estimé : 0,42 $ », ou la mention de coût non estimé si l'estimation est absente. */
export function coutEstimeTexte(appel: AppelAffiche): string {
  if (appel.coutEstimeUsd === null) return LIBELLES.confirmationCoutNonEstime;
  return `${LIBELLES.confirmationCout}${NBSP}: ${formatCoutChat(appel.coutEstimeUsd)}`;
}

/** Les boutons Confirmer / Refuser sont actifs : appel à confirmer, aucune action en cours, demande non expirée. */
export function peutAgir(appel: AppelAffiche, maintenant: Date = new Date()): boolean {
  return appel.statut === "A_CONFIRMER" && appel.action === "aucune" && !appelExpire(appel, maintenant);
}
