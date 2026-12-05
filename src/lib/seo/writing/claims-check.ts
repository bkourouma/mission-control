/**
 * Contrôle des affirmations chiffrées sans source : repère les phrases d'un article qui avancent un chiffre, un
 * pourcentage, une date ou un montant sans que le lecteur puisse en vérifier l'origine.
 *
 * C'est un AVERTISSEMENT d'aide à la relecture, jamais un blocage. Fonction pure (aucun accès à la base ni au réseau),
 * importable côté navigateur comme côté serveur.
 *
 * Périmètre : les phrases des paragraphes (`<p>`) et des éléments de liste (`<li>`) ; les intertitres sont ignorés.
 *
 * Une phrase est « sourcée » si elle :
 * - contient un lien dont l'adresse commence par http(s) (reconnu par le texte du lien, présent dans la phrase), ou
 * - mentionne le titre d'une des sources fournies (au moins 3 caractères, sans tenir compte de la casse ni des accents), ou
 * - mentionne le nom de domaine d'une des sources fournies (« selon insee.fr »), ou
 * - dit « selon … » suivi du titre ou du domaine d'une source fournie (cas particulier des deux règles précédentes).
 *
 * Nature d'une affirmation (une seule par phrase, première trouvée dans cet ordre) :
 * 1. `pourcentage` : « 35 % », « 12,5 pour cent » ;
 * 2. `montant` : un nombre suivi ou précédé d'une devise (€, euros, FCFA, F CFA, francs, $, dollars) ou de « millions /
 *    milliards » ;
 * 3. `date` : une année 19xx ou 20xx, un jour et un mois (« 12 mars »), une date numérique (12/03/2025) ;
 * 4. `nombre` : un nombre significatif.
 *
 * Règle du « nombre significatif » (prudente : mieux vaut signaler trop que pas assez, sans bruit sur les numéros de liste) :
 * est significatif tout nombre supérieur ou égal à 10, ou décimal (« 2,5 »). Sont ignorés : les entiers de 0 à 9
 * (« 3 conseils », « 5 étapes »), les numéros de liste en début de phrase (« 1. », « 2) »), les nombres collés à une lettre
 * (« B2B », « COVID-19 », « 4G »), et ceux qui font partie d'une adresse web ou d'un courriel.
 */
import { parseContent } from "./scoring/html";
import { normalizeText } from "./scoring/normalize";
import { splitSentences } from "./scoring/sentences";
import type { WritingSourceLink } from "./types";

export type ClaimKind = "nombre" | "pourcentage" | "date" | "montant";

export interface UnsourcedClaim {
  /** Phrase complète. */
  sentence: string;
  kind: ClaimKind;
  /** Numéro du bloc de texte (`<p>` ou `<li>`) dans le document, dans l'ordre d'apparition des blocs de texte. */
  blockIndex: number;
  /** Passage exact de la phrase qui a déclenché le signalement (« 35 % », « 2025 », « 3 millions »…). */
  excerpt: string;
}

/** Nombre maximal d'affirmations renvoyées. */
export const MAX_CLAIMS = 30;

const MONTHS = "janvier|f[ée]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[ée]cembre";
const NUM = String.raw`\d+(?:[\u00a0\u202f ]\d{3})*(?:[.,]\d+)?`;
const CURRENCY = String.raw`(?:€|euros?\b|eur\b|f\s?cfa\b|fcfa\b|xof\b|xaf\b|francs?\b|\$|dollars?\b|usd\b)`;

const PERCENT = new RegExp(String.raw`(?<![\p{L}\d])\d+(?:[.,]\d+)?\s*(?:%|pour\s?cent(?:s)?\b)`, "iu");
const AMOUNT_AFTER = new RegExp(String.raw`(?<![\p{L}\d])${NUM}\s*(?:${CURRENCY}|(?:millions?|milliards?)\b)`, "iu");
const AMOUNT_BEFORE = new RegExp(String.raw`(?:€|\$)\s*${NUM}`, "u");
const NUMERIC_DATE = /(?<![\d/.-])\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2})(?![\d])/;
const DAY_MONTH = new RegExp(String.raw`(?<![\p{L}\d])\d{1,2}(?:er)?\s+(?:${MONTHS})\b`, "iu");
const YEAR = /(?<![\p{L}\d.,-])(?:19|20)\d{2}(?![\p{L}\d])/u;
const NUMBER_TOKEN = new RegExp(String.raw`(?<![\p{L}\d]|\p{L}-)(${NUM})(?![\p{L}\d])`, "gu");

const URL_OR_EMAIL = /(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+/gi;
const LIST_NUMBER = /^\s*\d{1,3}\s*[.)]\s+/;

interface SourceKey {
  title: string;
  host: string;
}

function sourceKeys(sources: readonly WritingSourceLink[]): SourceKey[] {
  const keys: SourceKey[] = [];
  for (const source of sources) {
    const title = normalizeText(source.titre ?? "").trim();
    let host = "";
    try {
      host = new URL(source.url).hostname.replace(/^www\./i, "").toLowerCase();
    } catch {
      host = "";
    }
    if (title.length >= 3 || host) keys.push({ title: title.length >= 3 ? title : "", host });
  }
  return keys;
}

/** Cherche la première occurrence significative d'un nombre dans un texte déjà nettoyé des adresses web. */
function findSignificantNumber(text: string): string | null {
  for (const match of text.matchAll(NUMBER_TOKEN)) {
    const raw = match[1];
    const compact = raw.replace(/[\u00a0\u202f ]/g, "");
    const value = Number(compact.replace(",", "."));
    if (!Number.isFinite(value)) continue;
    if (/[.,]\d/.test(compact) || value >= 10) return raw;
  }
  return null;
}

function classify(sentence: string): { kind: ClaimKind; excerpt: string } | null {
  const text = sentence.replace(URL_OR_EMAIL, " ").replace(LIST_NUMBER, "");
  const percent = PERCENT.exec(text);
  if (percent) return { kind: "pourcentage", excerpt: percent[0].trim() };
  const amount = AMOUNT_AFTER.exec(text) ?? AMOUNT_BEFORE.exec(text);
  if (amount) return { kind: "montant", excerpt: amount[0].trim() };
  const date = NUMERIC_DATE.exec(text) ?? DAY_MONTH.exec(text) ?? YEAR.exec(text);
  if (date) return { kind: "date", excerpt: date[0].trim() };
  const number = findSignificantNumber(text);
  return number ? { kind: "nombre", excerpt: number.trim() } : null;
}

/**
 * Phrases qui contiennent une affirmation chiffrée sans source associée, dans l'ordre du document, au plus `MAX_CLAIMS`.
 * `sources` : les sources déclarées du document (titre + adresse) ; peut être vide.
 */
export function findUnsourcedClaims(html: string, sources: readonly WritingSourceLink[] = []): UnsourcedClaim[] {
  const doc = parseContent(html ?? "", "html");
  const keys = sourceKeys(sources);
  const linkTexts = doc.links
    .filter((l) => /^https?:\/\//i.test(l.href.trim()))
    .map((l) => normalizeText(l.text).trim())
    .filter((t) => t.length >= 2);

  const isSourced = (sentence: string): boolean => {
    const norm = normalizeText(sentence);
    if (linkTexts.some((t) => norm.includes(t))) return true;
    return keys.some((k) => (k.title !== "" && norm.includes(k.title)) || (k.host !== "" && norm.includes(k.host)));
  };

  const claims: UnsourcedClaim[] = [];
  for (const block of doc.blocks) {
    if (block.kind !== "p" && block.kind !== "li") continue;
    for (const span of splitSentences(block.text)) {
      const sentence = block.text.slice(span.start, span.end).trim();
      const found = classify(sentence);
      if (!found || isSourced(sentence)) continue;
      claims.push({ sentence, kind: found.kind, blockIndex: block.index, excerpt: found.excerpt });
      if (claims.length >= MAX_CLAIMS) return claims;
    }
  }
  return claims;
}
