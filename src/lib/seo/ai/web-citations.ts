/**
 * Extraction défensive des sources citées dans la réponse JSON d'OpenRouter pour un modèle « à recherche web ».
 *
 * Formes lues (à confirmer au premier appel réel) :
 * - `choices[0].message.annotations[]` : `{ type: "url_citation", url_citation: { url, title, ... } }` ;
 * - `citations` à la racine ou dans `choices[0].message` : tableau d'URL (forme Perplexity) ;
 * - `search_results[]` : `{ url, title }`.
 * Le contenu des annotations (texte tiers) n'est jamais conservé.
 */
import type { AiWebCitation } from "./types";

const MAX_CITATIONS = 50;
const MAX_URL_CHARS = 500;
const MAX_TITLE_CHARS = 300;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function cleanUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (url.length === 0 || url.length > MAX_URL_CHARS) return null;
  return /^https?:\/\/\S+$/i.test(url) ? url : null;
}

function cleanTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.trim().slice(0, MAX_TITLE_CHARS);
  return title === "" ? null : title;
}

export function extractWebCitations(root: unknown): AiWebCitation[] {
  const out: AiWebCitation[] = [];
  const seen = new Set<string>();
  const add = (urlValue: unknown, titleValue: unknown): void => {
    if (out.length >= MAX_CITATIONS) return;
    const url = cleanUrl(urlValue);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ url, title: cleanTitle(titleValue) });
  };
  const addUrlList = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item === "string") add(item, null);
      else if (isRecord(item)) add(item.url, item.title);
    }
  };

  try {
    if (!isRecord(root)) return [];
    const choice = Array.isArray(root.choices) && isRecord(root.choices[0]) ? root.choices[0] : {};
    const message = isRecord(choice.message) ? choice.message : {};

    if (Array.isArray(message.annotations)) {
      for (const annotation of message.annotations) {
        if (!isRecord(annotation) || annotation.type !== "url_citation" || !isRecord(annotation.url_citation)) continue;
        add(annotation.url_citation.url, annotation.url_citation.title);
      }
    }
    addUrlList(root.citations);
    addUrlList(message.citations);
    addUrlList(root.search_results);
  } catch {
    // forme inattendue : on rend ce qui a été lu jusque-là
  }
  return out;
}
