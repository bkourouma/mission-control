/**
 * Tonalité ESTIMÉE des phrases qui mentionnent la marque, par un lexique français et anglais volontairement simple.
 * Ce n'est qu'une indication : pas d'ironie, pas de contexte au-delà de la phrase, négations courtes seulement
 * (« pas », « ne … pas », « not », « n't », « sans », « without », « never »…). Fonction pure, sans appel payant.
 */
import { findInText } from "./detect";
import type { Sentiment } from "./types";

const MAX_TEXT_CHARS = 50_000;
/** Une négation inverse un mot du lexique situé dans les NEGATION_WINDOW mots qui la suivent. */
const NEGATION_WINDOW = 3;

/** Entrées en minuscules, sans accents. Un « * » final désigne un début de mot (« recommand* »). */
const POSITIVE = [
  "bon", "bonne", "bons", "bonnes", "meilleur*", "excellent*", "fiable*", "fiabilite", "serieux", "serieuse", "recommand*",
  "reputee", "reputees", "reconnu*", "leader*", "performant*", "efficace*", "efficacite", "qualite", "apprecie*", "populaire*",
  "satisfai*", "innovant*", "pratique*", "complet*", "intuitif*", "abordable*", "avantage*", "excelle*", "remarquable*",
  "solide*", "professionnel*", "expert*", "confiance", "ideal*", "parfait*", "fort", "forte", "forts", "fortes", "plebiscite*",
  "good", "great", "best", "excellent", "reliable", "trusted", "recommend*", "reputable", "leading", "popular", "efficient",
  "effective", "quality", "innovative", "affordable", "solid", "professional", "ideal", "perfect", "strong", "praised",
  "favorite", "favourite", "outstanding", "robust", "helpful", "valuable", "impressive", "easy", "benefit*", "advantage*",
];

const NEGATIVE = [
  "mauvais", "mauvaise", "mauvaises", "pire*", "mediocre*", "decevant*", "deception", "decu*", "probleme*", "defaut*",
  "limite*", "lent", "lente", "lents", "lentes", "cher", "chere", "chers", "cheres", "couteux", "couteuse", "complique*", "arnaque*", "douteux", "douteuse",
  "critique*", "plainte*", "reproche*", "faible*", "insuffisant*", "inconvenient*", "risque*", "eviter", "deconseille*",
  "negatif*", "negative*", "instable*", "bug*", "retard*", "obsolete*", "frustrant*",
  "bad", "poor", "worst", "worse", "disappointing", "unreliable", "slow", "expensive", "overpriced", "complicated", "scam",
  "problem*", "drawback*", "weak*", "limited", "criticized", "criticised", "complaint*", "avoid", "risky", "buggy",
  "outdated", "unstable", "frustrating", "lacks", "lacking", "difficult", "negative", "inferior",
];

const NEGATIONS = new Set(["pas", "non", "ne", "jamais", "aucun", "aucune", "sans", "plus", "not", "no", "never", "without", "neither", "nor", "hardly", "cannot", "cant", "dont", "doesnt", "isnt", "arent", "wasnt", "werent", "wont", "didnt", "hasnt", "havent", "couldnt", "wouldnt", "shouldnt"]);

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function buildMatcher(words: string[]): (token: string) => boolean {
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const raw of words) {
    const w = fold(raw);
    if (w.endsWith("*")) prefixes.push(w.slice(0, -1));
    else exact.add(w);
  }
  return (token) => exact.has(token) || prefixes.some((p) => token.startsWith(p));
}

const isPositive = buildMatcher(POSITIVE);
const isNegative = buildMatcher(NEGATIVE);

/** Mots de la phrase, minuscules sans accents ; « n't » et « n' » sont repliés en négations (« isn't » → « isnt »). */
function tokenize(sentence: string): string[] {
  const folded = fold(sentence).replace(/[’`]/g, "'").replace(/n't\b/g, "nt").replace(/\bn'/g, "ne ");
  return folded.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function isNegation(tokens: string[], index: number): boolean {
  const t = tokens[index]!;
  if (!NEGATIONS.has(t)) return false;
  // « plus » ne nie que précédé de « ne » proche (« ne … plus ») : sinon c'est un comparatif.
  if (t === "plus") return tokens.slice(Math.max(0, index - 3), index).includes("ne");
  return true;
}

/** Score net d'une phrase : +1 par mot positif, -1 par mot négatif, inversé par une négation proche. */
export function sentenceScore(sentence: string): number {
  const tokens = tokenize(sentence);
  let score = 0;
  tokens.forEach((token, i) => {
    const polarity = isPositive(token) ? 1 : isNegative(token) ? -1 : 0;
    if (polarity === 0) return;
    let negated = false;
    for (let j = Math.max(0, i - NEGATION_WINDOW); j < i; j++) if (isNegation(tokens, j)) negated = true;
    score += negated ? -polarity : polarity;
  });
  return score;
}

/** Phrases du texte (coupées sur la ponctuation forte suivie d'un espace, et sur les retours à la ligne). */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+|\n+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Tonalité estimée de la marque : somme des scores des phrases qui la nomment (domaine ou terme de marque).
 * null si aucune phrase ne la nomme. Au moins +1 / -1 en net pour sortir de « neutral ».
 */
export function estimateBrandSentiment(text: string, site: { domain: string; brandTerms?: string[] }): Sentiment | null {
  if (typeof text !== "string" || !text) return null;
  const sentences = splitSentences(text.slice(0, MAX_TEXT_CHARS)).filter((s) => findInText(s, site.domain, { brandTerms: site.brandTerms }));
  if (sentences.length === 0) return null;
  const net = sentences.reduce((sum, s) => sum + sentenceScore(s), 0);
  return net >= 1 ? "positive" : net <= -1 ? "negative" : "neutral";
}
