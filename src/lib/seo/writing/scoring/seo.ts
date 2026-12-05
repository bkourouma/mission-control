/**
 * Les dix contrôles SEO d'un texte en cours de rédaction (ordre de `SEO_CHECK_IDS`).
 *
 * Chaque contrôle renvoie un statut pass / warn / fail et un conseil en français (vouvoiement).
 * Un contrôle sans objet est renvoyé « pass » avec un détail qui commence par « Sans objet : » ;
 * il est exclu de la note.
 *
 * Mot-clé : `compileTerm(keyword)`. Occurrences = somme de `countPhrase` sur les suites de lemmes par phrase.
 * Densité (%) = occurrences × nombre de mots du mot-clé / nombre de mots × 100 (0 sans mot), à 1 décimale.
 * « Contient le mot-clé » (titre, introduction, intertitre) : `matchTerm` ≠ « none » ; « phrase » = formulation
 * exacte, « together » = mots présents mais pas côte à côte (le conseil le précise).
 *
 * Règles :
 * - keyword_in_title : le titre (celui fourni, sinon le premier h1) ou le premier h1 contient le mot-clé : pass ;
 *   sinon fail. Sans mot-clé : sans objet.
 * - keyword_in_intro : introduction = 100 premiers mots des blocs qui ne sont pas des titres. Contient : pass ;
 *   sinon warn. Sans objet sans mot-clé ou sans texte.
 * - keyword_in_h2 : un h2 (ou h3) contient le mot-clé : pass ; des h2 mais aucun ne le contient : warn ;
 *   aucun h2 : warn (conseil d'en ajouter). Sans objet sans mot-clé.
 * - recommended_terms : un terme du brief est présent s'il a au moins 1 occurrence. Part présente ≥ 60 % : pass ;
 *   ≥ 30 % : warn ; sinon fail. Au plus 5 termes manquants listés (les plus pondérés d'abord).
 *   Sans objet si le brief n'a aucun terme.
 * - title_present : titre non vide : pass ; sinon fail.
 * - title_length : `lengthStatus("title", …)` (TITLE_LENGTH : 30 à 60 caractères) ok : pass ; short ou long : warn.
 *   Sans objet sans titre.
 * - image_alts : image sans alt = alt null ou vide après trim. Aucune image : sans objet ; aucune sans alt : pass ;
 *   moins de la moitié : warn ; la moitié ou plus : fail.
 * - internal_links : attendu = 1 si moins de 300 mots, sinon 2. Internes ≥ attendu : pass ; entre 1 et attendu − 1 :
 *   warn ; 0 : fail. Lien interne : relatif, ou absolu http(s) vers le domaine du site (ou un sous-domaine, « www. »
 *   ignoré). Ancres seules, mailto:, tel:, javascript:, sms: sont ignorés. Sans domaine du site, seuls les liens
 *   relatifs sont internes.
 *   Pages connues (champ facultatif `knownInternalUrls`, adresses indexables du dernier audit du site ; une liste
 *   vide équivaut à l'absence du champ) : un lien interne ne compte alors que s'il pointe vers une page connue
 *   (comparaison d'adresses normalisée : protocole, « www. », barre finale, fragment et paramètres de suivi ignorés ;
 *   `urlKey` de ../internal-links). Chaque lien interne vers une page inconnue n'est pas compté, est listé dans le
 *   détail (trois au plus) et fait descendre un « pass » à « warn » (page introuvable dans l'audit : erreur, redirection,
 *   non indexable ou récente). Sans ce champ, le comportement est strictement celui décrit ci-dessus.
 * - keyword_stuffing : sans objet sans mot-clé ou sous 100 mots. Densité > KEYWORD_DENSITY.fail : fail ;
 *   > KEYWORD_DENSITY.warn : warn ; sinon pass.
 * - length_in_range : dans [min, max] du brief : pass ; ≥ 70 % du min ou ≤ 130 % du max : warn ; sinon fail
 *   (texte vide : fail).
 *
 * Note = arrondi(100 × Σ(pass 1, warn 0,5, fail 0) / contrôles applicables) ; 0 sans contrôle applicable ;
 * 0 pour un contenu vide (aucun mot et aucun titre).
 */
import {
  KEYWORD_DENSITY,
  SEO_CHECK_IDS,
  SEO_CHECK_LABELS,
  TITLE_LENGTH,
  countWords,
  lengthStatus,
} from "../types";
import type { ContentBrief, SeoCheck, SeoCheckId, SeoCheckStatus, SeoScore } from "../types";
import type { ParsedDocument } from "./model";
import { urlKey } from "../internal-links";
import { compileTerm, countPhrase, matchTerm } from "./terms";
import type { CompiledTerm, TermMatchKind } from "./terms";
import { contentLemmas, tokenizeWords } from "./text";

const INTRO_WORDS = 100;
const MAX_MISSING_LISTED = 5;
const PRESENT_PASS_SHARE = 0.6;
const PRESENT_WARN_SHARE = 0.3;
const LINKS_SHORT_TEXT_WORDS = 300;
const LINKS_EXPECTED_SHORT = 1;
const LINKS_EXPECTED_LONG = 2;
const STUFFING_MIN_WORDS = 100;
const LENGTH_WARN_BELOW_RATIO = 0.7;
const LENGTH_WARN_ABOVE_RATIO = 1.3;
const ALT_FAIL_SHARE = 0.5;
const NOT_APPLICABLE = "Sans objet : ";

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;

export interface SeoInput {
  doc: ParsedDocument;
  /** Titre de la page ; absent : premier bloc h1 du document. */
  title?: string;
  /** Mot-clé cible, "" si aucun. */
  keyword: string;
  /** « exemple.fr » ou une URL complète. */
  siteDomain?: string;
  brief: ContentBrief;
  /** `countWords(doc.text)`, calculé par l'appelant. */
  wordCount: number;
  /** Lemmes de contenu de chaque phrase du texte, titres compris. */
  sentenceLemmas: readonly (readonly string[])[];
  /**
   * Adresses des pages indexables connues du site (dernier audit). Absent ou vide : tout lien interne compte
   * (comportement historique). Renseigné : seuls comptent les liens vers ces pages.
   */
  knownInternalUrls?: readonly string[];
  /** Liste des pages connues tronquée : un lien interne absent de la liste compte comme interne normal (jamais « inconnu »). */
  knownInternalUrlsTruncated?: boolean;
}

export interface TermUsage {
  term: string;
  occurrences: number;
  target: number;
  found: boolean;
}

export interface SeoResult {
  score: SeoScore;
  /** false : contrôle sans objet pour ce contenu (compté « pass » mais exclu de la note). */
  applicable: Record<SeoCheckId, boolean>;
  keywordOccurrences: number;
  /** En %, 1 décimale. */
  keywordDensity: number;
  termUsage: TermUsage[];
  internalLinks: number;
  /** Liens internes vers une page absente de `knownInternalUrls` (adresses telles qu'écrites) ; vide sans ce champ. */
  unknownInternalLinks: string[];
  externalLinks: number;
  imagesMissingAlt: number;
}

interface Verdict {
  status: SeoCheckStatus;
  detail: string;
  applicable: boolean;
}

/* -------------------------------------------------------------------------- */
/* Domaines et liens                                                           */
/* -------------------------------------------------------------------------- */

/** « https://www.Exemple.fr:8080/x » donne « exemple.fr ». */
export function normalizeDomain(value: string): string {
  let host = value.trim();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^\/\//, "");
  host = host.split(/[/?#]/)[0] ?? "";
  const at = host.lastIndexOf("@");
  if (at >= 0) host = host.slice(at + 1);
  host = host.replace(/:\d*$/, "").toLowerCase().replace(/\.$/, "");
  return host.startsWith("www.") ? host.slice(4) : host;
}

type LinkKind = "internal" | "external" | "ignored";

function classifyLink(href: string, siteDomain?: string): LinkKind {
  const value = href.trim();
  if (value === "" || value.startsWith("#")) return "ignored";
  const scheme = SCHEME.exec(value);
  if (scheme) {
    const name = (scheme[1] ?? "").toLowerCase();
    // mailto:, tel:, javascript:, sms: et tout autre schéma : ni interne ni externe.
    if (name !== "http" && name !== "https") return "ignored";
  } else if (!value.startsWith("//")) {
    return "internal";
  }
  const host = normalizeDomain(value);
  const domain = siteDomain ? normalizeDomain(siteDomain) : "";
  if (domain !== "" && (host === domain || host.endsWith(`.${domain}`))) return "internal";
  return "external";
}

/** Vrai pour un lien relatif, ou absolu vers le domaine du site (sous-domaines compris). */
export function isInternalLink(href: string, siteDomain?: string): boolean {
  return classifyLink(href, siteDomain) === "internal";
}

/* -------------------------------------------------------------------------- */
/* Aides                                                                       */
/* -------------------------------------------------------------------------- */

function plural(count: number, one: string, many: string): string {
  return count > 1 ? many : one;
}

function percentFr(value: number): string {
  return `${value.toFixed(1).replace(".", ",")} %`;
}

function best(a: TermMatchKind, b: TermMatchKind): TermMatchKind {
  if (a === "phrase" || b === "phrase") return "phrase";
  return a === "together" || b === "together" ? "together" : "none";
}

function kindIn(text: string, term: CompiledTerm): TermMatchKind {
  return matchTerm(contentLemmas(text), term);
}

function notApplicable(reason: string): Verdict {
  return { status: "pass", detail: `${NOT_APPLICABLE}${reason}`, applicable: false };
}

function verdict(status: SeoCheckStatus, detail: string): Verdict {
  return { status, detail, applicable: true };
}

function firstH1(doc: ParsedDocument): string {
  for (const block of doc.blocks) if (block.kind === "h1" && block.text.trim() !== "") return block.text.trim();
  return "";
}

function resolveTitle(input: SeoInput): string {
  const given = (input.title ?? "").trim();
  return given !== "" ? given : firstH1(input.doc);
}

function introText(doc: ParsedDocument): string {
  const parts: string[] = [];
  for (const block of doc.blocks) {
    if (block.kind === "h1" || block.kind === "h2" || block.kind === "h3" || block.kind === "h4") continue;
    if (block.kind === "h5" || block.kind === "h6") continue;
    parts.push(block.text);
    if (parts.length >= INTRO_WORDS) break; // au moins un mot par bloc non vide : borne large
  }
  const words = tokenizeWords(parts.join("\n"));
  return words.slice(0, INTRO_WORDS).map((word) => word.text).join(" ");
}

/* -------------------------------------------------------------------------- */
/* Contrôles                                                                   */
/* -------------------------------------------------------------------------- */

function checkKeywordInTitle(input: SeoInput, term: CompiledTerm | null, title: string): Verdict {
  if (!term) return notApplicable("aucun mot-clé cible n'est défini.");
  const kind = best(kindIn(title, term), kindIn(firstH1(input.doc), term));
  if (kind === "phrase") return verdict("pass", `Le titre contient le mot-clé « ${term.term} ».`);
  if (kind === "together") {
    return verdict(
      "pass",
      `Les mots de « ${term.term} » figurent dans le titre mais pas côte à côte : la formulation exacte serait plus efficace.`,
    );
  }
  return verdict("fail", `Ajoutez le mot-clé « ${term.term} » au titre, de préférence près du début.`);
}

function checkKeywordInIntro(input: SeoInput, term: CompiledTerm | null): Verdict {
  if (!term) return notApplicable("aucun mot-clé cible n'est défini.");
  const intro = introText(input.doc);
  if (intro === "") return notApplicable("le texte ne contient pas encore de paragraphe.");
  const kind = kindIn(intro, term);
  if (kind === "phrase") return verdict("pass", `L'introduction contient le mot-clé « ${term.term} ».`);
  if (kind === "together") {
    return verdict(
      "pass",
      `Les mots de « ${term.term} » figurent dans l'introduction mais pas côte à côte : reprenez la formulation exacte.`,
    );
  }
  return verdict("warn", `Placez le mot-clé « ${term.term} » dans les ${INTRO_WORDS} premiers mots du texte.`);
}

function checkKeywordInH2(input: SeoInput, term: CompiledTerm | null): Verdict {
  if (!term) return notApplicable("aucun mot-clé cible n'est défini.");
  const headings = input.doc.blocks.filter((block) => block.kind === "h2" || block.kind === "h3");
  const h2Count = headings.filter((block) => block.kind === "h2").length;
  let kind: TermMatchKind = "none";
  for (const block of headings) kind = best(kind, kindIn(block.text, term));
  if (kind === "phrase") return verdict("pass", `Un intertitre contient le mot-clé « ${term.term} ».`);
  if (kind === "together") {
    return verdict(
      "pass",
      `Les mots de « ${term.term} » figurent dans un intertitre mais pas côte à côte : reprenez la formulation exacte.`,
    );
  }
  if (h2Count === 0) {
    return verdict("warn", `Le texte n'a aucun intertitre H2 : ajoutez-en un qui contienne « ${term.term} ».`);
  }
  return verdict("warn", `Aucun intertitre ne contient « ${term.term} » : reformulez-en un pour l'y faire figurer.`);
}

function buildTermUsage(input: SeoInput): TermUsage[] {
  return input.brief.terms.map((briefTerm) => {
    const compiled = compileTerm(briefTerm.term);
    let occurrences = 0;
    if (compiled) for (const lemmas of input.sentenceLemmas) occurrences += countPhrase(lemmas, compiled);
    return { term: briefTerm.term, occurrences, target: briefTerm.occurrences, found: occurrences >= 1 };
  });
}

function checkRecommendedTerms(input: SeoInput, usage: TermUsage[]): Verdict {
  if (usage.length === 0) return notApplicable("le brief ne recommande aucun terme.");
  const present = usage.filter((item) => item.found).length;
  const share = present / usage.length;
  const summary = `${present} ${plural(present, "terme recommandé", "termes recommandés")} sur ${usage.length} ${plural(present, "présent", "présents")}.`;
  if (share >= PRESENT_PASS_SHARE) return verdict("pass", summary);
  const weights = new Map(input.brief.terms.map((item) => [item.term, item.weight]));
  const missing = usage
    .filter((item) => !item.found)
    .sort((a, b) => (weights.get(b.term) ?? 0) - (weights.get(a.term) ?? 0))
    .slice(0, MAX_MISSING_LISTED)
    .map((item) => `« ${item.term} »`);
  const status: SeoCheckStatus = share >= PRESENT_WARN_SHARE ? "warn" : "fail";
  return verdict(status, `${summary} Intégrez notamment ${missing.join(", ")}.`);
}

function checkTitlePresent(title: string): Verdict {
  if (title !== "") return verdict("pass", "Le titre est renseigné.");
  return verdict("fail", "Renseignez un titre : ajoutez un titre principal (H1) en tête du texte.");
}

function checkTitleLength(title: string): Verdict {
  if (title === "") return notApplicable("aucun titre n'est renseigné.");
  const length = title.length;
  const range = `${TITLE_LENGTH.min} à ${TITLE_LENGTH.max} caractères`;
  const status = lengthStatus("title", title);
  if (status === "ok") return verdict("pass", `Le titre fait ${length} caractères, dans la fourchette conseillée (${range}).`);
  const advice = status === "short" ? "Développez-le" : "Raccourcissez-le";
  return verdict("warn", `Le titre fait ${length} caractères pour une fourchette conseillée de ${range}. ${advice}.`);
}

function checkImageAlts(input: SeoInput, missing: number): Verdict {
  const total = input.doc.images.length;
  if (total === 0) return notApplicable("le texte ne contient aucune image.");
  if (missing === 0) return verdict("pass", `Les ${total} ${plural(total, "image a", "images ont")} un texte alternatif.`);
  const detail = `${missing} ${plural(missing, "image sur", "images sur")} ${total} ${plural(missing, "n'a pas", "n'ont pas")} de texte alternatif : décrivez-${plural(missing, "la", "les")} en une phrase courte.`;
  return verdict(missing / total >= ALT_FAIL_SHARE ? "fail" : "warn", detail);
}

const MAX_UNKNOWN_LISTED = 3;

/** Avertissement sur les liens internes qui ne mènent à aucune page connue de l'audit (chaîne vide s'il n'y en a pas). */
function unknownLinksNote(unknown: readonly string[]): string {
  if (unknown.length === 0) return "";
  const listed = unknown.slice(0, MAX_UNKNOWN_LISTED).map((href) => `« ${href} »`).join(", ");
  const more = unknown.length > MAX_UNKNOWN_LISTED ? ` et ${unknown.length - MAX_UNKNOWN_LISTED} autre${unknown.length - MAX_UNKNOWN_LISTED > 1 ? "s" : ""}` : "";
  const subject = unknown.length > 1 ? `${unknown.length} liens internes ne mènent` : "1 lien interne ne mène";
  return ` Attention : ${subject} à aucune page indexable connue du dernier audit du site (${listed}${more}) : il n'est pas compté. Vérifiez l'adresse, ou remplacez-le par une page en ligne qui n'est ni en erreur, ni redirigée, ni bloquée.`;
}

function checkInternalLinks(input: SeoInput, internal: number, unknown: readonly string[]): Verdict {
  const expected = input.wordCount < LINKS_SHORT_TEXT_WORDS ? LINKS_EXPECTED_SHORT : LINKS_EXPECTED_LONG;
  const hasDomain = Boolean(input.siteDomain && normalizeDomain(input.siteDomain) !== "");
  const note = hasDomain ? "" : " Sans domaine du site renseigné, seuls les liens relatifs sont comptés comme internes.";
  const count = `${internal} ${plural(internal, "lien interne", "liens internes")} pour ${expected} ${plural(expected, "attendu", "attendus")}`;
  const unknownNote = unknownLinksNote(unknown);
  if (internal >= expected) return unknown.length > 0 ? verdict("warn", `${count}.${unknownNote}`) : verdict("pass", `${count}.`);
  const advice = "Ajoutez un lien vers une autre page de votre site.";
  return verdict(internal >= 1 ? "warn" : "fail", `${count}. ${advice}${note}${unknownNote}`);
}

function checkStuffing(input: SeoInput, term: CompiledTerm | null, occurrences: number, density: number): Verdict {
  if (!term) return notApplicable("aucun mot-clé cible n'est défini.");
  if (input.wordCount < STUFFING_MIN_WORDS) {
    return notApplicable(`le texte compte moins de ${STUFFING_MIN_WORDS} mots.`);
  }
  const measure = `${occurrences} ${plural(occurrences, "occurrence", "occurrences")} du mot-clé, soit ${percentFr(density)} du texte`;
  if (density > KEYWORD_DENSITY.fail) {
    return verdict("fail", `${measure} : c'est du bourrage. Variez le vocabulaire et supprimez des répétitions (visez moins de ${percentFr(KEYWORD_DENSITY.warn)}).`);
  }
  if (density > KEYWORD_DENSITY.warn) {
    return verdict("warn", `${measure} : c'est un peu élevé. Remplacez quelques répétitions par des synonymes (seuil conseillé : ${percentFr(KEYWORD_DENSITY.warn)}).`);
  }
  return verdict("pass", `${measure} : la densité est naturelle.`);
}

function checkLength(brief: ContentBrief, words: number): Verdict {
  const { min, max } = brief.wordCount;
  const range = `${min} à ${max} mots`;
  if (words >= min && words <= max && words > 0) {
    return verdict("pass", `Le texte compte ${words} mots, dans la fourchette conseillée (${range}).`);
  }
  if (words < min) {
    const goal = Math.max(min, brief.wordCount.target);
    const missing = `Il manque ${goal - words} mots pour atteindre la longueur cible (${goal} mots).`;
    const warn = words > 0 && words >= min * LENGTH_WARN_BELOW_RATIO;
    return verdict(warn ? "warn" : "fail", `Le texte compte ${words} mots pour une fourchette conseillée de ${range}. ${missing}`);
  }
  const excess = `Resserrez le texte d'au moins ${words - max} mots.`;
  const warn = words <= max * LENGTH_WARN_ABOVE_RATIO;
  return verdict(warn ? "warn" : "fail", `Le texte compte ${words} mots pour une fourchette conseillée de ${range}. ${excess}`);
}

/* -------------------------------------------------------------------------- */
/* Assemblage                                                                  */
/* -------------------------------------------------------------------------- */

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function computeScore(verdicts: Verdict[], empty: boolean): number {
  if (empty) return 0;
  const applicable = verdicts.filter((item) => item.applicable);
  if (applicable.length === 0) return 0;
  let points = 0;
  for (const item of applicable) points += item.status === "pass" ? 1 : item.status === "warn" ? 0.5 : 0;
  return Math.round((100 * points) / applicable.length);
}

/** Clés des pages connues et domaine de résolution des liens relatifs ; null quand le champ est absent ou vide. */
function knownKeys(input: SeoInput): { keys: Set<string>; domain: string } | null {
  const urls = input.knownInternalUrls;
  if (!urls || urls.length === 0) return null;
  const keys = new Set<string>();
  for (const url of urls) {
    const key = urlKey(url);
    if (key !== null) keys.add(key);
  }
  const fromSite = input.siteDomain ? normalizeDomain(input.siteDomain) : "";
  const domain = fromSite !== "" ? fromSite : normalizeDomain(urls[0] ?? "");
  return { keys, domain };
}

export function scoreSeo(input: SeoInput): SeoResult {
  const term = compileTerm(input.keyword ?? "");
  const title = resolveTitle(input);

  let occurrences = 0;
  if (term) for (const lemmas of input.sentenceLemmas) occurrences += countPhrase(lemmas, term);
  const keywordWords = term ? Math.max(1, countWords(input.keyword)) : 0;
  const rawDensity = input.wordCount > 0 ? (occurrences * keywordWords * 100) / input.wordCount : 0;

  const termUsage = buildTermUsage(input);
  const imagesMissingAlt = input.doc.images.filter((image) => (image.alt ?? "").trim() === "").length;
  let internalLinks = 0;
  let externalLinks = 0;
  const unknownInternalLinks: string[] = [];
  const known = knownKeys(input);
  for (const link of input.doc.links) {
    const kind = classifyLink(link.href, input.siteDomain);
    if (kind === "internal") {
      if (known === null) internalLinks++;
      else {
        const key = urlKey(link.href, known.domain);
        if (key !== null && known.keys.has(key)) internalLinks++;
        else if (input.knownInternalUrlsTruncated) internalLinks++;
        else unknownInternalLinks.push(link.href.trim());
      }
    } else if (kind === "external") externalLinks++;
  }

  const byId: Record<SeoCheckId, Verdict> = {
    keyword_in_title: checkKeywordInTitle(input, term, title),
    keyword_in_intro: checkKeywordInIntro(input, term),
    keyword_in_h2: checkKeywordInH2(input, term),
    recommended_terms: checkRecommendedTerms(input, termUsage),
    title_present: checkTitlePresent(title),
    title_length: checkTitleLength(title),
    image_alts: checkImageAlts(input, imagesMissingAlt),
    internal_links: checkInternalLinks(input, internalLinks, unknownInternalLinks),
    keyword_stuffing: checkStuffing(input, term, occurrences, rawDensity),
    length_in_range: checkLength(input.brief, input.wordCount),
  };

  const checks: SeoCheck[] = SEO_CHECK_IDS.map((id) => ({
    id,
    label: SEO_CHECK_LABELS[id],
    status: byId[id].status,
    detail: byId[id].detail,
  }));
  const applicable = Object.fromEntries(SEO_CHECK_IDS.map((id) => [id, byId[id].applicable])) as Record<SeoCheckId, boolean>;
  const empty = input.wordCount === 0 && title === "";

  return {
    score: { score: computeScore(SEO_CHECK_IDS.map((id) => byId[id]), empty), checks },
    applicable,
    keywordOccurrences: occurrences,
    keywordDensity: round1(rawDensity),
    termUsage,
    internalLinks,
    unknownInternalLinks,
    externalLinks,
    imagesMissingAlt,
  };
}
