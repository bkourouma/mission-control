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
      { page: page("/c", { depth: null, inSitemap: true }), links: [link("/c", "/a")] },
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

  it("orpheline = page HTML lue, dans le sitemap, de profondeur nulle (même définition que le contrôle)", async () => {
    const s = createMemoryAuditStore();
    const items: PageBatchItem[] = [
      { page: page("/", { depth: 0, inSitemap: true }), links: [] }, // accueil : profondeur 0
      { page: page("/vraie", { depth: null, inSitemap: true }), links: [] }, // orpheline
      { page: page("/casse", { depth: null, inSitemap: true, contentType: "Text/HTML; charset=utf-8" }), links: [] }, // orpheline (type insensible à la casse)
      { page: page("/sans-type", { depth: null, inSitemap: true, contentType: null }), links: [] }, // orpheline (type inconnu)
      { page: page("/cible", { depth: 1, inSitemap: true }), links: [] }, // cible de redirection : profondeur, aucun lien entrant
      { page: page("/au-dela", { depth: 3, inSitemap: true }), links: [] }, // lien au-delà du plafond : profondeur
      { page: page("/hors-sitemap", { depth: null, inSitemap: false }), links: [] },
      { page: page("/doc.pdf", { depth: null, inSitemap: true, contentType: "application/pdf" }), links: [] }, // non HTML
      { page: page("/404", { depth: null, inSitemap: true, statusCode: 404 }), links: [] },
      { page: page("/301", { depth: null, inSitemap: true, statusCode: 301 }), links: [] },
      { page: page("/erreur", { depth: null, inSitemap: true, statusCode: null, fetchError: "Délai dépassé" }), links: [] },
      { page: page("/bloquee", { depth: null, inSitemap: true, statusCode: null, blockedByRobots: true }), links: [] },
    ];
    await s.savePages(items);
    const r = await s.finalizeLinks();
    expect(r.orphanPages).toBe(3);
  });

  it("source « site » désactivée : aucune orpheline", async () => {
    const s = createMemoryAuditStore({ followLinks: false });
    await s.savePages([{ page: page("/depuis-sitemap", { depth: null, inSitemap: true }), links: [] }]);
    expect((await s.finalizeLinks()).orphanPages).toBe(0);
  });
});

describe("createMemoryAuditStore : mesures du lot 1", () => {
  it("garde et restitue les quatre mesures, null compris", async () => {
    const s = createMemoryAuditStore();
    const sec = { hsts: true, csp: false, xContentTypeOptions: true, xFrameOptions: false, referrerPolicy: true };
    await s.savePages([
      { page: page("/m", { simhash: "00ab12cd34ef5600", securityHeaders: sec, imagesLegacyFormat: 2, imagesWithoutSize: 1 }), links: [] },
      { page: page("/n"), links: [] },
    ]);
    const m = s.pages.get(B + "/m")!;
    expect([m.simhash, m.securityHeaders, m.imagesLegacyFormat, m.imagesWithoutSize]).toEqual(["00ab12cd34ef5600", sec, 2, 1]);
    const n = s.pages.get(B + "/n")!;
    expect(n.simhash ?? null).toBeNull();
    expect(n.securityHeaders ?? null).toBeNull();
  });
});
