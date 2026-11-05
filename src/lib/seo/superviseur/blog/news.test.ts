import { describe, expect, it, vi } from "vitest";
import { fetchGoogleNewsRss, fetchSerperNews, getTopRelevantNews, parseGoogleNewsRss } from "./news";

describe("news parser & fetcher", () => {
  it("parseGoogleNewsRss extrait les articles d'un flux XML RSS Google News", () => {
    const xml = `
      <rss version="2.0">
        <channel>
          <title>Google News</title>
          <item>
            <title><![CDATA[Nouvelle réforme fiscale en Côte d'Ivoire pour 2026]]></title>
            <link>https://news.google.com/articles/123</link>
            <pubDate>Thu, 05 Nov 2026 12:00:00 GMT</pubDate>
            <source url="https://fratmat.info">FratMat</source>
          </item>
        </channel>
      </rss>
    `;

    const items = parseGoogleNewsRss(xml);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Nouvelle réforme fiscale en Côte d'Ivoire pour 2026");
    expect(items[0].link).toBe("https://news.google.com/articles/123");
    expect(items[0].source).toBe("FratMat");
  });

  it("fetchSerperNews extrait les actualités d'une réponse API Serper", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        news: [
          {
            title: "Digitalisation des cliniques privées à Abidjan",
            link: "https://exemple.ci/clinique",
            snippet: "La digitalisation s'accélère dans le secteur hospitalier ivoirien.",
            date: "5 nov 2026",
            source: "Sante Hebdo",
          },
        ],
      }),
    });

    const items = await fetchSerperNews("santé numérique Abidjan", "dummy-key", mockFetch as unknown as typeof fetch);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Digitalisation des cliniques privées à Abidjan");
    expect(items[0].source).toBe("Sante Hebdo");
  });

  it("getTopRelevantNews renvoie la première actualité pertinente", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        news: [
          {
            title: "Réforme du code des baux d'habitation à Abidjan",
            link: "https://immo.ci/loi",
            snippet: "Les bailleurs et locataires sont concernés par les nouvelles règles.",
          },
        ],
      }),
    });

    const item = await getTopRelevantNews(["immobilier Abidjan loyers"], "dummy-key", mockFetch as unknown as typeof fetch);
    expect(item).not.toBeNull();
    expect(item?.title).toBe("Réforme du code des baux d'habitation à Abidjan");
  });
});
