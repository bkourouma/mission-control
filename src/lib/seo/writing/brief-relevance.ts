/**
 * Garde-fous de pertinence du brief (fonctions pures, sans réseau ni base) :
 * - une page concurrente qui ne traite pas le mot-clé est écartée : elle ne nourrit ni le plan, ni les termes, ni la longueur ;
 * - les marques et noms de domaine des pages du top 10 sont exclus des termes conseillés.
 */
import { normalizeToken, wordTokens } from "./french-text";

/* -------------------------------------------------------------------------- */
/* Pertinence d'une page                                                       */
/* -------------------------------------------------------------------------- */

export interface RelevancePage {
  title: string;
  h1: string | null;
  text: string;
}

export interface PageRelevance {
  relevant: boolean;
  /** Mots significatifs du mot-clé absents du titre et du H1, et trop rares dans le texte. */
  missing: string[];
}

interface KeywordWords {
  /** Radicaux des mots significatifs (sans mot vide ni nombre), sans doublon, dans l'ordre du mot-clé. */
  stems: string[];
  /** Écriture du mot-clé pour chaque radical (messages). */
  surfaces: Map<string, string>;
  /** Suite complète des radicaux du mot-clé (mots vides compris), pour reconnaître l'expression exacte. */
  phrase: string[];
}

function keywordWords(keyword: string): KeywordWords {
  const tokens = wordTokens(keyword ?? "").filter((t) => !t.number && !t.elision);
  const stems: string[] = [];
  const surfaces = new Map<string, string>();
  for (const t of tokens) {
    if (t.stop || t.norm.length < 2 || surfaces.has(t.stem)) continue;
    stems.push(t.stem);
    surfaces.set(t.stem, t.surface);
  }
  return { stems, surfaces, phrase: tokens.map((t) => t.stem) };
}

function stemsOf(text: string): string[] {
  return wordTokens(text ?? "")
    .filter((t) => !t.elision)
    .map((t) => t.stem);
}

/** Nombre d'apparitions de la suite `sequence` (sans trou) dans `stems`. */
function countSequence(stems: string[], sequence: string[]): number {
  if (sequence.length === 0) return 0;
  let n = 0;
  for (let i = 0; i + sequence.length <= stems.length; i++) {
    if (sequence.every((s, k) => stems[i + k] === s)) n += 1;
  }
  return n;
}

/** Part minimale des extraits de Google (titre et description des résultats) qui portent un mot pour qu'il soit « central ». */
export const CORE_WORD_SNIPPET_SHARE = 0.5;

/**
 * Mots centraux du mot-clé (radicaux) : ceux que Google affiche dans au moins la moitié des extraits de résultats (titre et
 * description). Ce sont eux qu'une page doit traiter : pour « bulletin scolaire en ligne », « bulletin » ; pour « prix plombier lyon »,
 * souvent « plombier » et « lyon », pas « prix ». Sans extrait exploitable (ou si aucun mot n'atteint la moitié), le premier mot
 * significatif du mot-clé, qui porte d'ordinaire le sens en français (« bulletin », « plombier »).
 */
export function coreKeywordStems(keyword: string, snippets: readonly string[] = []): string[] {
  const kw = keywordWords(keyword);
  if (kw.stems.length === 0) return [];
  const usable = snippets.map((text) => new Set(stemsOf(text ?? ""))).filter((set) => set.size > 0);
  const core =
    usable.length === 0 ? [] : kw.stems.filter((stem) => usable.filter((set) => set.has(stem)).length / usable.length >= CORE_WORD_SNIPPET_SHARE);
  return core.length > 0 ? core : [kw.stems[0]];
}

/**
 * Une page traite-t-elle le mot-clé ?
 * - oui si l'expression exacte figure dans le titre ou le H1, ou au moins deux fois dans le texte ;
 * - sinon, un mot est « traité » s'il figure dans le titre ou le H1, ou de façon notable dans le texte (au moins 2 fois et au moins
 *   1 fois pour 1 000 mots). Il faut que les mots centraux (voir `coreKeywordStems`) soient tous traités, et au moins la moitié
 *   (arrondie au-dessus) des mots significatifs.
 * Un mot-clé sans mot significatif ne permet pas de juger : la page est retenue.
 * `snippets` : titres et descriptions des résultats de Google, qui désignent les mots centraux.
 */
export function pageRelevance(page: RelevancePage, keyword: string, snippets: readonly string[] = []): PageRelevance {
  const kw = keywordWords(keyword);
  if (kw.stems.length === 0) return { relevant: true, missing: [] };

  const strong = [...stemsOf(page.title ?? ""), ...stemsOf(page.h1 ?? "")];
  const body = stemsOf(page.text ?? "");
  if (kw.phrase.length > 0) {
    if (countSequence(stemsOf(page.title ?? ""), kw.phrase) > 0 || countSequence(stemsOf(page.h1 ?? ""), kw.phrase) > 0) return { relevant: true, missing: [] };
    if (countSequence(body, kw.phrase) >= 2) return { relevant: true, missing: [] };
  }

  const strongSet = new Set(strong);
  const counts = new Map<string, number>();
  for (const stem of body) counts.set(stem, (counts.get(stem) ?? 0) + 1);
  const notable = Math.max(2, Math.ceil(body.length / 1000));
  const treated = (stem: string) => strongSet.has(stem) || (counts.get(stem) ?? 0) >= notable;

  const core = coreKeywordStems(keyword, snippets);
  const missingStems = kw.stems.filter((stem) => !treated(stem));
  const coreMissing = core.filter((stem) => !treated(stem));
  const covered = kw.stems.length - missingStems.length;
  const relevant = coreMissing.length === 0 && covered >= Math.ceil(kw.stems.length / 2);
  // En cas de rejet, on cite d'abord les mots centraux manquants.
  const ordered = [...coreMissing, ...missingStems.filter((stem) => !coreMissing.includes(stem))];
  return { relevant, missing: relevant ? [] : ordered.map((stem) => kw.surfaces.get(stem) ?? stem) };
}

/** Raison affichée pour une page écartée. */
export function offTopicReason(keyword: string, missing: string[]): string {
  const words = missing.map((w) => `« ${w} »`).join(", ");
  const subject = `« ${keyword.trim().replace(/\s+/g, " ").slice(0, 120)} »`;
  if (!words) return `Page écartée : elle ne traite pas ${subject}.`;
  return `Page écartée : elle ne traite pas ${subject} (${missing.length > 1 ? "mots absents ou trop rares" : "mot absent ou trop rare"} : ${words}).`;
}

/* -------------------------------------------------------------------------- */
/* Marques et noms de domaine                                                  */
/* -------------------------------------------------------------------------- */

/** Deuxièmes niveaux courants (« abc.co.ci », « site.gouv.fr ») : le nom de la marque est le niveau d'avant. */
const SECOND_LEVELS = new Set(["co", "com", "org", "net", "gouv", "gov", "ac", "edu", "or", "ne", "go", "asso", "info"]);

export interface BrandExclusions {
  /** Radicaux exclus : tout terme qui en contient un est écarté (marque d'un seul mot, « abicours »). */
  stems: string[];
  /** Suites de radicaux exclues : tout terme qui contient la suite est écarté (« ecole digitale » pour ecole-digitale.ci). */
  phrases: string[][];
}

/** Nom enregistré d'un hôte (« www.abicours.com » → « abicours », « blog.ecole-digitale.co.ci » → « ecole-digitale »). */
export function registrableLabel(host: string): string | null {
  const labels = normalizeToken(host ?? "")
    .replace(/^www\d*\./, "")
    .split(".")
    .filter(Boolean);
  if (labels.length < 2) return null;
  let index = labels.length - 2;
  if (index > 0 && SECOND_LEVELS.has(labels[index]) && labels[labels.length - 1].length === 2) index -= 1;
  const label = labels[index];
  return label && /[a-z]/.test(label) ? label : null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** Dernier segment d'un titre après « | », « – », « — » ou « - » (souvent le nom du site). */
function titleSuffix(title: string): string | null {
  const parts = (title ?? "").split(/\s[|–—-]\s|\|/);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1].trim();
  return last && wordTokens(last).length <= 4 ? last : null;
}

const compact = (text: string) => normalizeToken(text).replace(/[^a-z0-9]/g, "");

/**
 * Marques des pages du top 10, d'après leur nom de domaine et la fin de leur titre (quand elle correspond au domaine).
 * Les mots du mot-clé ne sont jamais exclus à ce titre (un site « bulletin-scolaire.com » ne retire pas « bulletin »).
 */
export function brandExclusions(pages: { url: string; title?: string | null }[], keyword = ""): BrandExclusions {
  const keywordStems = new Set(wordTokens(keyword).map((t) => t.stem));
  const stems = new Set<string>();
  const phrases = new Map<string, string[]>();
  const addPhrase = (sequence: string[]) => {
    if (sequence.length === 0) return;
    if (sequence.length === 1) {
      if (sequence[0].length >= 3 && !keywordStems.has(sequence[0])) stems.add(sequence[0]);
      return;
    }
    if (sequence.every((s) => keywordStems.has(s))) return;
    phrases.set(sequence.join(" "), sequence);
  };

  for (const page of pages ?? []) {
    const host = hostOf(page.url);
    const label = host ? registrableLabel(host) : null;
    if (!label) continue;
    const parts = label.split("-").filter(Boolean);
    // « ecole-digitale » : la suite « ecole digitale » et la forme collée « ecoledigitale ».
    addPhrase(wordTokens(parts.join(" ")).filter((t) => !t.stop).map((t) => t.stem));
    if (parts.length > 1) addPhrase(wordTokens(parts.join("")).map((t) => t.stem));

    const suffix = titleSuffix(page.title ?? "");
    if (suffix) {
      const c = compact(suffix);
      const l = compact(label);
      if (c.length >= 3 && (c.includes(l) || l.includes(c))) addPhrase(wordTokens(suffix).filter((t) => !t.stop && !t.elision).map((t) => t.stem));
    }
  }
  return { stems: [...stems].sort(), phrases: [...phrases.values()].sort((a, b) => (a.join(" ") < b.join(" ") ? -1 : 1)) };
}
