/**
 * Outils de texte français : mots vides, normalisation, découpage en mots, radical léger.
 *
 * Fichier pur (aucun import serveur, aucune dépendance) : déterministe, utilisable côté navigateur comme côté serveur.
 * Les heuristiques sont volontairement simples et stables : elles servent à comparer des textes entre eux
 * (termes d'un brief), pas à faire de la linguistique. Phrases, syllabes et lisibilité : voir `scoring/`.
 */

/* -------------------------------------------------------------------------- */
/* Normalisation                                                               */
/* -------------------------------------------------------------------------- */

/** Mot comparable : minuscules, sans accents, apostrophes typographiques ramenées à « ' », « œ » et « æ » développés. */
export function normalizeToken(word: string): string {
  return (word ?? "")
    .toLowerCase()
    .replace(/[’ʼ`´‘]/g, "'")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

/* -------------------------------------------------------------------------- */
/* Mots vides                                                                  */
/* -------------------------------------------------------------------------- */

const STOPWORDS_SOURCE = `
a à â ah ai aie aient aies ainsi ait alors afin après apres as assez au aucun aucune auparavant auprès aussi autant autre autres aux
avaient avais avait avant avec avez aviez avions avoir avons ayant ayez ayons
beaucoup bien bientôt
c ça ca car ce ceci cela celle celles celui cependant certain certaine certaines certains ces cet cette ceux chaque chacun chacune chez ci comme comment contre
d dans de dedans dehors donc déjà deja delà demain depuis derrière des dès desormais désormais dessous dessus devant devoir doit doivent dois dont dos du durant
elle elles en encore enfin ensuite entre envers environ es est et étaient étais était étant etc été êtes étiez étions être eu eue eues eurent eus eusse eut eux
fait faire fais faisaient faisait faisons font fût fut
guère
hormis hors
ici il ils
j je jamais jusqu jusque
l la là le les leur leurs lors lorsque lorsqu
m ma mais malgré me même mêmes mes moi moins mon
n ne ni non nos notre nôtre nous nul
on ont or ou où outre
par parce parfois parmi pas pendant peu peut peuvent peux plus plusieurs pour pourquoi pourtant pourrait pouvoir premier puis puisque puisqu
qu quand quasi que quel quelle quelles quelque quelques quels qui quoi quoique quoiqu
sa sans sauf se selon sera serai seraient serais serait seras serez seriez serions serons seront ses si sinon soi soient sois soit sommes son sont sous souvent soyez soyons suis sur surtout
t ta tandis tant te tel telle telles tels tes toi ton tous tout toute toutes très tres trop tu
un une unes uns
va vais vas vers via voici voilà voila vont vos votre vôtre vous voulez veut veulent veux
y
est-à-dire peut-être
`;

/**
 * Mots vides français (articles, pronoms, prépositions, conjonctions, auxiliaires et verbes très courants, mots de liaison),
 * sous leur forme normalisée (voir `normalizeToken`). Les parties d'élision (« l' », « d' », « qu' »…) y figurent aussi.
 */
export const FRENCH_STOPWORDS: ReadonlySet<string> = new Set(
  STOPWORDS_SOURCE.split(/\s+/)
    .filter(Boolean)
    .map((w) => normalizeToken(w)),
);

/** Vrai si le mot (normalisé ou non) est un mot vide. */
export function isStopword(word: string): boolean {
  return FRENCH_STOPWORDS.has(normalizeToken(word));
}

/* -------------------------------------------------------------------------- */
/* Mots                                                                        */
/* -------------------------------------------------------------------------- */

const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’ʼ`´-][\p{L}\p{N}]+)*/gu;

/** Débuts de mots élidés : « l'homme », « qu'il », « jusqu'à ». */
const ELISION_PREFIXES = new Set(["l", "d", "j", "n", "m", "t", "s", "c", "qu", "jusqu", "lorsqu", "puisqu", "quoiqu", "presqu"]);

/** Inversions après un verbe : « a-t-il », « peut-on », « dis-moi ». */
const INVERSION_SUFFIX = /-(?:t-)?(?:il|ils|elle|elles|on|nous|vous|je|tu|ce|moi|toi|lui|les|le|la|y|en)$/;

export interface WordToken {
  /** Forme écrite en minuscules, accents conservés, sans la partie élidée (« l'homme » donne « homme »). */
  surface: string;
  /** Forme normalisée (voir `normalizeToken`). */
  norm: string;
  /** Radical léger (voir `lightStem`). */
  stem: string;
  /** Vrai pour un mot vide. */
  stop: boolean;
  /** Vrai pour un nombre seul. */
  number: boolean;
  /** Vrai pour une partie élidée (« l' » de « l'homme ») : elle se recolle au mot suivant. */
  elision: boolean;
}

function makeToken(surface: string, elision: boolean): WordToken {
  const norm = normalizeToken(surface);
  return {
    surface,
    norm,
    stem: lightStem(norm),
    stop: elision || FRENCH_STOPWORDS.has(norm),
    number: /^\d+$/.test(norm),
    elision,
  };
}

/**
 * Mots d'un texte dans l'ordre, mots vides compris. Une élision donne deux jetons (« l' » marqué `elision`, puis « homme »).
 * Les mots à trait d'union (« e-commerce », « peut-être ») restent entiers.
 */
export function wordTokens(text: string): WordToken[] {
  const out: WordToken[] = [];
  if (!text) return out;
  for (const match of text.matchAll(WORD_PATTERN)) {
    let word = match[0].toLowerCase().replace(/[’ʼ`´]/g, "'");
    if (word.includes("-")) {
      // Seulement si le début est un mot vide ou une forme en « -t- » : « rendez-vous » reste entier.
      const stripped = word.replace(INVERSION_SUFFIX, "");
      if (stripped && stripped !== word && (word.includes("-t-") || FRENCH_STOPWORDS.has(normalizeToken(stripped)))) word = stripped;
    }
    const apostrophe = word.indexOf("'");
    if (apostrophe > 0 && normalizeToken(word) !== "aujourd'hui") {
      const head = word.slice(0, apostrophe);
      const tail = word.slice(apostrophe + 1);
      if (ELISION_PREFIXES.has(normalizeToken(head)) && tail) {
        out.push(makeToken(head, true));
        word = tail;
      } else if (tail) {
        // Apostrophe d'un autre type (« o'neil ») : le mot reste entier, sans apostrophe.
        word = `${head}${tail}`;
      }
    }
    // Un mot qui contient encore une apostrophe (« aujourd'hui », « l'aujourd'hui ») reste tel quel.
    out.push(makeToken(word, false));
  }
  return out;
}

/**
 * Mots utiles d'un texte : normalisés, sans mots vides, sans nombres seuls ni lettres isolées.
 * « l'homme » donne « homme ».
 */
export function tokenize(text: string): string[] {
  return wordTokens(text)
    .filter((t) => !t.stop && !t.number && t.norm.length > 1)
    .map((t) => t.norm);
}

/* -------------------------------------------------------------------------- */
/* Radical léger                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Radical très léger et déterministe : réunit pluriels et féminins courants (« animaux » et « animal », « chanteuse » et « chanteur »,
 * « actives » et « actif »). Ce n'est pas un vrai racinisateur : deux mots différents peuvent partager un radical, et inversement.
 */
export function lightStem(token: string): string {
  let w = normalizeToken(token);
  if (w.length <= 3 || !/^[a-z]+$/.test(w)) return w;

  // Pluriels en -x et -aux.
  if (w.endsWith("eaux")) w = w.slice(0, -1);
  else if (w.endsWith("aux") && w.length > 4) w = `${w.slice(0, -3)}al`;
  else if ((w.endsWith("eux") && w.length > 5) || w.endsWith("oux")) w = w.slice(0, -1);
  // Pluriel en -s (sauf « ss »).
  else if (w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);

  const afterPlural = w;

  // Féminins courants.
  if (w.endsWith("euse")) w = `${w.slice(0, -4)}eur`;
  else if (w.endsWith("trice")) w = `${w.slice(0, -5)}teur`;
  else if (w.endsWith("ive")) w = `${w.slice(0, -3)}if`;
  else if (w.endsWith("ienne")) w = `${w.slice(0, -5)}ien`;
  else if (w.endsWith("onne")) w = `${w.slice(0, -4)}on`;
  else if (w.endsWith("ee") && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith("e") && w.length > 4) w = w.slice(0, -1);

  return w.length >= 3 ? w : afterPlural;
}
