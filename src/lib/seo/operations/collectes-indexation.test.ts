import { describe, expect, it, vi } from "vitest";
import {
  collectionPageFacts,
  collectionSiteUrl,
  inspectIndexedUrl,
  robotEventUrl,
  verifiedGooglebot,
  type RobotDns,
} from "./collectes-indexation";

const dns = (
  host = "crawl-66-249-66-1.googlebot.com",
  address = "66.249.66.1",
): RobotDns => ({
  reverse: vi.fn(async () => [host]),
  resolve4: vi.fn(async () => [address]),
  resolve6: vi.fn(async () => []),
});

describe("verified crawler identity", () => {
  it("requires public address, Googlebot identity and forward confirmation", async () => {
    expect(await verifiedGooglebot("66.249.66.1", "Googlebot/2.1", dns())).toBe(
      true,
    );
    expect(
      await verifiedGooglebot(
        "66.249.66.1",
        "Googlebot/2.1",
        dns("googlebot.com.attacker.example"),
      ),
    ).toBe(false);
    expect(
      await verifiedGooglebot(
        "66.249.66.1",
        "Googlebot/2.1",
        dns(undefined, "1.1.1.1"),
      ),
    ).toBe(false);
    expect(await verifiedGooglebot("127.0.0.1", "Googlebot/2.1", dns())).toBe(
      false,
    );
    expect(await verifiedGooglebot("66.249.66.1", "Mozilla/5.0", dns())).toBe(
      false,
    );
  });
});

describe("robot hits around a domain change", () => {
  const former = "cliniquepro-web.allianceconsultants.net";
  const inForce = "cliniquepro.cloud";

  it("keeps a hit on the domain in force while the site record still holds the former one", () => {
    expect(robotEventUrl(former, `https://${inForce}/tarifs`)?.pathname).toBe(
      "/tarifs",
    );
    expect(
      robotEventUrl(former, `https://www.${inForce}/tarifs`)?.pathname,
    ).toBe("/tarifs");
    // Unchanged: the record's own domain is always accepted.
    expect(robotEventUrl(former, `https://${former}/tarifs`)?.pathname).toBe(
      "/tarifs",
    );
    expect(robotEventUrl(inForce, `https://${inForce}/tarifs`)?.pathname).toBe(
      "/tarifs",
    );
  });

  it("leaves out a hit on a former or parked host instead of refusing the batch", () => {
    expect(robotEventUrl(inForce, `https://${former}/tarifs`)).toBeNull();
    expect(robotEventUrl(inForce, "https://cliniquepro.ci/tarifs")).toBeNull();
    expect(robotEventUrl(former, "https://cliniquepro.net/")).toBeNull();
  });

  it("still refuses a host unknown for the site, a lookalike and a non-HTTPS address", () => {
    for (const [domain, raw] of [
      [inForce, "https://ecoledigitale.cloud/tarifs"],
      [former, "https://cliniquepro.cloud.evil.example/tarifs"],
      [former, `http://${inForce}/tarifs`],
      [former, `https://${inForce}:8443/tarifs`],
      ["example.com", "https://autre.example/"],
    ])
      expect(() => robotEventUrl(domain, raw)).toThrow(
        "Une URL HTTPS du site est requise.",
      );
    expect(robotEventUrl("example.com", "https://example.com/a")?.pathname).toBe(
      "/a",
    );
  });
});

describe("index inspection", () => {
  it("reads indexing directives and metadata from actual HTML rather than a content hash", () => {
    const html =
      '<html lang="fr"><head><title>Site</title><meta name="robots" content="noindex"><link rel="canonical" href="/article"></head><body><h1>Guide</h1></body></html>';
    expect(
      collectionPageFacts(html, "https://site.example/article"),
    ).toMatchObject({
      title: "Site",
      h1: "Guide",
      lang: "fr",
      canonical: "https://site.example/article",
      noindex: true,
    });
    expect(
      collectionPageFacts(
        "<html><body>Vide</body></html>",
        "https://site.example/",
      ),
    ).toMatchObject({ title: null, h1: null, noindex: false });
    expect(
      collectionPageFacts("<html></html>", "https://site.example/", {
        "x-robots-tag": "noindex",
      }),
    ).toHaveProperty("noindex", true);
  });
  it("only submits site URLs and labels the result as an indexed snapshot", async () => {
    const request = vi.fn(async () => ({
      inspectionResult: {
        indexStatusResult: {
          verdict: "PASS",
          coverageState: "Submitted and indexed",
          lastCrawlTime: "2026-11-19T10:00:00Z",
          privateField: "omitted",
        },
      },
    }));
    const result = await inspectIndexedUrl(
      { domain: "site.example", gscProperty: "sc-domain:site.example" },
      "/article",
      {
        serviceAccount: "test",
        request: request as import("@/lib/gsc").GscClient["request"],
      },
    );
    expect(request).toHaveBeenCalledWith(
      "POST",
      "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
      {
        inspectionUrl: "https://site.example/article",
        siteUrl: "sc-domain:site.example",
        languageCode: "fr-FR",
      },
    );
    expect(result.version).toBe("GOOGLE_INDEXED_SNAPSHOT");
    expect(result).not.toHaveProperty("privateField");
    expect(() =>
      collectionSiteUrl("site.example", "https://attacker.example/"),
    ).toThrow();
    expect(() =>
      collectionSiteUrl("site.example", "http://site.example/"),
    ).toThrow();
    expect(() =>
      collectionSiteUrl("site.example", "https://user:password@site.example/"),
    ).toThrow();
  });
});
