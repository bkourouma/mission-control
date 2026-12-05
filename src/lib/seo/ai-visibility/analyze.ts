import { normalizeDomain } from "../../dataforseo/domain";
import { computeBrandRank } from "./brand-rank";
import { findInSources, findInText, mentionKind } from "./detect";
import { makeExcerpt } from "./excerpt";
import { estimateBrandSentiment } from "./sentiment";
import { buildSources, type RawCitation } from "./sources";
import { MAX_COMPETITORS_STORED, type AnalysedAnswer, type CompetitorMention } from "./types";

const MAX_TEXT_CHARS = 50_000;

/**
 * Analyse une réponse de modèle (donnée non fiable, jamais exécutée) : extrait, sources nettoyées, présence du site
 * et des concurrents suivis, rang de la marque et tonalité estimée (calculés sur le texte COMPLET, avant la coupe en extrait,
 * sans appel supplémentaire). Ne lève jamais d'exception.
 */
export function analyzeAnswer(input: {
  text: string;
  citations: RawCitation[];
  siteDomain: string;
  siteBrandTerms?: string[];
  competitors: { domain: string; brandTerms?: string[] }[];
}): AnalysedAnswer {
  try {
    const text = typeof input.text === "string" ? input.text.slice(0, MAX_TEXT_CHARS) : "";
    const sources = buildSources({ citations: input.citations ?? [], text });
    const siteDomain = normalizeDomain(input.siteDomain);

    const inSrc = findInSources(sources, siteDomain);
    const kind = mentionKind(inSrc.found, findInText(text, siteDomain, { brandTerms: input.siteBrandTerms }));

    const competitors: CompetitorMention[] = [];
    const seen = new Set<string>();
    for (const c of input.competitors ?? []) {
      if (competitors.length >= MAX_COMPETITORS_STORED) break;
      const domain = normalizeDomain(c?.domain);
      if (!domain || domain === siteDomain || seen.has(domain)) continue;
      seen.add(domain);
      const src = findInSources(sources, domain);
      const k = mentionKind(src.found, findInText(text, domain, { brandTerms: c.brandTerms }));
      if (k === "none") continue;
      competitors.push({ domain, kind: k, sourceRank: src.rank });
    }

    // Rang et tonalité n'existent que si la marque est nommée dans le texte (pas seulement dans les sources).
    const inText = kind === "text" || kind === "both";
    const siteTarget = { domain: siteDomain, brandTerms: input.siteBrandTerms };
    const brandRank = inText ? computeBrandRank(text, siteTarget, input.competitors ?? []) : null;
    const sentiment = inText ? estimateBrandSentiment(text, siteTarget) : null;

    return {
      excerpt: makeExcerpt(text),
      sources,
      site: { cited: kind !== "none", kind, sourceRank: inSrc.rank },
      competitors,
      brandRank,
      sentiment,
    };
  } catch {
    return { excerpt: "", sources: [], site: { cited: false, kind: "none", sourceRank: null }, competitors: [], brandRank: null, sentiment: null };
  }
}
