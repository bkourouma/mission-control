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

/** Une adresse dans un morceau de saisie (les guillemets, chevrons et séparateurs n'en font jamais partie). */
const ADDRESS = /[^\s<>,;"']+@[^\s<>,;"']+/g;

/** Un morceau « Nom <adresse> » : un nom non vide suivi d'une adresse entre chevrons. */
const NAMED_ADDRESS = /^[^<]*\S[^<]*<[^>]*@[^>]*>\s*$/;

type Piece = { text: string; sep: string | null };

/**
 * Découpe sur virgule, point-virgule ou retour à la ligne, SAUF entre guillemets ou entre chevrons :
 * « "Dupont, Jean" <j@x.fr> » reste un seul morceau. Un guillemet ou un chevron jamais refermé est traité
 * comme un caractère ordinaire (on redécoupe à partir de lui), pour ne pas avaler la suite de la saisie.
 */
function splitPieces(input: string, literalFrom = Infinity): Piece[] {
  const pieces: Piece[] = [];
  let current = "";
  let closer: string | null = null; // caractère attendu pour sortir du groupe en cours (« " » ou « > »)
  let openedAt = -1;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (closer) {
      if (ch === closer) closer = null;
    } else if (i < literalFrom && (ch === '"' || ch === "<")) {
      closer = ch === '"' ? '"' : ">";
      openedAt = i;
    } else if (ch === "," || ch === ";" || ch === "\n") {
      pieces.push({ text: current.trim(), sep: ch });
      current = "";
      continue;
    }
    current += ch;
  }
  if (closer) return splitPieces(input, openedAt);
  pieces.push({ text: current.trim(), sep: null });
  return pieces;
}

/**
 * Les destinataires d'une saisie libre, un par morceau. Règles de découpe communes à `parseRecipients` et
 * `unparsedRecipients` : voir `splitPieces`. En plus, un morceau sans adresse suivi d'une VIRGULE puis d'un
 * « Nom <adresse> » est le début du nom à la Outlook (« Dupont, Jean <j@x.fr> ») : les deux sont recollés.
 * Après un point-virgule ou un retour à la ligne, rien n'est recollé (« oubli ; Bob <b@y.fr> » reste une erreur).
 */
export function splitRecipients(input: string): string[] {
  const pieces = splitPieces(input).filter((p) => p.text);
  const out: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const { text, sep } = pieces[i];
    const next = pieces[i + 1];
    if (!hasAddress(text) && sep === "," && next && NAMED_ADDRESS.test(next.text)) {
      out.push(`${text}, ${next.text}`);
      i++;
    } else {
      out.push(text);
    }
  }
  return out;
}

function hasAddress(piece: string): boolean {
  return new RegExp(ADDRESS.source).test(piece);
}

/** Extrait les adresses d'une saisie libre : « a@x.com, Nom <b@y.fr>; c@z.org ». */
export function parseRecipients(input: string): string[] {
  const found = splitRecipients(input).flatMap((piece) => [...piece.matchAll(ADDRESS)].map((m) => m[0]));
  return [...new Set(found.map((a) => a.toLowerCase().replace(/[.)]+$/, "")))];
}

/**
 * Morceaux de la saisie (mêmes règles de découpe que `parseRecipients`) qui ne contiennent aucune adresse :
 * « a@x.com, pas-une-adresse » → ["pas-une-adresse"]. Sert à prévenir l'utilisateur au lieu d'ignorer en silence
 * un destinataire mal saisi (il croirait l'avoir mis en copie). Un nom contenant une virgule
 * (« "Dupont, Jean" <j@x.fr> », « Dupont, Jean <j@x.fr> ») n'est pas une erreur.
 */
export function unparsedRecipients(input: string): string[] {
  return splitRecipients(input).filter((piece) => !hasAddress(piece));
}
