/**
 * Nettoyage du texte extrait d'un fichier joint avant stockage : le texte est une DONNÉE NON FIABLE et peut contenir ce que
 * personne ne doit voir remonter vers le modèle.
 * 1. caractères de contrôle, marques de direction et espaces insécables bizarres retirés ; fins de ligne normalisées ;
 * 2. secrets (clés, jetons, mots de passe) masqués avec le masquage du chat ;
 * 3. adresses e-mail remplacées par un repère (« aucun e-mail dans les fichiers lus »).
 * Le contenu d'un CRM ne peut pas être reconnu automatiquement : seuls ces deux motifs sont retirés (voir la note de déploiement).
 */
import { masquerTexte } from "../masquage";

const CONTROLES = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
export const REPERE_EMAIL = "[e-mail masqué]";

export interface TexteNettoye {
  texte: string;
  secretsMasques: boolean;
  emailsMasques: number;
}

export function nettoyerTexteExtrait(brut: string): TexteNettoye {
  const normalise = brut.replace(/\r\n?/g, "\n").replace(CONTROLES, "").replace(/\n{4,}/g, "\n\n\n");
  const sansSecrets = masquerTexte(normalise);
  let emails = 0;
  const texte = sansSecrets.replace(EMAIL, () => {
    emails += 1;
    return REPERE_EMAIL;
  });
  return { texte, secretsMasques: sansSecrets !== normalise, emailsMasques: emails };
}
