/**
 * Outils de langue française pour le regroupement des mots-clés : mots vides, normalisation, racine légère.
 * Module pur (aucun import serveur) : utilisable côté navigateur comme côté serveur, résultat déterministe.
 *
 * La racine n'est PAS un vrai lemme : c'est une clé de comparaison prudente, volontairement peu agressive.
 * Règles appliquées dans l'ordre, sur le mot en minuscules et sans accents (un mot de moins de 4 lettres,
 * un mot contenant autre chose que des lettres, ou un mot de la liste d'exceptions reste intact) :
 *  1. pluriels : -eaux → -eau, -aux → -al, -eux/-oux → sans le x ; -s retiré sauf après s, u, i ou y
 *     (« bois », « pays », « cours ») ; le x des autres mots (« prix », « voix ») n'est jamais retiré ;
 *  2. un seul des suffixes suivants, par ordre de priorité : -trice → -teur, -euse → -eur, -ive → -if,
 *     -ation → -at, -ement retiré (si au moins 4 lettres restent), -er retiré (mots de 6 lettres au moins,
 *     hors -ier), sinon -e final retiré (avec réduction de nn, ll, tt : « ville » → « vil »).
 */

/** Retire les accents et les cédilles (« œ » → « oe », « æ » → « ae »). */
export function foldAccents(text: string): string {
  return text
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "OE")
    .replace(/æ/g, "ae")
    .replace(/Æ/g, "AE")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/**
 * Mots vides courants (articles, prépositions, pronoms, conjonctions…). Les apostrophes sont des séparateurs :
 * « l'assurance » donne « l » puis « assurance », d'où les lettres seules (l, d, j, m, n, s, t, c, qu).
 */
export const FRENCH_STOPWORDS: ReadonlySet<string> = new Set([
  "le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "au", "aux", "à", "a",
  "et", "ou", "ni", "mais", "or", "donc", "car", "en", "y", "dans", "sur", "sous", "par", "pour", "avec", "sans",
  "chez", "entre", "vers", "avant", "après", "pendant", "depuis", "contre", "comme", "selon", "dès",
  "ce", "cet", "cette", "ces", "c", "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses",
  "notre", "nos", "votre", "vos", "leur", "leurs",
  "je", "j", "tu", "il", "elle", "on", "nous", "vous", "ils", "elles", "me", "m", "te", "t", "se", "s", "moi", "toi", "lui",
  "que", "qu", "qui", "quoi", "dont", "où", "ne", "n", "pas", "est", "sont", "être", "avoir", "ont", "très", "tout", "tous", "toute", "toutes",
]);

const STOPWORDS_FOLDED: ReadonlySet<string> = new Set([...FRENCH_STOPWORDS].map((word) => foldAccents(word)));

/** Vrai si le mot (accents indifférents) est un mot vide. */
export function isFrenchStopword(token: string): boolean {
  return STOPWORDS_FOLDED.has(foldAccents(token.toLowerCase()));
}

/**
 * Découpe un mot-clé en mots : minuscules, apostrophes (' ’ ‘ `) et traits d'union = séparateurs, ponctuation retirée.
 * Les accents sont conservés (forme d'affichage) ; les mots vides ne sont PAS retirés ici (voir `contentStems`).
 */
export function tokenizeKeyword(keyword: string): string[] {
  return keyword
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((token) => token.length > 0);
}

/** Mots laissés tels quels : le moteur ne doit pas les mutiler. */
const STEM_EXCEPTIONS: ReadonlySet<string> = new Set([
  "prix", "voix", "choix", "bois", "pays", "mois", "fois", "temps", "corps", "cours", "deux", "trois", "mieux",
  "nez", "riz", "gaz", "sous", "plus", "tous", "dans", "avec", "sans", "pour",
]);

const stemCache = new Map<string, string>();
const STEM_CACHE_LIMIT = 50_000;

function computeStem(input: string): string {
  const word = foldAccents(input.toLowerCase());
  if (word.length < 4 || !/^[a-z]+$/.test(word) || STEM_EXCEPTIONS.has(word)) return word;
  let s = word;

  // 1. Pluriels.
  if (s.endsWith("eaux")) s = s.slice(0, -1);
  else if (s.endsWith("aux") && s.length > 4) s = `${s.slice(0, -3)}al`;
  else if (/(eu|ou)x$/.test(s)) s = s.slice(0, -1);
  else if (s.endsWith("s") && !/(ss|us|is|ys)$/.test(s)) s = s.slice(0, -1);
  if (s.length < 4) return s;

  // 2. Féminins et dérivations courantes (une seule règle).
  if (s.endsWith("trice") && s.length >= 7) return `${s.slice(0, -5)}teur`;
  if (s.endsWith("euse") && s.length >= 6) return `${s.slice(0, -4)}eur`;
  if (s.endsWith("ive") && s.length >= 5) return `${s.slice(0, -3)}if`;
  if (s.endsWith("ation") && s.length >= 8) return `${s.slice(0, -5)}at`;
  if (s.endsWith("ement") && s.length - 5 >= 4) return s.slice(0, -5);
  if (s.endsWith("er") && !s.endsWith("ier") && s.length >= 6) return s.slice(0, -2);
  if (s.endsWith("e")) {
    s = s.slice(0, -1);
    if (/(nn|ll|tt)$/.test(s)) s = s.slice(0, -1);
  }
  return s;
}

/** Racine légère d'un mot français (voir les règles en tête de fichier) ; sans accents, en minuscules. */
export function stemFrench(word: string): string {
  const cached = stemCache.get(word);
  if (cached !== undefined) return cached;
  const stem = computeStem(word);
  if (stemCache.size >= STEM_CACHE_LIMIT) stemCache.clear();
  stemCache.set(word, stem);
  return stem;
}

/** Racines des mots non vides d'un mot-clé, sans doublon, dans l'ordre d'apparition. */
export function contentStems(keyword: string): string[] {
  const seen = new Set<string>();
  const stems: string[] = [];
  for (const token of tokenizeKeyword(keyword)) {
    if (isFrenchStopword(token)) continue;
    const stem = stemFrench(token);
    if (stem && !seen.has(stem)) {
      seen.add(stem);
      stems.push(stem);
    }
  }
  return stems;
}
