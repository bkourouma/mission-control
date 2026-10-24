import { describe, expect, it } from "vitest";
import { loadPageSelection, selectFromAudit, selectFromSitemap, type AuditPageRow } from "./select";
import { PAGE_SCAN_MAX_PAGES } from "./types";

function row(url: string, over: Partial<AuditPageRow> = {}): AuditPageRow {
  return {
    url,
    finalUrl: null,
    statusCode: 200,
    indexable: true,
    title: `Titre ${url}`,
    wordCount: 300,
    contentHash: null,
    inlinks: 1,
    depth: 1,
    ...over,
  };
}
const site = { id: "s1", domain: "exemple.net", scope: "DOMAIN", scopeValue: "" };

describe("selectFromAudit", () => {
  it("écarte statut, indexable, mots < 80 et adresses non http", () => {
    const out = selectFromAudit(
      [
        row("https://exemple.net/ok"),
        row("https://exemple.net/404", { statusCode: 404 }),
        row("https://exemple.net/null", { statusCode: null }),
        row("https://exemple.net/noindex", { indexable: false }),
        row("https://exemple.net/court", { wordCount: 79 }),
        row("https://exemple.net/vide", { wordCount: null }),
        row("ftp://exemple.net/x"),
        row("n'importe quoi"),
        row("https://exemple.net/80", { wordCount: 80 }),
      ],
      100,
    );
    expect(out.map((p) => p.url).sort()).toEqual(["https://exemple.net/80", "https://exemple.net/ok"]);
  });

  it("trie par liens entrants décroissants, profondeur croissante (null en dernier), puis adresse", () => {
    const out = selectFromAudit(
      [
        row("https://exemple.net/d", { inlinks: 1, depth: null }),
        row("https://exemple.net/c", { inlinks: 1, depth: 2 }),
        row("https://exemple.net/b", { inlinks: 1, depth: 1 }),
        row("https://exemple.net/a", { inlinks: 1, depth: 1 }),
        row("https://exemple.net/top", { inlinks: 9, depth: 5 }),
      ],
      100,
    );
    expect(out.map((p) => p.url.replace("https://exemple.net/", ""))).toEqual(["top", "a", "b", "c", "d"]);
  });

  it("recopie titre, mots et empreinte", () => {
    const [p] = selectFromAudit([row("https://exemple.net/a", { title: "Accueil", wordCount: 321, contentHash: "h1" })], 5);
    expect(p).toEqual({ url: "https://exemple.net/a", title: "Accueil", wordCount: 321, contentHash: "h1", twins: [] });
  });

  it("applique le plafond", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`https://exemple.net/p${i}`));
    expect(selectFromAudit(rows, 4)).toHaveLength(4);
  });

  it("regroupe les doublons exacts en jumelles", () => {
    const out = selectFromAudit(
      [
        row("https://exemple.net/a", { inlinks: 5, contentHash: "H" }),
        row("https://exemple.net/b", { inlinks: 3, contentHash: "H", wordCount: 250, title: "B" }),
        row("https://exemple.net/c", { inlinks: 1, contentHash: "" }),
        row("https://exemple.net/d", { inlinks: 1, contentHash: "" }),
      ],
      100,
    );
    expect(out.map((p) => p.url)).toEqual(["https://exemple.net/a", "https://exemple.net/c", "https://exemple.net/d"]);
    expect(out[0].twins).toEqual([{ url: "https://exemple.net/b", title: "B", wordCount: 250 }]);
  });

  it("compte une jumelle dans le plafond", () => {
    const out = selectFromAudit(
      [
        row("https://exemple.net/a", { inlinks: 9, contentHash: "H" }),
        row("https://exemple.net/b", { inlinks: 8, contentHash: "H" }),
        row("https://exemple.net/c", { inlinks: 7 }),
        row("https://exemple.net/d", { inlinks: 6 }),
      ],
      3,
    );
    const total = out.reduce((n, p) => n + 1 + p.twins.length, 0);
    expect(total).toBe(3);
    expect(out.map((p) => p.url)).toEqual(["https://exemple.net/a", "https://exemple.net/c"]);
  });
});

describe("selectFromSitemap", () => {
  it("garde les adresses http(s) uniques, sans fragment, dans l'ordre, au plus max", () => {
    const out = selectFromSitemap(
      new Set(["https://exemple.net/a#x", "https://exemple.net/a", "mailto:x@y.z", "https://exemple.net/b", "https://exemple.net/c"]),
      2,
    );
    expect(out.map((p) => p.url)).toEqual(["https://exemple.net/a", "https://exemple.net/b"]);
    expect(out[0]).toEqual({ url: "https://exemple.net/a", title: null, wordCount: 0, contentHash: null, twins: [] });
  });
});

describe("loadPageSelection", () => {
  it("utilise l'audit quand il a des pages éligibles", async () => {
    const sel = await loadPageSelection(site, {
      loadAuditPages: async () => [row("https://exemple.net/a")],
      loadSitemapUrls: async () => {
        throw new Error("ne doit pas être appelé");
      },
    });
    expect(sel.origin).toBe("audit");
    expect(sel.pages).toHaveLength(1);
  });

  it("se replie sur le sitemap sans audit", async () => {
    const sel = await loadPageSelection(site, {
      loadAuditPages: async () => null,
      loadSitemapUrls: async () => ["https://exemple.net/s1", "https://exemple.net/s2"],
    });
    expect(sel.origin).toBe("sitemap");
    expect(sel.pages.map((p) => p.url)).toEqual(["https://exemple.net/s1", "https://exemple.net/s2"]);
  });

  it("se replie sur le sitemap si l'audit n'a aucune page éligible", async () => {
    const sel = await loadPageSelection(site, {
      loadAuditPages: async () => [row("https://exemple.net/x", { statusCode: 500 })],
      loadSitemapUrls: async () => ["https://exemple.net/s1"],
    });
    expect(sel.origin).toBe("sitemap");
    expect(sel.pages).toHaveLength(1);
  });

  it("renvoie une sélection vide si rien n'est disponible", async () => {
    const sel = await loadPageSelection(site, { loadAuditPages: async () => [], loadSitemapUrls: async () => [] });
    expect(sel).toEqual({ origin: "sitemap", pages: [] });
  });

  it("plafonne à PAGE_SCAN_MAX_PAGES", async () => {
    const sel = await loadPageSelection(site, {
      loadAuditPages: async () => Array.from({ length: 150 }, (_, i) => row(`https://exemple.net/p${i}`)),
    });
    expect(sel.pages).toHaveLength(PAGE_SCAN_MAX_PAGES);
  });
});
