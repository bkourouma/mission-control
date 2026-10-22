/**
 * Comptage de syllabes d'un mot français, par heuristique (sans dictionnaire).
 *
 * Règle de base : une syllabe par groupe de voyelles (a e i o u y et leurs formes accentuées, œ, æ).
 * Ajustements :
 * - « e » muet final : le mot finit par un « e » précédé d'une consonne et compte plus d'un groupe : -1.
 * - Terminaison « es » muette (tables, idées) : même condition : -1.
 * - Terminaison « ent » de verbe (parlent) : mot de 5 lettres ou plus, plus d'un groupe, qui ne finit pas
 *   par « ment » (adverbes et noms prononcés : vraiment, gouvernement) : -1.
 * - « qu » et « gu » devant voyelle : le « u » ne compte pas (quand, aiguille).
 * - Hiatus : une voyelle accentuée « é è ê ë ï » qui suit une autre voyelle compte pour une syllabe (créé, naïf) ;
 *   un « y » entre deux voyelles ouvre une syllabe (voyage) ; « ia » / « io » en fin de mot comptent deux
 *   syllabes (radio, mania) ; « ie » final (plomberie) n'en compte qu'une, le « e » étant muet.
 * - Minimum une syllabe pour tout mot contenant une lettre ou un chiffre.
 * - Chiffres : 2 syllabes par tranche de 3 chiffres commencée, au moins 2 (« 2026 » vaut 4).
 * - Traits d'union et apostrophes : somme des fragments (peut-être = peut + être, l'été = l + été, « l » valant 0).
 * - Quelques exceptions courantes tabulées.
 *
 * Précision attendue : exacte sur les mots simples, à plus ou moins une syllabe sur les mots ambigus.
 */

const MEMO_LIMIT = 20_000;

/** Mots dont l'heuristique se trompe souvent ; valeurs en syllabes prononcées. */
const EXCEPTIONS: ReadonlyMap<string, number> = new Map([
  ["tout", 1], ["est", 1], ["et", 1], ["les", 1], ["des", 1], ["mes", 1], ["ses", 1], ["tes", 1], ["ces", 1],
  ["souvent", 2], ["argent", 2], ["parent", 2], ["agent", 2], ["talent", 2], ["client", 2], ["patient", 2],
  ["présent", 2], ["accident", 3], ["président", 3], ["évident", 3], ["différent", 3], ["moment", 2],
  ["être", 1], ["aient", 1], ["eux", 1], ["yeux", 1], ["fille", 1], ["famille", 2],
]);

const VOWELS = "aeiouyàâäéèêëîïôöùûüœæ";
const VOWEL_GROUP = /[aeiouyàâäéèêëîïôöùûüœæ]+/g;
const ELIDED_U = /([qg])u(?=[aeiouyàâäéèêëîïôöùûüœæ])/g;
const Y_BETWEEN_VOWELS = /([aeiouàâäéèêëîïôöùûü])y(?=[aeiouyàâäéèêëîïôöùûüœæ])/g;
const ACCENTED_HIATUS = /([aeiouyàâäéèêëîïôöùûüœæ])([éèêëï])/g;
const FINAL_IA_IO = /[^aeiouyàâäéèêëîïôöùûüœæ]i[ao]s?$/;
const FRAGMENT_SPLIT = /['’‘ʼ-]+/;
const RUN_SPLIT = /(\p{N}+)/u;
const HAS_ALNUM = /[\p{L}\p{N}]/u;
const ALL_DIGITS = /^\p{N}+$/u;

const memo = new Map<string, number>();

function isVowel(char: string | undefined): boolean {
  return char !== undefined && VOWELS.includes(char);
}

/** Vrai si le « e » final est muet : il suit une consonne (table) ; après une voyelle (idée, vie) il fait groupe avec elle. */
function followsMuteContext(char: string | undefined): boolean {
  return char !== undefined && !isVowel(char);
}

/** Syllabes d'un fragment de lettres (sans chiffre, apostrophe ni trait d'union), minuscules. 0 sans voyelle. */
function lettersSyllables(fragment: string): number {
  if (!fragment) return 0;
  const exception = EXCEPTIONS.get(fragment);
  if (exception !== undefined) return exception;

  const prepared = fragment
    .replace(ELIDED_U, "$1")
    .replace(Y_BETWEEN_VOWELS, "$1 y")
    .replace(ACCENTED_HIATUS, "$1 $2");
  let count = prepared.match(VOWEL_GROUP)?.length ?? 0;
  if (count === 0) return 0;

  if (count > 1) {
    if (fragment.endsWith("e") && followsMuteContext(fragment[fragment.length - 2])) count -= 1;
    else if (fragment.endsWith("es") && fragment.length > 3 && followsMuteContext(fragment[fragment.length - 3])) count -= 1;
    else if (fragment.length >= 5 && fragment.endsWith("ent") && !fragment.endsWith("ment")) count -= 1;
  }
  if (FINAL_IA_IO.test(fragment)) count += 1;
  return Math.max(1, count);
}

function digitsSyllables(digits: string): number {
  return Math.max(2, 2 * Math.ceil(digits.length / 3));
}

function computeSyllables(word: string): number {
  const lower = word.normalize("NFC").toLowerCase();
  let total = 0;
  for (const fragment of lower.split(FRAGMENT_SPLIT)) {
    if (!fragment) continue;
    for (const run of fragment.split(RUN_SPLIT)) {
      if (!run) continue;
      total += ALL_DIGITS.test(run) ? digitsSyllables(run) : lettersSyllables(run);
    }
  }
  return total === 0 ? 1 : total;
}

/** Nombre de syllabes d'un mot brut : au moins 1 s'il contient une lettre ou un chiffre, sinon 0. */
export function countSyllables(word: string): number {
  if (!word || !HAS_ALNUM.test(word)) return 0;
  const cached = memo.get(word);
  if (cached !== undefined) return cached;
  const value = computeSyllables(word);
  if (memo.size >= MEMO_LIMIT) memo.clear();
  memo.set(word, value);
  return value;
}
