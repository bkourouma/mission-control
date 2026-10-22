import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { FetchRequest, FetchResponse, FollowResult, GuardedFetcher, UrlNormalizer } from "./crawl-types";
import { loadSitemaps, parseSitemapXml, sitemapCandidates } from "./sitemap";

type Canned = { status: number; body?: string | Buffer; truncated?: boolean } | Error;

function fakeFetcher(table: Record<string, Canned>): GuardedFetcher & { calls: string[] } {
  const calls: string[] = [];
  const respond = (req: FetchRequest): FetchResponse => {
    calls.push(req.url);
    const entry = table[req.url];
    if (!entry) return mk(req.url, 404, Buffer.from("Introuvable"), false);
    if (entry instanceof Error) throw entry;
    return mk(req.url, entry.status, Buffer.from(entry.body ?? ""), entry.truncated ?? false);
  };
  const mk = (url: string, status: number, body: Buffer, truncated: boolean): FetchResponse => ({
    url,
    status,
    headers: {},
    body,
    bodyBytes: body.length,
    contentLength: body.length,
    truncated,
    elapsedMs: 1,
    ttfbMs: 1,
  });
  return {
    calls,
    async fetchOnce(req) {
      return respond(req);
    },
    async fetchFollow(req): Promise<FollowResult> {
      const response = respond(req);
      return { response, chain: [], finalUrl: req.url, loop: false, tooManyRedirects: false, leftDomain: null };
    },
    async assertAllowed() {},
  };
}

/** Normalisation de test : URL absolue http(s), sans fragment. */
const normalize: UrlNormalizer = (raw, base) => {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
};
const inScope = (url: string) => new URL(url).hostname === "x.test";

const urlset = (...locs: string[]) => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map((l) => `<url><loc>${l}</loc><lastmod>2026-01-01</lastmod></url>`).join("")}</urlset>`;
const index = (...locs: string[]) => `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map((l) => `<sitemap><loc>${l}</loc></sitemap>`).join("")}</sitemapindex>`;

const base = { normalize, inScope, maxUrls: 1000 };

describe("parseSitemapXml", () => {
  it("lit un urlset", () => {
    const r = parseSitemapXml(urlset("https://x.test/a", "https://x.test/b"));
    expect(r).toEqual({ kind: "urlset", locs: ["https://x.test/a", "https://x.test/b"] });
  });

  it("lit un index", () => {
    const r = parseSitemapXml(index("https://x.test/s1.xml", "https://x.test/s2.xml"));
    expect(r.kind).toBe("index");
    expect(r.locs).toEqual(["https://x.test/s1.xml", "https://x.test/s2.xml"]);
  });

  it("accepte un Buffer, un BOM, des entités, du CDATA et des espaces autour des adresses", () => {
    const xml = `﻿<urlset><url><loc>\n  https://x.test/a?x=1&amp;y=2 \n</loc></url><url><loc><![CDATA[https://x.test/c]]></loc></url></urlset>`;
    expect(parseSitemapXml(Buffer.from(xml)).locs).toEqual(["https://x.test/a?x=1&y=2", "https://x.test/c"]);
  });

  it("ignore les <loc> d'extensions (image, vidéo) et ceux hors <url>", () => {
    const xml = `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"><url><loc>https://x.test/a</loc><image:image><image:loc>https://x.test/i.png</image:loc></image:image></url><loc>https://x.test/orphelin</loc></urlset>`;
    expect(parseSitemapXml(xml).locs).toEqual(["https://x.test/a"]);
  });

  it("un urlset vide est valide", () => {
    expect(parseSitemapXml("<urlset></urlset>")).toEqual({ kind: "urlset", locs: [] });
  });

  it("accepte un fichier texte, une adresse par ligne", () => {
    const r = parseSitemapXml("https://x.test/a\r\nhttps://x.test/b\n\n");
    expect(r).toEqual({ kind: "urlset", locs: ["https://x.test/a", "https://x.test/b"] });
  });

  it("refuse HTML, vide, texte quelconque et XML étranger", () => {
    expect(parseSitemapXml("<!doctype html><html><body><loc>https://x.test/a</loc></body></html>").kind).toBe("invalid");
    expect(parseSitemapXml("").kind).toBe("invalid");
    expect(parseSitemapXml("   \n ").kind).toBe("invalid");
    expect(parseSitemapXml("Page introuvable").kind).toBe("invalid");
    expect(parseSitemapXml("https://x.test/a\nbonjour").kind).toBe("invalid");
    const rss = parseSitemapXml("<rss><channel><item><loc>https://x.test/a</loc></item></channel></rss>");
    expect(rss.kind).toBe("invalid");
    expect(rss.locs).toEqual([]);
    expect(rss.error).toBeTruthy();
  });

  it("borne le nombre d'adresses retenues par fichier", () => {
    const r = parseSitemapXml(urlset("https://x.test/1", "https://x.test/2", "https://x.test/3"), { maxLocs: 2 });
    expect(r.locs).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });

  it("lit un gros fichier sans erreur", () => {
    const locs = Array.from({ length: 20_000 }, (_, i) => `https://x.test/p/${i}`);
    expect(parseSitemapXml(urlset(...locs)).locs).toHaveLength(20_000);
  });
});

describe("sitemapCandidates", () => {
  it("renvoie les adresses déclarées", () => {
    expect(sitemapCandidates("https://x.test/", ["https://x.test/a.xml"])).toEqual(["https://x.test/a.xml"]);
  });
  it("à défaut, sitemap.xml puis sitemap_index.xml", () => {
    expect(sitemapCandidates("https://x.test/", [])).toEqual(["https://x.test/sitemap.xml", "https://x.test/sitemap_index.xml"]);
    expect(sitemapCandidates("pas une url", [])).toEqual([]);
  });
});

describe("loadSitemaps", () => {
  it("charge un urlset : adresses, entrée du sitemap", async () => {
    const fetcher = fakeFetcher({ "https://x.test/sitemap.xml": { status: 200, body: urlset("https://x.test/a", "https://x.test/b") } });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/sitemap.xml"], declared: ["https://x.test/sitemap.xml"] });
    expect([...r.urls]).toEqual(["https://x.test/a", "https://x.test/b"]);
    expect(r.truncated).toBe(false);
    expect(r.sitemaps).toEqual([
      { url: "https://x.test/sitemap.xml", found: true, urlCount: 2, status: 200, declaredInRobots: true, isIndex: false, error: null },
    ]);
  });

  it("charge un index sur 2 niveaux et totalise les enfants", async () => {
    const fetcher = fakeFetcher({
      "https://x.test/index.xml": { status: 200, body: index("https://x.test/n1.xml", "https://x.test/n2.xml") },
      "https://x.test/n1.xml": { status: 200, body: urlset("https://x.test/a", "https://x.test/b") },
      "https://x.test/n2.xml": { status: 200, body: index("https://x.test/n3.xml") },
      "https://x.test/n3.xml": { status: 200, body: urlset("https://x.test/c") },
    });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/index.xml"], declared: [] });
    expect([...r.urls].sort()).toEqual(["https://x.test/a", "https://x.test/b", "https://x.test/c"]);
    const byUrl = Object.fromEntries(r.sitemaps.map((s) => [s.url, s]));
    expect(byUrl["https://x.test/index.xml"]).toMatchObject({ isIndex: true, urlCount: 3, found: true, declaredInRobots: false });
    expect(byUrl["https://x.test/n2.xml"]).toMatchObject({ isIndex: true, urlCount: 1 });
    expect(byUrl["https://x.test/n1.xml"]).toMatchObject({ isIndex: false, urlCount: 2 });
    expect(r.sitemaps).toHaveLength(4);
  });

  it("décompresse un corps gzippé", async () => {
    const fetcher = fakeFetcher({ "https://x.test/s.xml.gz": { status: 200, body: gzipSync(Buffer.from(urlset("https://x.test/a"))) } });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/s.xml.gz"], declared: [] });
    expect([...r.urls]).toEqual(["https://x.test/a"]);
    expect(r.sitemaps[0]).toMatchObject({ found: true, urlCount: 1, error: null });
  });

  it("gzip corrompu : erreur consignée, rien de levé", async () => {
    const bad = Buffer.concat([Buffer.from([0x1f, 0x8b]), Buffer.from("pas du gzip du tout")]);
    const r = await loadSitemaps({ ...base, fetcher: fakeFetcher({ "https://x.test/s.gz": { status: 200, body: bad } }), starts: ["https://x.test/s.gz"], declared: [] });
    expect(r.sitemaps[0]).toMatchObject({ found: false, status: 200 });
    expect(r.sitemaps[0].error).toContain("Décompression");
  });

  it("contenu invalide (page HTML en 200) : non trouvé, erreur française", async () => {
    const fetcher = fakeFetcher({ "https://x.test/sitemap.xml": { status: 200, body: "<html><body>Accueil</body></html>" } });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/sitemap.xml"], declared: [] });
    expect(r.urls.size).toBe(0);
    expect(r.sitemaps[0]).toMatchObject({ found: false, status: 200, urlCount: null });
    expect(r.sitemaps[0].error).toContain("n'est pas un sitemap");
  });

  it("ignore les adresses hors portée, illisibles, et dédoublonne", async () => {
    const fetcher = fakeFetcher({
      "https://x.test/s.xml": {
        status: 200,
        body: urlset("https://x.test/a", "https://x.test/a#ancre", "https://autre.test/z", "/relative", "mailto:a@b.c", "https://x.test/a"),
      },
    });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/s.xml"], declared: [] });
    expect([...r.urls].sort()).toEqual(["https://x.test/a", "https://x.test/relative"]);
    expect(r.sitemaps[0].urlCount).toBe(6);
  });

  it("applique la portée d'un sous-dossier, tout en lisant un sitemap situé hors de ce dossier", async () => {
    const fetcher = fakeFetcher({ "https://x.test/sitemap.xml": { status: 200, body: urlset("https://x.test/blog/a", "https://x.test/boutique/b") } });
    const r = await loadSitemaps({ ...base, inScope: (u) => new URL(u).pathname.startsWith("/blog/"), fetcher, starts: ["https://x.test/sitemap.xml"], declared: [] });
    expect([...r.urls]).toEqual(["https://x.test/blog/a"]);
  });

  it("s'arrête au plafond avec truncated", async () => {
    const fetcher = fakeFetcher({ "https://x.test/s.xml": { status: 200, body: urlset("https://x.test/1", "https://x.test/2", "https://x.test/3", "https://x.test/4") } });
    const r = await loadSitemaps({ ...base, maxUrls: 2, fetcher, starts: ["https://x.test/s.xml"], declared: [] });
    expect(r.urls.size).toBe(2);
    expect(r.truncated).toBe(true);
  });

  it("pas de truncated quand le plafond est atteint pile", async () => {
    const fetcher = fakeFetcher({ "https://x.test/s.xml": { status: 200, body: urlset("https://x.test/1", "https://x.test/2", "https://x.test/2") } });
    const r = await loadSitemaps({ ...base, maxUrls: 2, fetcher, starts: ["https://x.test/s.xml"], declared: [] });
    expect(r.urls.size).toBe(2);
    expect(r.truncated).toBe(false);
  });

  it("le plafond arrête aussi les index (les sitemaps suivants ne sont pas lus)", async () => {
    const fetcher = fakeFetcher({
      "https://x.test/i.xml": { status: 200, body: index("https://x.test/n1.xml", "https://x.test/n2.xml") },
      "https://x.test/n1.xml": { status: 200, body: urlset("https://x.test/1", "https://x.test/2") },
      "https://x.test/n2.xml": { status: 200, body: urlset("https://x.test/3") },
    });
    const r = await loadSitemaps({ ...base, maxUrls: 1, fetcher, starts: ["https://x.test/i.xml"], declared: [] });
    expect(r.truncated).toBe(true);
    expect(fetcher.calls).not.toContain("https://x.test/n2.xml");
  });

  it("boucle d'index : chaque adresse n'est lue qu'une fois", async () => {
    const fetcher = fakeFetcher({
      "https://x.test/a.xml": { status: 200, body: index("https://x.test/b.xml", "https://x.test/a.xml") },
      "https://x.test/b.xml": { status: 200, body: index("https://x.test/a.xml", "https://x.test/c.xml#frag") },
      "https://x.test/c.xml": { status: 200, body: urlset("https://x.test/p") },
    });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/a.xml"], declared: [] });
    expect(fetcher.calls.filter((u) => u === "https://x.test/a.xml")).toHaveLength(1);
    expect(r.sitemaps.map((s) => s.url)).toEqual(["https://x.test/a.xml", "https://x.test/b.xml", "https://x.test/c.xml"]);
    expect([...r.urls]).toEqual(["https://x.test/p"]);
  });

  it("borne la profondeur et le nombre de sitemaps", async () => {
    const table: Record<string, Canned> = {};
    for (let i = 0; i < 10; i++) table[`https://x.test/l${i}.xml`] = { status: 200, body: index(`https://x.test/l${i + 1}.xml`) };
    const deep = await loadSitemaps({ ...base, fetcher: fakeFetcher(table), starts: ["https://x.test/l0.xml"], declared: [], maxDepth: 2 });
    expect(deep.sitemaps).toHaveLength(3);
    expect(deep.truncated).toBe(true);

    const many: Record<string, Canned> = { "https://x.test/i.xml": { status: 200, body: index(...Array.from({ length: 10 }, (_, i) => `https://x.test/c${i}.xml`)) } };
    for (let i = 0; i < 10; i++) many[`https://x.test/c${i}.xml`] = { status: 200, body: urlset(`https://x.test/p${i}`) };
    const wide = await loadSitemaps({ ...base, fetcher: fakeFetcher(many), starts: ["https://x.test/i.xml"], declared: [], maxSitemaps: 4 });
    expect(wide.sitemaps).toHaveLength(4);
    expect(wide.urls.size).toBe(3);
    expect(wide.truncated).toBe(true);
  });

  it("404 : entrée non trouvée, aucune adresse", async () => {
    const r = await loadSitemaps({ ...base, fetcher: fakeFetcher({}), starts: ["https://x.test/sitemap.xml"], declared: ["https://x.test/sitemap.xml"] });
    expect(r.urls.size).toBe(0);
    expect(r.sitemaps).toEqual([
      { url: "https://x.test/sitemap.xml", found: false, urlCount: null, status: 404, declaredInRobots: true, isIndex: false, error: "Le serveur a répondu par le code 404." },
    ]);
  });

  it("erreur réseau : consignée en français, jamais levée", async () => {
    const err = Object.assign(new Error("ECONNRESET secret"), { code: "TIMEOUT" });
    const r = await loadSitemaps({ ...base, fetcher: fakeFetcher({ "https://x.test/s.xml": err }), starts: ["https://x.test/s.xml"], declared: [] });
    expect(r.sitemaps[0]).toMatchObject({ found: false, status: null, urlCount: null });
    expect(r.sitemaps[0].error).toBe("Le sitemap n'a pas pu être récupéré (délai dépassé).");
  });

  it("sans déclaration : s'arrête au premier candidat trouvé", async () => {
    const fetcher = fakeFetcher({
      "https://x.test/sitemap.xml": { status: 200, body: urlset("https://x.test/a") },
      "https://x.test/sitemap_index.xml": { status: 200, body: urlset("https://x.test/b") },
    });
    const r = await loadSitemaps({ ...base, fetcher, starts: sitemapCandidates("https://x.test/", []), declared: [] });
    expect(fetcher.calls).toEqual(["https://x.test/sitemap.xml"]);
    expect([...r.urls]).toEqual(["https://x.test/a"]);
  });

  it("sans déclaration, essaie le second candidat si le premier manque", async () => {
    const fetcher = fakeFetcher({ "https://x.test/sitemap_index.xml": { status: 200, body: urlset("https://x.test/b") } });
    const r = await loadSitemaps({ ...base, fetcher, starts: sitemapCandidates("https://x.test/", []), declared: [] });
    expect(r.sitemaps.map((s) => [s.url, s.found])).toEqual([
      ["https://x.test/sitemap.xml", false],
      ["https://x.test/sitemap_index.xml", true],
    ]);
  });

  it("avec déclarations : charge tous les sitemaps déclarés", async () => {
    const fetcher = fakeFetcher({
      "https://x.test/a.xml": { status: 200, body: urlset("https://x.test/1") },
      "https://x.test/b.xml": { status: 200, body: urlset("https://x.test/2") },
    });
    const declared = ["https://x.test/a.xml", "https://x.test/b.xml"];
    const r = await loadSitemaps({ ...base, fetcher, starts: declared, declared });
    expect(r.urls.size).toBe(2);
    expect(r.sitemaps.every((s) => s.declaredInRobots)).toBe(true);
  });

  it("corps tronqué à 25 Mio : lu partiellement, truncated", async () => {
    const fetcher = fakeFetcher({ "https://x.test/s.xml": { status: 200, body: `<urlset><url><loc>https://x.test/a</loc></url><url><loc>https://x.test/b`, truncated: true } });
    const r = await loadSitemaps({ ...base, fetcher, starts: ["https://x.test/s.xml"], declared: [] });
    expect(r.truncated).toBe(true);
    expect(r.urls.has("https://x.test/a")).toBe(true);
  });
});
