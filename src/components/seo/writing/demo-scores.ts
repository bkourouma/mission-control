/**
 * Calcul de notes DE DÉMONSTRATION.
 *
 * Version simplifiée, déterministe et rapide (quelques millisecondes pour 3 000 mots) qui renvoie un `ContentScores`
 * complet et cohérent avec les types du contrat. Les règles sont volontairement grossières : couverture des sujets par
 * présence de leurs termes, dix contrôles SEO, indice de lisibilité de type Kandel-Moles avec syllabes estimées,
 * ton par quelques indices de vocabulaire. Le calcul définitif est écrit à part ; il remplacera cette fonction dans
 * `api-source.ts`.
 */
import {
  KEYWORD_DENSITY,
  SEO_CHECK_IDS,
  SEO_CHECK_LABELS,
  TONE_LEVELS,
  countWords,
  htmlToText,
  lengthStatus,
  readabilityLevel,
  type BriefTopic,
  type HighlightedSentence,
  type SeoCheck,
  type SeoCheckId,
  type SeoCheckStatus,
  type ToneLevel,
  type ToneSentence,
  type TopicScore,
} from "@/lib/seo/writing/types";
import type { ComputeScores } from "./api-types";

/* -------------------------------------------------------------------------- */
/* Outils de texte                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Minuscules sans accents, caractère par caractère : la longueur est conservée, donc une position trouvée dans le texte
 * simplifié est aussi valable dans le texte d'origine.
 */
export function foldText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) out += foldChar(text[i]);
  return out;
}

const FOLD_CACHE = new Map<string, string>();

function foldChar(c: string): string {
  const cached = FOLD_CACHE.get(c);
  if (cached !== undefined) return cached;
  let folded: string;
  if (c === "’" || c === "‘") folded = "'";
  else {
    const base = c.normalize("NFD")[0] ?? c;
    folded = base.toLowerCase()[0] ?? base;
  }
  FOLD_CACHE.set(c, folded);
  return folded;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Expression qui reconnaît un terme entier (pluriel simple accepté) dans un texte déjà simplifié par `foldText`. */
const TERM_CACHE = new Map<string, RegExp | null>();

function termRegExp(term: string, flags = "u"): RegExp | null {
  const key = `${flags}|${term}`;
  const cached = TERM_CACHE.get(key);
  if (cached !== undefined) return cached;
  const built = buildTermRegExp(term, flags);
  TERM_CACHE.set(key, built);
  return built;
}

function buildTermRegExp(term: string, flags: string): RegExp | null {
  const folded = foldText(term).trim().replace(/\s+/g, " ");
  if (!folded) return null;
  const body = escapeRegExp(folded).replace(/ /g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?:s|x)?(?![\\p{L}\\p{N}])`, flags);
}

function countOccurrences(foldedText: string, term: string): number {
  const re = termRegExp(term, "gu");
  if (!re) return 0;
  re.lastIndex = 0;
  return foldedText.match(re)?.length ?? 0;
}

function hasTerm(foldedText: string, term: string): boolean {
  const re = termRegExp(term); // sans drapeau « g » : `test` n'a pas d'état
  return re ? re.test(foldedText) : false;
}

/** Nombre de syllabes estimé d'un mot français (groupes de voyelles, « e » muet final ignoré). */
export function estimateSyllables(word: string): number {
  const w = foldText(word).replace(/[^a-z]/g, "");
  if (!w) return 1;
  let groups = w.match(/[aeiouy]+/g)?.length ?? 0;
  if (groups > 1 && /(?:e|es|ent)$/.test(w) && !/[aeiouy](?:e|es|ent)$/.test(w)) groups -= 1;
  return Math.max(1, groups);
}

interface Sentence {
  start: number;
  end: number;
  text: string;
}

/** Phrases du texte brut avec leurs positions (`start` inclus, `end` exclu). */
export function splitSentences(text: string): Sentence[] {
  const sentences: Sentence[] = [];
  const re = /[^.!?…\n]+[.!?…]*/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const raw = match[0];
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (countWords(trimmed) === 0) continue;
    const start = match.index + lead;
    sentences.push({ start, end: start + trimmed.length, text: trimmed });
  }
  return sentences;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/* -------------------------------------------------------------------------- */
/* Ton                                                                         */
/* -------------------------------------------------------------------------- */

const INFORMAL = /(?<![\p{L}])(?:tu|toi|ton|ta|tes|salut|super|cool|genial|sympa|truc|bref|ouais|ca|franchement)(?![\p{L}])/gu;
const FORMAL = /(?<![\p{L}])(?:afin de|toutefois|neanmoins|ainsi|par consequent|cependant|il convient|veuillez|conformement|notamment|en outre)(?![\p{L}])/gu;
const POLITE = /(?<![\p{L}])(?:vous|votre|vos)(?![\p{L}])/u;

/** Niveau de ton d'une phrase (1 très familier à 5 très soutenu) par quelques indices de vocabulaire. */
export function sentenceToneLevel(sentence: string): ToneLevel {
  const folded = foldText(sentence);
  const words = countWords(sentence);
  let score = 3;
  score -= Math.min(2, folded.match(INFORMAL)?.length ?? 0);
  if (sentence.includes("!")) score -= 1;
  score += Math.min(1.5, (folded.match(FORMAL)?.length ?? 0) * 0.75);
  if (POLITE.test(folded)) score += 0.5;
  if (words > 0) {
    const letters = folded.replace(/[^a-z]/g, "").length;
    const average = letters / words;
    if (average > 6.5) score += 0.75;
    else if (average < 4) score -= 0.5;
  }
  if (words > 28) score += 0.5;
  return clamp(Math.round(score), 1, 5) as ToneLevel;
}

/* -------------------------------------------------------------------------- */
/* Sujets                                                                      */
/* -------------------------------------------------------------------------- */

function scoreTopic(foldedText: string, topic: BriefTopic): TopicScore {
  const terms = topic.terms.length > 0 ? topic.terms : [topic.label];
  const termsFound = terms.filter((t) => hasTerm(foldedText, t));
  const termsMissing = terms.filter((t) => !termsFound.includes(t));
  const score = Math.round((termsFound.length / terms.length) * 100);
  return { topicId: topic.id, label: topic.label, score, covered: termsFound.length > 0 && score >= 50, termsFound, termsMissing };
}

/* -------------------------------------------------------------------------- */
/* Contrôles SEO                                                               */
/* -------------------------------------------------------------------------- */

function check(id: SeoCheckId, status: SeoCheckStatus, detail: string): SeoCheck {
  return { id, label: SEO_CHECK_LABELS[id], status, detail };
}

function matchAll(html: string, re: RegExp): string[] {
  return Array.from(html.matchAll(re), (m) => m[0]);
}

function isInternalHref(href: string, domain: string): boolean {
  const value = href.trim();
  if (!value || value.startsWith("#") || /^(?:mailto|tel|javascript):/i.test(value)) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  if (!/^(?:https?:)?\/\//i.test(value)) return !/^[a-z][a-z0-9+.-]*:/i.test(value); // lien relatif
  try {
    const host = new URL(value.startsWith("//") ? `https:${value}` : value).hostname.replace(/^www\./, "").toLowerCase();
    const own = domain.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "").toLowerCase();
    return own !== "" && (host === own || host.endsWith(`.${own}`));
  } catch {
    return false;
  }
}

function statusScore(checks: SeoCheck[]): number {
  const points = checks.reduce((sum, c) => sum + (c.status === "pass" ? 1 : c.status === "warn" ? 0.5 : 0), 0);
  return Math.round((points / checks.length) * 100);
}

/* -------------------------------------------------------------------------- */
/* Calcul                                                                      */
/* -------------------------------------------------------------------------- */

const INTRO_WORDS = 100;

export const computeDemoScores: ComputeScores = ({ html, title, keyword, brief, siteDomain }) => {
  const text = htmlToText(html);
  const folded = foldText(text);
  const words = countWords(text);
  const empty = words === 0;
  const cleanKeyword = keyword.trim() || brief.keyword.trim();
  const keywordWords = Math.max(1, countWords(cleanKeyword));

  /* Sujets */
  const perTopic = brief.topics.map((topic) => scoreTopic(folded, topic));
  const termsFound = brief.terms.filter((t) => hasTerm(folded, t.term));
  const termsCoverage = brief.terms.length > 0 ? termsFound.length / brief.terms.length : 0;
  const contentScore =
    empty ? 0 : perTopic.length > 0 ? Math.round(perTopic.reduce((s, t) => s + t.score, 0) / perTopic.length) : Math.round(termsCoverage * 100);

  /* Contrôles SEO */
  const foldedKeyword = foldText(cleanKeyword);
  const foldedTitle = foldText(title);
  const hasKeyword = foldedKeyword !== "";
  const noKeywordCheck = (id: SeoCheckId) => check(id, "warn", "Aucun mot-clé cible n'est défini : indiquez-le pour activer ce contrôle.");

  const checkMap = new Map<SeoCheckId, SeoCheck>();

  checkMap.set(
    "keyword_in_title",
    !hasKeyword
      ? noKeywordCheck("keyword_in_title")
      : hasTerm(foldedTitle, cleanKeyword)
        ? check("keyword_in_title", "pass", "Le titre contient le mot-clé cible.")
        : check("keyword_in_title", "fail", `Placez « ${cleanKeyword} » dans le titre, de préférence au début.`),
  );

  const introText = foldText(text.split(/\s+/).slice(0, INTRO_WORDS).join(" "));
  const keywordTokens = foldedKeyword.split(/\s+/).filter(Boolean);
  checkMap.set(
    "keyword_in_intro",
    !hasKeyword
      ? noKeywordCheck("keyword_in_intro")
      : hasTerm(introText, cleanKeyword)
        ? check("keyword_in_intro", "pass", "Le mot-clé apparaît dès l'introduction.")
        : keywordTokens.every((t) => introText.includes(t)) && !empty
          ? check("keyword_in_intro", "warn", "Les mots du mot-clé sont présents mais séparés : rapprochez-les dans une même expression.")
          : check("keyword_in_intro", "fail", `Mentionnez « ${cleanKeyword} » dans les ${INTRO_WORDS} premiers mots.`),
  );

  const h2Texts = matchAll(html, /<h2\b[^>]*>[\s\S]*?<\/h2\s*>/gi).map((h) => foldText(htmlToText(h)));
  checkMap.set(
    "keyword_in_h2",
    !hasKeyword
      ? noKeywordCheck("keyword_in_h2")
      : h2Texts.length === 0
        ? check("keyword_in_h2", "warn", "Le texte n'a pas encore d'intertitre H2 : structurez-le en sections.")
        : h2Texts.some((h) => hasTerm(h, cleanKeyword))
          ? check("keyword_in_h2", "pass", "Un intertitre H2 contient le mot-clé.")
          : check("keyword_in_h2", "fail", `Reprenez « ${cleanKeyword} » dans au moins un intertitre H2.`),
  );

  const termShare = brief.terms.length > 0 ? termsFound.length / brief.terms.length : null;
  checkMap.set(
    "recommended_terms",
    termShare === null
      ? check("recommended_terms", "warn", "Le brief ne propose pas encore de termes : construisez-le pour les contrôler.")
      : termShare >= 0.6
        ? check("recommended_terms", "pass", `${termsFound.length} termes recommandés sur ${brief.terms.length} sont présents.`)
        : termShare >= 0.3
          ? check("recommended_terms", "warn", `Seulement ${termsFound.length} termes recommandés sur ${brief.terms.length} : ajoutez ceux qui manquent.`)
          : check("recommended_terms", "fail", `Très peu de termes recommandés (${termsFound.length} sur ${brief.terms.length}) : reprenez la liste du brief.`),
  );

  const titleText = title.trim();
  checkMap.set(
    "title_present",
    titleText ? check("title_present", "pass", "Le document a un titre.") : check("title_present", "fail", "Donnez un titre au document."),
  );

  const titleStatus = lengthStatus("title", titleText);
  checkMap.set(
    "title_length",
    !titleText
      ? check("title_length", "fail", "Sans titre, la longueur ne peut pas être contrôlée.")
      : titleStatus === "ok"
        ? check("title_length", "pass", `Le titre fait ${titleText.length} caractères : longueur adaptée.`)
        : titleStatus === "short"
          ? check("title_length", "warn", `Le titre fait ${titleText.length} caractères : allongez-le (30 à 60 caractères).`)
          : check("title_length", "warn", `Le titre fait ${titleText.length} caractères : raccourcissez-le (60 au plus) pour éviter la coupure.`),
  );

  const images = matchAll(html, /<img\b[^>]*>/gi);
  const missingAlt = images.filter((tag) => !/\balt\s*=\s*(?:"[^"]*[^"\s][^"]*"|'[^']*[^'\s][^']*')/i.test(tag)).length;
  checkMap.set(
    "image_alts",
    images.length === 0
      ? check("image_alts", "pass", "Aucune image dans le texte : rien à décrire.")
      : missingAlt === 0
        ? check("image_alts", "pass", "Toutes les images ont un texte alternatif.")
        : missingAlt * 2 <= images.length
          ? check("image_alts", "warn", `${missingAlt} image(s) sans texte alternatif : décrivez-les.`)
          : check("image_alts", "fail", `${missingAlt} image(s) sur ${images.length} sans texte alternatif : décrivez-les.`),
  );

  const hrefs = matchAll(html, /<a\b[^>]*>/gi).map((tag) => /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)).map((m) => m?.[1] ?? m?.[2] ?? "");
  const internal = hrefs.filter((h) => isInternalHref(h, siteDomain)).length;
  checkMap.set(
    "internal_links",
    internal >= 2
      ? check("internal_links", "pass", `${internal} liens internes : bon maillage.`)
      : internal === 1
        ? check("internal_links", "warn", "Un seul lien interne : ajoutez-en un autre vers une page proche.")
        : check("internal_links", "fail", "Aucun lien interne : reliez ce texte à d'autres pages du site."),
  );

  const occurrences = hasKeyword ? countOccurrences(folded, cleanKeyword) : 0;
  const density = words > 0 ? ((occurrences * keywordWords) / words) * 100 : 0;
  checkMap.set(
    "keyword_stuffing",
    !hasKeyword
      ? noKeywordCheck("keyword_stuffing")
      : empty
        ? check("keyword_stuffing", "warn", "Rédigez d'abord du texte pour mesurer la densité du mot-clé.")
        : density >= KEYWORD_DENSITY.fail
          ? check("keyword_stuffing", "fail", `Le mot-clé représente ${density.toFixed(1).replace(".", ",")} % des mots : c'est du bourrage, variez le vocabulaire.`)
          : density >= KEYWORD_DENSITY.warn
            ? check("keyword_stuffing", "warn", `Le mot-clé représente ${density.toFixed(1).replace(".", ",")} % des mots : réduisez un peu les répétitions.`)
            : check("keyword_stuffing", "pass", `Densité du mot-clé de ${density.toFixed(1).replace(".", ",")} % : naturelle.`),
  );

  const { min, max } = brief.wordCount;
  const margin = Math.round(Math.max(min, 1) * 0.2);
  checkMap.set(
    "length_in_range",
    empty
      ? check("length_in_range", "fail", `Le texte est vide : visez entre ${min} et ${max} mots.`)
      : words >= min && words <= max
        ? check("length_in_range", "pass", `${words} mots : dans la fourchette conseillée (${min} à ${max}).`)
        : words >= min - margin && words <= max + margin
          ? check("length_in_range", "warn", `${words} mots : proche de la fourchette conseillée (${min} à ${max}).`)
          : check("length_in_range", "fail", `${words} mots : hors de la fourchette conseillée (${min} à ${max}).`),
  );

  const checks = SEO_CHECK_IDS.map((id) => checkMap.get(id) as SeoCheck);
  const seoScore = empty ? 0 : statusScore(checks);

  /* Lisibilité */
  const sentences = splitSentences(text);
  let index = 0;
  if (!empty && sentences.length > 0) {
    const syllables = (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).reduce((sum, w) => sum + estimateSyllables(w), 0);
    index = Math.round((206.835 - 1.015 * (words / sentences.length) - 84.6 * (syllables / words)) * 10) / 10;
  }
  const level = readabilityLevel(index);

  /* Ton */
  const targetLevel = brief.tone;
  const rated: ToneSentence[] = sentences.map((s) => {
    const l = sentenceToneLevel(s.text);
    return { text: s.text, level: l, distance: Math.abs(l - targetLevel) };
  });
  const toneLevel = (rated.length > 0 ? clamp(Math.round(rated.reduce((s, r) => s + r.level, 0) / rated.length), 1, 5) : targetLevel) as ToneLevel;
  const farSentences = rated
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.distance >= 2)
    .sort((a, b) => b.r.distance - a.r.distance || a.i - b.i)
    .slice(0, 5)
    .map(({ r }) => r);

  /* Sujets surlignés */
  const topicMatchers = brief.topics.map((topic) => ({
    id: topic.id,
    regexps: (topic.terms.length > 0 ? topic.terms : [topic.label]).map((t) => termRegExp(t)).filter((r): r is RegExp => r !== null),
  }));
  const highlighted: HighlightedSentence[] = [];
  for (const s of sentences) {
    const foldedSentence = folded.slice(s.start, s.end);
    let bestId: string | null = null;
    let best = 0;
    for (const matcher of topicMatchers) {
      const hits = matcher.regexps.filter((re) => re.test(foldedSentence)).length;
      if (hits > best) {
        best = hits;
        bestId = matcher.id;
      }
    }
    if (bestId) highlighted.push({ start: s.start, end: s.end, text: s.text, topicId: bestId });
  }

  return {
    content: { score: contentScore, perTopic },
    seo: { score: seoScore, checks },
    readability: {
      index,
      level: level.id,
      label: level.label,
      targetIndex: brief.readability.index,
      // Démonstration : la moyenne du top 10 n'est pas calculée ici, on reprend l'indice visé par le brief.
      topAverage: brief.readability.index,
    },
    tone: { level: toneLevel, label: TONE_LEVELS.find((t) => t.id === toneLevel)?.label ?? "Neutre", targetLevel, farSentences },
    topics: { sentences: highlighted, missingTopicIds: perTopic.filter((t) => !t.covered).map((t) => t.topicId) },
  };
};
