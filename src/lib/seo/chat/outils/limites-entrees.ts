/**
 * Taille maximale des ENTRÉES d'un appel d'outil, en caractères de JSON. Par défaut `CHAT_LIMITS.toolInputMaxChars` (16 000) ;
 * les outils qui reçoivent un document entier (texte rédigé par le modèle) ont une limite plus large, listée ICI et nulle part
 * ailleurs : le contrat (analyse des arguments) et le store (enregistrement) lisent la même table.
 * Fichier pur : aucun import d'outil, utilisable par le store sans cycle.
 */
import { CHAT_LIMITS } from "../types";

/** 60 000 caractères de JSON ≈ 9 000 mots : un long article. Plus long : le modèle écrit le document en plusieurs appels (créer puis modifier). */
export const ENTREES_DOCUMENT_MAX_CHARS = 60_000;

const LIMITES: Readonly<Record<string, number>> = Object.freeze({
  creer_document: ENTREES_DOCUMENT_MAX_CHARS,
  modifier_document: ENTREES_DOCUMENT_MAX_CHARS,
});

export function limiteEntrees(nomOutil: string): number {
  return Object.hasOwn(LIMITES, nomOutil) ? LIMITES[nomOutil] : CHAT_LIMITS.toolInputMaxChars;
}
