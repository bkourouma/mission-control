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
function splitPieces(input: string, literalFrom = Infinity, parens = false): Piece[] {
  const pieces: Piece[] = [];
  let current = "";
  let closer: string | null = null; // caractère attendu pour sortir du groupe en cours (« " », « > » ou « ) »)
  let openedAt = -1;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (closer) {
      if (ch === closer) closer = null;
    } else if (i < literalFrom && (ch === '"' || ch === "<" || (parens && ch === "("))) {
      closer = ch === '"' ? '"' : ch === "<" ? ">" : ")";
      openedAt = i;
    } else if (ch === "," || ch === ";" || ch === "\n") {
      pieces.push({ text: current.trim(), sep: ch });
      current = "";
      continue;
    }
    current += ch;
  }
  if (closer) return splitPieces(input, openedAt, parens);
  pieces.push({ text: current.trim(), sep: null });
  return pieces;
}

/**
 * Les destinataires d'une saisie libre, un par morceau (découpe : voir `splitPieces`), base de `parseRecipients`.
 * `unparsedRecipients` part de la même découpe, avec des règles de rattachement plus larges. En plus, un morceau sans adresse suivi d'une VIRGULE puis d'un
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

/** Un morceau qui porte un nom en plus de son adresse (« Jean j@x.fr », « Jr. <j@x.fr> »), pas une adresse nue. */
function hasName(piece: string): boolean {
  return piece.replace(new RegExp(ADDRESS.source, "g"), "").replace(/[<>()"'\s]/g, "") !== "";
}

/**
 * Morceaux de la saisie qui ne contiennent aucune adresse : « a@x.com, pas-une-adresse » → ["pas-une-adresse"].
 * Sert à prévenir l'utilisateur au lieu d'ignorer en silence un destinataire mal saisi (il croirait l'avoir mis
 * en copie). N'est PAS une erreur, parce que `parseRecipients` en tire bien l'adresse voulue :
 * - un nom entre guillemets, chevrons ou parenthèses (commentaire RFC 5322) : « "Dupont, Jean" <j@x.fr> »,
 *   « j@x.fr (Dupont, Jean) » ;
 * - une SUITE de fragments sans adresse séparés par des virgules, rattachée au morceau avec adresse qui la suit
 *   quand celui-ci porte aussi un nom (« Dupont, Jean j@x.fr », « Dupont, Jean, Jr. <j@x.fr> »), ou, après un
 *   retour à la ligne, quand il commence par un chevron (« Dupont, Jean⏎<j@x.fr> »).
 * Restent signalés : un fragment en fin de saisie (« a@x.fr, kadi »), suivi d'un point-virgule
 * (« oubli ; Bob <b@y.fr> »), d'un retour à la ligne puis d'un autre nom, ou d'une adresse nue (« kadi, b@y.fr »).
 * L'extraction (`parseRecipients`, `splitRecipients`) n'est pas concernée par ces règles.
 */
export function unparsedRecipients(input: string): string[] {
  const pieces = splitPieces(input, Infinity, true).filter((p) => p.text);
  const bad: string[] = [];
  let run: Piece[] = []; // fragments sans adresse en attente, reliés entre eux par des virgules
  for (const piece of pieces) {
    if (!hasAddress(piece.text)) {
      if (run.length && run[run.length - 1].sep !== ",") {
        bad.push(...run.map((p) => p.text));
        run = [];
      }
      run.push(piece);
      continue;
    }
    if (run.length) {
      const link = run[run.length - 1].sep;
      const attached = (link === "," && hasName(piece.text)) || (link === "\n" && piece.text.startsWith("<"));
      if (!attached) bad.push(...run.map((p) => p.text));
      run = [];
    }
  }
  bad.push(...run.map((p) => p.text));
  return bad;
}
