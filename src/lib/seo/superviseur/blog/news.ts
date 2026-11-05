import type { NewsItem } from "./types";

interface SerperNewsResponse {
  news?: Array<{
    title: string;
    link: string;
    snippet?: string;
    date?: string;
    source?: string;
  }>;
}

/**
 * Récupère les actualités fraîches via l'API Google News de Serper.
 */
export async function fetchSerperNews(
  query: string,
  apiKey: string,
  fetchFn: typeof fetch = fetch
): Promise<NewsItem[]> {
  try {
    const res = await fetchFn("https://google.serper.dev/news", {
      method: "POST",
      headers: {
        "X-API-KEY": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        q: query,
        gl: "ci", // Côte d'Ivoire par défaut
        hl: "fr",
        num: 5,
      }),
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) return [];

    const data = (await res.json()) as SerperNewsResponse;
    if (!data.news || !Array.isArray(data.news)) return [];

    return data.news.map((n) => ({
      title: n.title,
      link: n.link,
      snippet: n.snippet ?? "",
      date: n.date,
      source: n.source,
    }));
  } catch {
    return [];
  }
}

/**
 * Parse sommaire d'un flux RSS Google News (repli gratuit sans clé d'API).
 */
export function parseGoogleNewsRss(xmlText: string): NewsItem[] {
  const items: NewsItem[] = [];
  const itemRegex = /<item>[\s\S]*?<\/item>/gi;
  const titleRegex = /<title>(.*?)<\/title>/i;
  const linkRegex = /<link>(.*?)<\/link>/i;
  const pubDateRegex = /<pubDate>(.*?)<\/pubDate>/i;
  const sourceRegex = /<source[^>]*>(.*?)<\/source>/i;

  const matches = xmlText.match(itemRegex) ?? [];
  for (const m of matches.slice(0, 5)) {
    const titleMatch = m.match(titleRegex);
    const linkMatch = m.match(linkRegex);
    const pubDateMatch = m.match(pubDateRegex);
    const sourceMatch = m.match(sourceRegex);

    if (titleMatch && linkMatch) {
      const cleanTitle = titleMatch[1].replace(/<!\[CDATA\[(.*?)\]\]>/gi, "$1").trim();
      items.push({
        title: cleanTitle,
        link: linkMatch[1].trim(),
        snippet: cleanTitle,
        date: pubDateMatch ? pubDateMatch[1].trim() : undefined,
        source: sourceMatch ? sourceMatch[1].trim() : undefined,
      });
    }
  }

  return items;
}

/**
 * Récupère les actualités via Google News RSS (repli si Serper n'est pas configuré ou en panne).
 */
export async function fetchGoogleNewsRss(
  query: string,
  fetchFn: typeof fetch = fetch
): Promise<NewsItem[]> {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=fr&gl=CI&ceid=CI:fr`;
    const res = await fetchFn(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const text = await res.text();
    return parseGoogleNewsRss(text);
  } catch {
    return [];
  }
}

/**
 * Récupère le meilleur sujet d'actualité pour un ensemble de requêtes thématiques.
 */
export async function getTopRelevantNews(
  queries: string[],
  apiKey: string | undefined = process.env.SERPER_API_KEY,
  fetchFn: typeof fetch = fetch
): Promise<NewsItem | null> {
  for (const q of queries) {
    let items: NewsItem[] = [];
    if (apiKey && apiKey.trim() !== "") {
      items = await fetchSerperNews(q, apiKey.trim(), fetchFn);
    }
    if (items.length === 0) {
      items = await fetchGoogleNewsRss(q, fetchFn);
    }

    if (items.length > 0) {
      // Écarte les titres trop courts ou vides
      const valid = items.filter((i) => i.title && i.title.length >= 15);
      if (valid.length > 0) {
        return valid[0];
      }
    }
  }
  return null;
}
