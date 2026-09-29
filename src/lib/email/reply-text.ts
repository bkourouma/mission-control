/** Textes de réponse : fonctions pures, utilisables côté navigateur ET côté serveur (aucune dépendance). */

/** « Re: objet » sans empiler les « Re: Re: ». Reconnaît aussi « RE: » et « Réf : ». */
export function replySubject(subject: string): string {
  const s = subject.trim() || "(sans objet)";
  return /^(re|ré|réf|ref)\s*:/i.test(s) ? s : `Re: ${s}`;
}

/** Séparateur usuel entre un message et sa signature (que les lecteurs de mail savent replier). */
export const SIGNATURE_DELIMITER = "\n-- \n";

/** Ajoute la signature sous le texte, précédée du séparateur « -- ». Sans signature, le texte est inchangé. */
export function withSignature(text: string, signature: string | null | undefined): string {
  const sig = signature?.replace(/\r\n?/g, "\n").trim();
  return sig ? `${text.replace(/\s+$/, "")}\n${SIGNATURE_DELIMITER}${sig}` : text;
}

/** La partie écrite par l'utilisateur, sans la signature (sert à refuser l'envoi d'un message vide). */
export function bodyWithoutSignature(text: string): string {
  return text.replace(/\r\n?/g, "\n").split(SIGNATURE_DELIMITER)[0].trim();
}

/** Extrait les adresses d'une saisie libre : « a@x.com, Nom <b@y.fr>; c@z.org ». */
export function parseRecipients(input: string): string[] {
  return [...new Set([...input.matchAll(/[^\s<>,;"']+@[^\s<>,;"']+/g)].map((m) => m[0].toLowerCase().replace(/[.)]+$/, "")))];
}
