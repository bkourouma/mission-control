import { describe, expect, it } from "vitest";
import type { PageBatchItem } from "./crawl-types";
import { createMemoryAuditStore } from "./persist-memory";
import type { AuditLinkData, AuditPageData } from "./types";

const B = "https://exemple.com";

const page = (path: string, extra: Partial<AuditPageData> = {}): AuditPageData => ({
  url: B + path, finalUrl: null, statusCode: 200, redirectChain: [], depth: 1, responseMs: 100, htmlBytes: 1000, cssBytes: null, jsBytes: null, imageBytes: null,
  contentType: "text/html", title: null, titleLength: null, metaDescription: null, metaDescriptionLength: null, h1: null, h1Count: 0, canonical: null,
  robotsMeta: null, xRobotsTag: null, indexable: true, blockedByRobots: false, hreflang: [], lang: null, internalLinksOut: 0, externalLinksOut: 0,
  brokenLinksOut: 0, inlinks: 0, imagesCount: 0, imagesWithoutAlt: 0, schemaTypes: [], mixedContentCount: 0, schemaInvalidCount: 0, inSitemap: false,
  linkRank: null, wordCount: null, contentHash: null, rendered: false, fetchError: null, ...extra,
});

const link = (from: string, to: string, extra: Partial<AuditLinkData> = {}): AuditLinkData => ({
  fromUrl: B + from, toUrl: to.startsWith("http") ? to : B + to, toPageUrl: null, isInternal: !to.startsWith("http"), nofollow: false, anchor: null, toStatus: null, ...extra,
});

describe("createMemoryAuditStore", () => {
  it("expose pages par URL et liens, avec ancre coupée à 120 et doublon de cible ignoré", async () => {
    const s = createMemoryAuditStore();
    await s.savePages([{ page: page("/"), links: [link("/", "/a", { anchor: "x".repeat(200) }), link("/", "/a")] }]);
    expect(s.pages.get(B + "/")?.crawledAt).toBeInstanceOf(Date);
    expect(s.links).toHaveLength(1);
    expect(s.links[0].anchor).toHaveLength(120);
    expect(s.links[0].toStatus).toBeNull();
  });

  it("est idempotent : une page réécrite est mise à jour et ses liens remplacés", async () => {
    const s = createMemoryAuditStore();
    await s.savePages([{ page: page("/", { title: "Avant" }), links: [link("/", "/a"), link("/", "/b")] }]);
    await s.savePages([{ page: page("/", { title: "Après" }), links: [link("/", "/c")] }]);
    expect(s.pages.size).toBe(1);
    expect(s.pages.get(B + "/")?.title).toBe("Après");
    expect(s.links.map((l) => l.toUrl)).toEqual([B + "/c"]);
  });

  it("calcule inlinks, brokenLinksOut, toStatus, liens cassés et orphelines", async () => {
    const s = createMemoryAuditStore();
    const items: PageBatchItem[] = [
      { page: page("/", { depth: 0, inSitemap: true }), links: [link("/", "/a"), link("/", "/b"), link("/", "/d"), link("/", "/absente"), link("/", "https://autre.com/x")] },
      { page: page("/a", { inSitemap: true }), links: [link("/a", "/b"), link("/a", "/a"), link("/a", "/")] },
      { page: page("/b", { statusCode: 404 }), links: [] },
      { page: page("/c", { depth: 2, inSitemap: true }), links: [link("/c", "/a")] },
      { page: page("/d", { statusCode: null, fetchError: "Délai dépassé" }), links: [] },
    ];
    await s.savePages(items);
    const r = await s.finalizeLinks();
    expect(r).toEqual({ storedLinks: 9, internalLinks: 8, brokenInternalLinks: 3, orphanPages: 1 });
    const inl = (p: string) => s.pages.get(B + p)?.inlinks;
    expect([inl("/"), inl("/a"), inl("/b"), inl("/c"), inl("/d")]).toEqual([1, 2, 2, 0, 1]);
    expect(s.pages.get(B + "/")?.brokenLinksOut).toBe(2);
    expect(s.pages.get(B + "/a")?.brokenLinksOut).toBe(1);
    expect(s.links.find((l) => l.toUrl === B + "/b" && l.fromUrl === B + "/")?.toStatus).toBe(404);
    expect(s.links.find((l) => l.toUrl === B + "/absente")?.toPageUrl).toBeNull();
    expect(s.links.find((l) => !l.isInternal)?.toStatus).toBeNull();
    // Relancer ne change rien.
    expect(await s.finalizeLinks()).toEqual(r);
  });
});
