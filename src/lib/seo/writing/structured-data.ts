/**
 * Données structurées JSON-LD d'un article (schema.org) : fonctions pures, sans accès à la base ni au réseau.
 * Importable côté navigateur comme côté serveur (le validateur de l'audit et le découpage de scoring sont purs).
 *
 * - `detectFaq(html)` repère une vraie section de questions-réponses dans l'article.
 * - `buildStructuredData(input)` produit le tableau JSON-LD : un `Article`, plus un `FAQPage` si une FAQ est détectée.
 * - `validateStructuredDataText(json)` contrôle le JSON-LD enregistré avec le validateur de l'audit du site.
 *
 * Règle de prudence : rien n'est inventé. Pas d'auteur renseigné = pas de propriété `author` (le validateur le signale
 * par un avertissement, c'est voulu) ; ni adresse de page, ni image ne sont devinées.
 * `datePublished` n'est jamais émis (la date de mise en ligne est inconnue ; la date de création du document serait fausse) :
 * le validateur de l'audit accepte `dateModified` seul (`datePublished` n'est que « recommandé » pour un Article) et ne
 * lève qu'un avertissement « datePublished recommandé », attendu. `createdAt` reste dans l'entrée mais n'est plus utilisé.
 */
import { createStructuredCollector } from "@/lib/seo/audit/structured-extract";
import type { StructuredKind } from "@/lib/seo/audit/structured-types";
import { validateStructuredData } from "@/lib/seo/audit/structured-validate";
import { parseContent } from "./scoring/html";
import type { WritingSourceLink } from "./types";

/** Longueur maximale du `headline` (recommandation de Google pour un article). */
export const HEADLINE_MAX = 110;
/** Nombre minimal de paires question/réponse pour retenir une FAQ. */
export const FAQ_MIN_PAIRS = 2;
/** Nombre minimal de mots d'une réponse pour qu'elle compte (une réponse plus courte n'est pas une vraie réponse). */
export const FAQ_MIN_ANSWER_WORDS = 5;
/** Bornes de sécurité : paires retenues et longueur d'une réponse en caractères. */
export const FAQ_MAX_PAIRS = 30;
export const FAQ_MAX_ANSWER_CHARS = 2_000;

export interface FaqPair {
  question: string;
  /** Texte brut de la réponse. */
  answer: string;
}

const wordCount = (text: string): number => text.split(/\s+/).filter(Boolean).length;
const endsWithQuestionMark = (text: string): boolean => /\?\s*$/.test(text.trim());

/**
 * Détecte une section de questions-réponses. Une paire = un intertitre H2, H3 ou H4 dont le texte se termine par « ? »,
 * suivi d'une réponse d'au moins `FAQ_MIN_ANSWER_WORDS` mots (paragraphes, listes, citations) jusqu'au prochain intertitre
 * de niveau égal ou supérieur, ou jusqu'à la question suivante. Un intertitre plus profond qui n'est pas une question
 * n'interrompt pas la réponse (son texte n'en fait pas partie). La FAQ n'est retenue qu'avec `FAQ_MIN_PAIRS` paires au moins ;
 * sinon la liste est vide. Un titre H1 n'est jamais une question de FAQ.
 */
export function detectFaq(html: string): FaqPair[] {
  const blocks = parseContent(html ?? "", "html").blocks;
  const pairs: FaqPair[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const head = blocks[i];
    const level = head.level;
    if (level === null || level < 2 || level > 4 || !endsWithQuestionMark(head.text)) continue;
    const parts: string[] = [];
    for (let j = i + 1; j < blocks.length; j++) {
      const next = blocks[j];
      if (next.level !== null) {
        if (next.level <= level || endsWithQuestionMark(next.text)) break;
        continue;
      }
      if (next.kind === "pre") continue;
      if (next.text) parts.push(next.text);
    }
    const answer = parts.join(" ").replace(/\s+/g, " ").trim();
    if (wordCount(answer) < FAQ_MIN_ANSWER_WORDS) continue;
    pairs.push({ question: head.text.trim(), answer: answer.slice(0, FAQ_MAX_ANSWER_CHARS).trim() });
    if (pairs.length >= FAQ_MAX_PAIRS) break;
  }
  return pairs.length >= FAQ_MIN_PAIRS ? pairs : [];
}

export interface StructuredDataInput {
  /** Titre du document (H1). */
  title: string;
  /** Titre SEO retenu ; absent ou vide : `title` sert de `headline`. */
  seoTitle?: string | null;
  metaDescription?: string | null;
  /** Auteur affiché ; absent ou vide : aucune propriété `author` n'est écrite. */
  authorName?: string | null;
  authorBio?: string | null;
  sources?: readonly WritingSourceLink[] | null;
  /** Contenu HTML de l'article. */
  html: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  /** Code de langue (« fr »). */
  languageCode?: string | null;
  /** Nom et domaine du site (fiche du site) : éditeur de l'article. */
  site: { name: string; domain: string };
}

export type JsonLdObject = Record<string, unknown>;

const clean = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();

function isoDate(value: Date | string): string | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** « https://exemple.fr/ » ou « exemple.fr/ » → « https://exemple.fr » ; null si le domaine est vide. */
function siteUrl(domain: string): string | null {
  const host = clean(domain).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return host ? `https://${host}` : null;
}

const isHttpUrl = (value: string): boolean => /^https?:\/\/\S+$/i.test(value.trim());

/**
 * JSON-LD de l'article : tableau d'objets (`Article`, puis `FAQPage` si une FAQ est détectée).
 * Aucune propriété n'est écrite avec une valeur vide ou inventée : `description`, `author`, `publisher`, `inLanguage`,
 * `citation`, les dates sont omises quand l'information manque. Pas de `url`, de `mainEntityOfPage` ni d'`image` (adresse
 * de page et visuel inconnus à ce stade).
 */
export function buildStructuredData(input: StructuredDataInput): JsonLdObject[] {
  const headline = (clean(input.seoTitle) || clean(input.title)).slice(0, HEADLINE_MAX).trim();
  const article: JsonLdObject = { "@context": "https://schema.org", "@type": "Article" };
  if (headline) article.headline = headline;
  const description = clean(input.metaDescription);
  if (description) article.description = description;

  const authorName = clean(input.authorName);
  if (authorName) {
    const author: JsonLdObject = { "@type": "Person", name: authorName };
    const bio = clean(input.authorBio);
    if (bio) author.description = bio;
    article.author = author;
  }

  // `datePublished` volontairement absent : la date de création du document n'est pas la date de mise en ligne.
  const modified = isoDate(input.updatedAt);
  if (modified) article.dateModified = modified;

  const siteName = clean(input.site?.name);
  if (siteName) {
    const publisher: JsonLdObject = { "@type": "Organization", name: siteName };
    const url = siteUrl(input.site.domain);
    if (url) publisher.url = url;
    article.publisher = publisher;
  }

  const language = clean(input.languageCode);
  if (language) article.inLanguage = language;

  const citations = (input.sources ?? [])
    .filter((s) => isHttpUrl(s.url))
    .map((s) => ({ "@type": "CreativeWork", name: clean(s.titre) || s.url.trim(), url: s.url.trim() }));
  if (citations.length > 0) article.citation = citations;

  const out: JsonLdObject[] = [article];
  const faq = detectFaq(input.html);
  if (faq.length > 0) {
    out.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faq.map((pair) => ({ "@type": "Question", name: pair.question, acceptedAnswer: { "@type": "Answer", text: pair.answer } })),
    });
  }
  return out;
}

/** Gravité d'un constat : erreur (le balisage serait rejeté ou ignoré) ou avertissement (amélioration conseillée). */
export type StructuredDataSeverity = "error" | "warning";

export interface StructuredDataFinding {
  severity: StructuredDataSeverity;
  /** Phrase française décrivant le problème. */
  message: string;
  /** Type schema.org concerné (« Article »…) ; « general » quand aucun type précis. */
  type: string;
  /** Propriété concernée (« author »…), null si sans objet. */
  property: string | null;
}

export interface StructuredDataValidation {
  /** Nombre d'objets JSON-LD lus. */
  items: number;
  findings: StructuredDataFinding[];
}

/** Gravité par type de constat, alignée sur le catalogue de l'audit : les types « obligatoires » sont des erreurs, le reste des avertissements. */
const ERROR_KINDS: ReadonlySet<StructuredKind> = new Set(["required-missing", "invalid-value", "context-invalid"]);

const UNREADABLE_JSON = "Les données structurées enregistrées sont illisibles (JSON invalide) : elles seront régénérées à la prochaine modification.";

/**
 * Contrôle un JSON-LD enregistré (texte JSON : un objet ou un tableau d'objets) avec le validateur de l'audit du site.
 * `null` ou texte vide (document antérieur) : aucun objet, aucun constat. JSON illisible : une seule erreur.
 */
export function validateStructuredDataText(json: string | null | undefined): StructuredDataValidation {
  if (json === null || json === undefined || json.trim() === "") return { items: 0, findings: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { items: 0, findings: [{ severity: "error", message: UNREADABLE_JSON, type: "general", property: null }] };
  }
  const objects = Array.isArray(parsed) ? parsed : [parsed];
  const collector = createStructuredCollector();
  let count = 0;
  for (const object of objects) {
    if (typeof object !== "object" || object === null || Array.isArray(object)) continue;
    collector.addJsonLd(object);
    count++;
  }
  const findings = validateStructuredData({ doc: collector.finish(), jsonInvalidCount: 0 }).map(
    (f): StructuredDataFinding => ({ severity: ERROR_KINDS.has(f.kind) ? "error" : "warning", message: f.message, type: f.type, property: f.property }),
  );
  if (count === 0) return { items: 0, findings: [{ severity: "error", message: UNREADABLE_JSON, type: "general", property: null }, ...findings] };
  return { items: count, findings };
}
