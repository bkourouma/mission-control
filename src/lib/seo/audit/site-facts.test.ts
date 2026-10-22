import { describe, expect, it } from "vitest";
import { emptySiteFacts, parseSiteFacts } from "./site-facts";

describe("parseSiteFacts", () => {
  it("ne lève jamais et renvoie la forme vide pour un JSON illisible", () => {
    for (const bad of ["", "{", "null", "[]", "42", '"x"', undefined, null]) {
      expect(parseSiteFacts(bad as string | undefined)).toEqual(emptySiteFacts());
    }
  });

  it("relit un audit ancien (champs de base seulement)", () => {
    const f = parseSiteFacts(JSON.stringify({ scopeDomain: "exemple.com", robotsTxt: { present: true, valid: true, text: "User-agent: *" }, sitemaps: [{ url: "https://exemple.com/sitemap.xml", found: true, urlCount: 3 }], httpRedirectsToHttps: true, certificate: null }));
    expect(f.scopeDomain).toBe("exemple.com");
    expect(f.robotsTxt).toEqual({ present: true, valid: true, text: "User-agent: *" });
    expect(f.sitemaps).toEqual([{ url: "https://exemple.com/sitemap.xml", found: true, urlCount: 3 }]);
    expect(f.http).toBeUndefined();
  });

  it("convertit validUntil en Date et lit les champs ajoutés", () => {
    const f = parseSiteFacts(
      JSON.stringify({
        scopeDomain: "exemple.com",
        robotsTxt: { present: false, valid: false, text: null, status: 404, aiBots: { gptbot: true, ccbot: "oui" }, syntaxErrors: [{ line: 2, text: "x" }, { line: "a" }] },
        sitemaps: [],
        httpRedirectsToHttps: false,
        http: { homeHttpStatus: 200, redirectsToHttps: false, redirectStatus: null },
        certificate: { valid: true, validUntil: "2027-01-01T00:00:00.000Z", hostnameMatch: true, subjectNames: ["exemple.com", 3] },
        crawl: { limitReached: true, resourceProbes: 12 },
      }),
    );
    expect(f.robotsTxt.status).toBe(404);
    expect(f.robotsTxt.aiBots).toEqual({ gptbot: true });
    expect(f.robotsTxt.syntaxErrors).toEqual([{ line: 2, text: "x" }]);
    expect(f.certificate?.validUntil).toEqual(new Date("2027-01-01T00:00:00.000Z"));
    expect(f.certificate?.subjectNames).toEqual(["exemple.com"]);
    expect(f.http).toEqual({ homeHttpStatus: 200, redirectsToHttps: false, redirectStatus: null });
    expect(f.crawl).toEqual({ limitReached: true, resourceProbes: 12 });
  });

  it("lit les champs du budget de temps de l'exploration", () => {
    const f = parseSiteFacts(
      JSON.stringify({ scopeDomain: "exemple.com", crawl: { stoppedByTimeBudget: true, pagesNotCrawled: 120, crawlDelayIncompatible: "Message." } }),
    );
    expect(f.crawl).toEqual({ stoppedByTimeBudget: true, pagesNotCrawled: 120, crawlDelayIncompatible: "Message." });
  });

  it("ignore les champs du budget de temps de mauvais type", () => {
    const f = parseSiteFacts(JSON.stringify({ scopeDomain: "exemple.com", crawl: { stoppedByTimeBudget: "oui", pagesNotCrawled: "12", crawlDelayIncompatible: 5 } }));
    expect(f.crawl).toEqual({});
  });

  it("ignore un champ de mauvais type et une date invalide", () => {
    const f = parseSiteFacts(JSON.stringify({ scopeDomain: 5, robotsTxt: "x", sitemaps: "x", certificate: { valid: true, validUntil: "pas une date" } }));
    expect(f.scopeDomain).toBe("");
    expect(f.robotsTxt).toEqual(emptySiteFacts().robotsTxt);
    expect(f.sitemaps).toEqual([]);
    expect(f.certificate).toEqual({ valid: true, validUntil: null });
  });
});
