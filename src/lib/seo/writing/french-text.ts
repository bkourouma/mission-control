/**
 * Outils de texte français : mots vides, normalisation, découpage en mots et en phrases, radical léger, comptage de syllabes.
 *
 * Fichier pur (aucun import serveur, aucune dépendance) : déterministe, utilisable côté navigateur comme côté serveur.
 * Les heuristiques sont volontairement simples et stables : elles servent à comparer des textes entre eux
 * (statistiques d'un brief, lisibilité), pas à faire de la linguistique.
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

/* -------------------------------------------------------------------------- */
/* Phrases                                                                     */
/* -------------------------------------------------------------------------- */

/** Abréviations (sans point, en minuscules) qui ne terminent pas une phrase. « etc. » en est volontairement absent. */
const ABBREVIATIONS = new Set([
  "m", "mm", "mme", "mmes", "mlle", "mlles", "dr", "drs", "pr", "prs", "st", "ste", "sts", "stes", "mgr", "cf", "env", "vol", "fig",
  "chap", "p", "pp", "ex", "av", "apr", "jc", "j.-c", "bd", "bld", "cie", "dép", "éd", "réf", "ph", "cdt", "capt", "pdt", "vs", "i.e",
  "e.g", "resp", "approx", "tél", "ibid", "paragr",
]);

const SENTENCE_END = /[.!?…]+(?:\s»)?["'»”’)\]]*(?=\s|$)/g;
const SENTENCE_START = /^[\p{Lu}\p{N}«"“'‘(\[—–-]/u;

/**
 * Découpe un texte en phrases. Les sauts de ligne séparent toujours deux phrases (titres, éléments de liste).
 * Ne coupent pas : les abréviations (« M. », « Mme », « Dr », « cf. »), les initiales, les nombres décimaux (« 3,5 » et « 3.5 »),
 * les points de suspension suivis d'une minuscule et les points d'un sigle (« p. ex. »).
 */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  if (!text) return out;
  for (const rawLine of text.split(/\r?\n+/)) {
    const line = rawLine.replace(/\s+/g, " ").trim();
    if (!line) continue;
    let start = 0;
    SENTENCE_END.lastIndex = 0;
    for (let m = SENTENCE_END.exec(line); m !== null; m = SENTENCE_END.exec(line)) {
      const end = m.index + m[0].length;
      const terminator = m[0].replace(/[^.!?…]+$/, "");
      if (end < line.length) {
        const next = line.slice(end).trimStart();
        if (!SENTENCE_START.test(next)) continue;
        if (terminator === ".") {
          const before = /([\p{L}\p{N}°.-]+)$/u.exec(line.slice(start, m.index));
          const last = before ? before[1].replace(/^[.-]+/, "") : "";
          const lower = last.toLowerCase();
          if (ABBREVIATIONS.has(lower) || ABBREVIATIONS.has(lower.replace(/\./g, ""))) continue;
          if (/^\p{Lu}$/u.test(last)) continue; // initiale : « Jean A. Dupont »
          if (/^(?:\p{L}\.)+\p{L}$/u.test(last)) continue; // sigle écrit avec des points : « p.ex. »
        }
      }
      const sentence = line.slice(start, end).trim();
      if (sentence) out.push(sentence);
      start = end;
    }
    const rest = line.slice(start).trim();
    if (rest) out.push(rest);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Syllabes                                                                    */
/* -------------------------------------------------------------------------- */

const VOWELS = "aeiouyàâäéèêëîïôöùûüœ";
const isVowel = (c: string | undefined): boolean => !!c && VOWELS.includes(c);
/** Voyelles qui ne se fondent pas avec une voyelle voisine (« créer », « poème », « naïf »). */
const SPLITTING_VOWELS = new Set(["é", "è", "ê", "ï", "ë", "ü", "ö"]);

/** Noms et adjectifs en « -ent » où « ent » se prononce (les verbes à la troisième personne du pluriel, eux, sont muets). */
const SOUNDED_ENT = new Set([
  "argent", "agent", "accident", "client", "content", "courant", "président", "president", "résident", "resident", "patient", "parent",
  "présent", "present", "absent", "urgent", "souvent", "vent", "lent", "cent", "dent", "gent", "exigent", "incident", "précédent",
  "precedent", "évident", "evident", "différent", "different", "excellent", "récent", "recent", "silent", "intelligent", "violent",
  "puissent", "talent", "serpent", "orient", "occident", "continent", "élément", "element", "document", "moment", "gouvernement",
  "dent", "tendent", "ardent", "prudent", "décent", "decent", "innocent", "diligent", "négligent", "negligent", "indigent",
]);

/** Syllabes d'une partie de mot sans trait d'union ni apostrophe. */
function syllablesOfPart(part: string): number {
  let w = part;
  // « ent » muet des verbes (« ils parlent ») : on retire « nt » et il reste un « e » final muet.
  if (
    w.length >= 6 &&
    w.endsWith("ent") &&
    !w.endsWith("ment") &&
    !SOUNDED_ENT.has(w) &&
    !isVowel(w[w.length - 4])
  ) {
    w = w.slice(0, -2);
  } else if (w.length > 3 && w.endsWith("es")) {
    w = w.slice(0, -1);
  }
  // « e » muet devant « ment » (« rapidement », « référencement »).
  if (w.length >= 7 && w.endsWith("ement") && !isVowel(w[w.length - 6])) w = `${w.slice(0, -5)}ment`;

  // Un « y » entre deux voyelles joue le rôle d'une consonne (« voyage », « payer »).
  const chars = Array.from(w);
  const isV = chars.map((c, i) => (c === "y" && isVowel(chars[i - 1]) && isVowel(chars[i + 1]) ? false : isVowel(c)));

  const groups: string[] = [];
  let current = "";
  for (let i = 0; i < chars.length; i++) {
    if (!isV[i]) {
      if (current) groups.push(current);
      current = "";
      continue;
    }
    const c = chars[i];
    const previous = current ? current[current.length - 1] : "";
    const splits =
      current !== "" &&
      (SPLITTING_VOWELS.has(c) || SPLITTING_VOWELS.has(previous) || (previous === "i" && c === "a"));
    if (splits) {
      groups.push(current);
      current = c;
    } else {
      current += c;
    }
  }
  if (current) groups.push(current);

  // « e » muet final (seul dans son groupe) : « table », « idée », « elle ».
  if (groups.length > 1 && groups[groups.length - 1] === "e" && w.endsWith("e")) groups.pop();
  return groups.length;
}

/**
 * Nombre de syllabes d'un mot français (heuristique) : groupes de voyelles, « e » muet final, « ent » muet des verbes, « ion » en une
 * syllabe, voyelles à tréma ou accentuées séparées de leur voisine, élisions (« l' », « qu' ») sans syllabe.
 * Un mot qui contient une lettre ou un chiffre compte au moins une syllabe ; un nombre seul compte pour une syllabe.
 */
export function countSyllables(word: string): number {
  const text = (word ?? "").toLowerCase().replace(/[’ʼ`´]/g, "'");
  if (!/[\p{L}\p{N}]/u.test(text)) return 0;
  if (/^\p{N}+$/u.test(text)) return 1;
  const rawParts = text.split(/(?<=')|-/);
  let total = 0;
  rawParts.forEach((raw, i) => {
    const part = raw.replace(/[^\p{L}]/gu, "");
    if (!part) return;
    // Partie élidée (« l' » de « l'homme ») : elle se fond dans le mot suivant.
    if (raw.endsWith("'") && ELISION_PREFIXES.has(normalizeToken(part)) && i < rawParts.length - 1) return;
    total += syllablesOfPart(part);
  });
  return Math.max(1, total);
}
