import { describe, expect, it } from "vitest";
import { evaluateCertificate, inspectCertificate, certificateNames, type CertificateInfo } from "./crawl-facts-cert";
import { collectSiteFacts } from "./crawl-facts";
import type { CrawlSite, FetchRequest, FetchResponse, FollowResult, GuardedFetcher, ScopeMatcher, UrlNormalizer } from "./crawl-types";
import { AI_BOTS } from "./crawl-types";

// ───────────── Faux récupérateur ─────────────

type Canned =
  | { status: number; body?: string | Buffer; headers?: Record<string, string>; chain?: { url: string; status: number }[]; finalUrl?: string }
  | Error;

function fakeFetcher(table: Record<string, Canned>): GuardedFetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  return {
    calls,
    async fetchOnce() {
      throw new Error("non utilisé");
    },
    async fetchFollow(req): Promise<FollowResult> {
      calls.push(req);
      const entry = table[req.url] ?? { status: 404, body: "Introuvable" };
      if (entry instanceof Error) throw entry;
      const body = Buffer.from(entry.body ?? "");
      const response: FetchResponse = {
        url: entry.finalUrl ?? req.url,
        status: entry.status,
        headers: entry.headers ?? { "content-type": "text/plain" },
        body,
        bodyBytes: body.length,
        contentLength: body.length,
        truncated: false,
        elapsedMs: 1,
        ttfbMs: 1,
      };
      return { response, chain: entry.chain ?? [], finalUrl: entry.finalUrl ?? req.url, loop: false, tooManyRedirects: false, leftDomain: null };
    },
    async assertAllowed() {},
  };
}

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

const site: CrawlSite = { id: "s1", domain: "x.test", scope: "DOMAIN", scopeValue: "x.test" } as CrawlSite;
const scope: ScopeMatcher = {
  inDomain: (u) => new URL(u).hostname.replace(/^www\./, "") === "x.test",
  inScope: (u) => new URL(u).hostname.replace(/^www\./, "") === "x.test",
  startUrl: "https://x.test/",
  originUrl: "https://x.test/",
};

const goodCert: CertificateInfo = { valid: true, validUntil: new Date("2030-01-01T00:00:00Z"), hostnameMatch: true, subjectNames: ["x.test"], issuer: "Autorité", error: null };
const okInspector = async () => goodCert;

const urlset = (...locs: string[]) => `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;

const ROBOTS_OK = ["User-agent: *", "Disallow: /prive/", "Crawl-delay: 3", "", "User-agent: GPTBot", "Disallow: /", "", "User-agent: CCBot", "Disallow: /", "Sitemap: https://x.test/sitemap-pages.xml"].join("\n");

const baseTable = (): Record<string, Canned> => ({
  "https://x.test/robots.txt": { status: 200, body: ROBOTS_OK },
  "https://x.test/sitemap-pages.xml": { status: 200, body: urlset("https://x.test/a", "https://x.test/b") },
  "http://x.test/": { status: 200, body: "", chain: [{ url: "http://x.test/", status: 301 }], finalUrl: "https://x.test/" },
});

const run = (table: Record<string, Canned>, extra: Partial<Parameters<typeof collectSiteFacts>[0]> = {}) =>
  collectSiteFacts({ fetcher: fakeFetcher(table), site, scope, normalize, respectRobots: true, maxSitemapUrls: 1000, certificateInspector: okInspector, ...extra });

// ───────────── collectSiteFacts ─────────────

describe("collectSiteFacts : robots.txt", () => {
  it("assemble les faits d'un robots.txt complet", async () => {
    const r = await run(baseTable());
    expect(r.facts.scopeDomain).toBe("x.test");
    expect(r.facts.robotsTxt).toMatchObject({
      present: true,
      valid: true,
      status: 200,
      fetchError: null,
      isHtml: false,
      syntaxErrors: [],
      sitemapsDeclared: ["https://x.test/sitemap-pages.xml"],
      crawlDelay: 3,
      blocksAll: false,
      aiBots: { gptbot: true, claudebot: false, perplexitybot: false, "google-extended": false, ccbot: true },
    });
    expect(r.facts.robotsTxt.bytes).toBe(Buffer.byteLength(ROBOTS_OK));
    expect(r.facts.robotsTxt.text).toBe(ROBOTS_OK);
    expect(Object.keys(r.facts.robotsTxt.aiBots ?? {})).toEqual(Object.keys(AI_BOTS));
    expect(r.robots.isAllowed("https://x.test/prive/a")).toBe(false);
    expect(r.robots.isAllowed("https://x.test/public")).toBe(true);
    expect(r.robots.crawlDelay).toBe(3);
  });

  it("coupe le texte du robots.txt à 20 000 caractères", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 200, body: `User-agent: *\n${"# commentaire\n".repeat(5000)}` };
    const r = await run(table);
    expect(r.facts.robotsTxt.text).toHaveLength(20_000);
    expect(r.facts.robotsTxt.valid).toBe(true);
  });

  it("limite les erreurs de syntaxe à 20 et invalide le fichier", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 200, body: `User-agent: *\n${Array.from({ length: 30 }, (_, i) => `bidon${i}: x`).join("\n")}` };
    const r = await run(table);
    expect(r.facts.robotsTxt.present).toBe(true);
    expect(r.facts.robotsTxt.valid).toBe(false);
    expect(r.facts.robotsTxt.syntaxErrors).toHaveLength(20);
    expect(r.facts.robotsTxt.syntaxErrors![0]).toEqual({ line: 2, text: "bidon0: x" });
  });

  it("« Disallow: / » pour tous : blocksAll, et nos pages sont refusées", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 200, body: "User-agent: *\nDisallow: /" };
    const r = await run(table);
    expect(r.facts.robotsTxt.blocksAll).toBe(true);
    expect(Object.values(r.facts.robotsTxt.aiBots ?? {})).toEqual([true, true, true, true, true]);
    expect(r.robots.isAllowed("https://x.test/")).toBe(false);
  });

  it("404 : absent, sans restriction, sitemap par défaut cherché", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 404, body: "Introuvable" };
    table["https://x.test/sitemap.xml"] = { status: 200, body: urlset("https://x.test/z") };
    const r = await run(table);
    expect(r.facts.robotsTxt).toMatchObject({ present: false, valid: false, status: 404, text: null, bytes: null, sitemapsDeclared: [], blocksAll: false, crawlDelay: null });
    expect(r.robots.isAllowed("https://x.test/prive/a")).toBe(true);
    expect([...r.sitemapUrls]).toEqual(["https://x.test/z"]);
    expect(r.facts.sitemaps[0]).toMatchObject({ url: "https://x.test/sitemap.xml", found: true, declaredInRobots: false });
  });

  it("5xx : absent avec statut et erreur, tout autorisé", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 503, body: "User-agent: *\nDisallow: /" };
    const r = await run(table);
    expect(r.facts.robotsTxt).toMatchObject({ present: false, valid: false, status: 503, text: null });
    expect(r.facts.robotsTxt.fetchError).toContain("503");
    expect(r.robots.isAllowed("https://x.test/")).toBe(true);
    expect(r.facts.robotsTxt.blocksAll).toBe(false);
  });

  it("page HTML à la place du fichier : isHtml, absent, jamais analysé", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 200, body: "<html><body>Accueil</body></html>", headers: { "content-type": "text/html" } };
    const r = await run(table);
    expect(r.facts.robotsTxt).toMatchObject({ present: false, valid: false, isHtml: true, status: 200, text: null });
    expect(r.robots.isAllowed("https://x.test/")).toBe(true);
  });

  it("erreur réseau : statut nul et erreur en français", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = Object.assign(new Error("boum"), { code: "TIMEOUT" });
    const r = await run(table);
    expect(r.facts.robotsTxt).toMatchObject({ present: false, status: null, bytes: null });
    expect(r.facts.robotsTxt.fetchError).toContain("délai dépassé");
  });

  it("respectRobots faux : accès libre, faits complets", async () => {
    const r = await run(baseTable(), { respectRobots: false });
    expect(r.robots.isAllowed("https://x.test/prive/a")).toBe(true);
    expect(r.robots.crawlDelay).toBeNull();
    expect(r.facts.robotsTxt.crawlDelay).toBe(3);
    expect(r.facts.robotsTxt.aiBots?.gptbot).toBe(true);
  });

  it("le jeton de l'audit prime sur « * » pour l'accès et le délai", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 200, body: "User-agent: *\nDisallow: /\nCrawl-delay: 9\n\nUser-agent: MissionControlAudit\nAllow: /\nCrawl-delay: 1" };
    const r = await run(table);
    expect(r.robots.isAllowed("https://x.test/page")).toBe(true);
    expect(r.robots.crawlDelay).toBe(1);
    expect(r.facts.robotsTxt.crawlDelay).toBe(1);
    expect(r.facts.robotsTxt.blocksAll).toBe(true); // « * » bloque tout, même si notre robot est autorisé
  });
});

describe("collectSiteFacts : sitemaps", () => {
  it("charge un index déclaré et ses enfants", async () => {
    const table = baseTable();
    table["https://x.test/robots.txt"] = { status: 200, body: "User-agent: *\nSitemap: https://x.test/index.xml\nSitemap: /relatif.xml" };
    table["https://x.test/index.xml"] = { status: 200, body: `<sitemapindex><sitemap><loc>https://x.test/n1.xml</loc></sitemap></sitemapindex>` };
    table["https://x.test/n1.xml"] = { status: 200, body: urlset("https://x.test/a", "https://x.test/b", "https://autre.test/c") };
    const r = await run(table);
    expect(r.facts.robotsTxt.sitemapsDeclared).toEqual(["https://x.test/index.xml", "https://x.test/relatif.xml"]);
    expect([...r.sitemapUrls].sort()).toEqual(["https://x.test/a", "https://x.test/b"]);
    expect(r.facts.sitemaps.map((s) => [s.url, s.found, s.isIndex, s.urlCount, s.declaredInRobots])).toEqual([
      ["https://x.test/index.xml", true, true, 3, true],
      ["https://x.test/n1.xml", true, false, 3, false],
      ["https://x.test/relatif.xml", false, false, null, true],
    ]);
    expect(r.facts.sitemaps[2]).toMatchObject({ status: 404, error: expect.stringContaining("404") });
    expect(r.sitemapTruncated).toBe(false);
  });

  it("sitemap déclaré en 404 : trouvé = faux, statut conservé", async () => {
    const table = baseTable();
    delete table["https://x.test/sitemap-pages.xml"];
    const r = await run(table);
    expect(r.facts.sitemaps).toHaveLength(1);
    expect(r.facts.sitemaps[0]).toMatchObject({ found: false, status: 404, declaredInRobots: true });
    expect(r.sitemapUrls.size).toBe(0);
  });

  it("plafond d'adresses : sitemapTruncated", async () => {
    const r = await run(baseTable(), { maxSitemapUrls: 1 });
    expect(r.sitemapUrls.size).toBe(1);
    expect(r.sitemapTruncated).toBe(true);
  });
});

describe("collectSiteFacts : HTTP vers HTTPS", () => {
  it("301 vers https", async () => {
    const r = await run(baseTable());
    expect(r.facts.http).toEqual({ homeHttpStatus: 301, redirectsToHttps: true, redirectStatus: 301, error: null });
    expect(r.facts.httpRedirectsToHttps).toBe(true);
  });

  it("302 vers https", async () => {
    const table = baseTable();
    table["http://x.test/"] = { status: 200, chain: [{ url: "http://x.test/", status: 302 }, { url: "https://x.test/", status: 301 }], finalUrl: "https://www.x.test/" };
    const r = await run(table);
    expect(r.facts.http).toMatchObject({ homeHttpStatus: 302, redirectStatus: 302, redirectsToHttps: true });
  });

  it("aucune redirection : la version http répond directement", async () => {
    const table = baseTable();
    table["http://x.test/"] = { status: 200, body: "<html>" };
    const r = await run(table);
    expect(r.facts.http).toEqual({ homeHttpStatus: 200, redirectsToHttps: false, redirectStatus: null, error: null });
    expect(r.facts.httpRedirectsToHttps).toBe(false);
  });

  it("redirection qui reste en http : pas de passage en https", async () => {
    const table = baseTable();
    table["http://x.test/"] = { status: 200, chain: [{ url: "http://x.test/", status: 301 }], finalUrl: "http://www.x.test/" };
    const r = await run(table);
    expect(r.facts.http).toMatchObject({ redirectStatus: 301, redirectsToHttps: false });
  });

  it("la vérification utilise le récupérateur sans identifiants quand il est fourni", async () => {
    const principal = fakeFetcher(baseTable());
    const sans = fakeFetcher(baseTable());
    const r = await collectSiteFacts({ fetcher: principal, httpCheckFetcher: sans, site, scope, normalize, respectRobots: true, maxSitemapUrls: 1000, certificateInspector: okInspector });
    expect(r.facts.http?.redirectsToHttps).toBe(true);
    expect(sans.calls.map((c) => c.url)).toEqual(["http://x.test/"]);
    expect(principal.calls.some((c) => c.url.startsWith("http://"))).toBe(false);
  });

  it("erreur de connexion : résultat nul et message français", async () => {
    const table = baseTable();
    table["http://x.test/"] = Object.assign(new Error("ECONNREFUSED"), { code: "CONNECT" });
    const r = await run(table);
    expect(r.facts.http).toMatchObject({ homeHttpStatus: null, redirectsToHttps: null, redirectStatus: null });
    expect(r.facts.http?.error).toContain("connexion impossible");
    expect(r.facts.httpRedirectsToHttps).toBeNull();
  });

  it("site en http : rien n'est vérifié, pas de certificat", async () => {
    let inspected = false;
    const fetcher = fakeFetcher({ "http://x.test/robots.txt": { status: 404 } });
    const r = await collectSiteFacts({
      fetcher,
      site,
      scope: { ...scope, originUrl: "http://x.test/", startUrl: "http://x.test/" },
      normalize,
      respectRobots: true,
      maxSitemapUrls: 10,
      certificateInspector: async () => {
        inspected = true;
        return goodCert;
      },
    });
    expect(r.facts.http).toEqual({ homeHttpStatus: null, redirectsToHttps: null, redirectStatus: null, error: null });
    expect(r.facts.httpRedirectsToHttps).toBeNull();
    expect(r.facts.certificate).toBeNull();
    expect(inspected).toBe(false);
    expect(fetcher.calls.some((c) => c.url === "http://x.test/")).toBe(false);
  });
});

describe("collectSiteFacts : certificat et forme des faits", () => {
  it("transmet le certificat de l'inspecteur injecté", async () => {
    const r = await run(baseTable());
    expect(r.facts.certificate).toEqual(goodCert);
  });

  it("un inspecteur qui lève devient un certificat invalide avec erreur", async () => {
    const r = await run(baseTable(), {
      certificateInspector: async () => {
        throw new Error("secret=abc");
      },
    });
    expect(r.facts.certificate).toMatchObject({ valid: false, validUntil: null });
    expect(r.facts.certificate?.error).toBe("Le certificat n'a pas pu être inspecté.");
  });

  it("forme complète du type et JSON sans donnée secrète", async () => {
    const r = await run(baseTable());
    const json = JSON.parse(JSON.stringify(r.facts)) as { robotsTxt: object; sitemaps: object[]; certificate: { validUntil: string } };
    expect(Object.keys(json).sort()).toEqual(["certificate", "http", "httpRedirectsToHttps", "robotsTxt", "scopeDomain", "sitemaps"]);
    expect(Object.keys(json.robotsTxt).sort()).toEqual(
      ["aiBots", "blocksAll", "bytes", "crawlDelay", "fetchError", "isHtml", "present", "sitemapsDeclared", "status", "syntaxErrors", "text", "valid"].sort(),
    );
    expect(Object.keys(json.sitemaps[0]).sort()).toEqual(["declaredInRobots", "error", "found", "isIndex", "status", "url", "urlCount"]);
    expect(Object.keys(json.certificate).sort()).toEqual(["error", "hostnameMatch", "issuer", "subjectNames", "valid", "validUntil"]);
    expect(json.certificate.validUntil).toBe("2030-01-01T00:00:00.000Z");
    const text = JSON.stringify(json);
    expect(text).not.toMatch(/authorization|password|motDePasse|cookie|token|secret/i);
  });
});

// ───────────── Certificat ─────────────

describe("evaluateCertificate", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  const cert = (over: Record<string, unknown> = {}) => ({
    subject: { CN: "x.test" },
    issuer: { O: "Let's Encrypt", CN: "R11" },
    subjectaltname: "DNS:x.test, DNS:www.x.test",
    valid_to: "Jan  1 00:00:00 2027 GMT",
    ...over,
  });

  it("certificat valide", () => {
    const r = evaluateCertificate("x.test", cert(), true, null, now);
    expect(r).toEqual({ valid: true, validUntil: new Date("2027-01-01T00:00:00Z"), hostnameMatch: true, subjectNames: ["x.test", "www.x.test"], issuer: "Let's Encrypt", error: null });
  });

  it("expiré : invalide, message avec la date", () => {
    const r = evaluateCertificate("x.test", cert({ valid_to: "Jan  1 00:00:00 2026 GMT" }), false, "CERT_HAS_EXPIRED", now);
    expect(r.valid).toBe(false);
    expect(r.validUntil?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(r.error).toBe("Le certificat a expiré le 2026-01-01.");
  });

  it("expiré même si le magasin l'avait accepté (horloge)", () => {
    const r = evaluateCertificate("x.test", cert({ valid_to: "Jan  1 00:00:00 2026 GMT" }), true, null, now);
    expect(r.valid).toBe(false);
    expect(r.error).toContain("expiré");
  });

  it("bientôt expiré : reste valide, la date permet au contrôle de décider", () => {
    const r = evaluateCertificate("x.test", cert({ valid_to: "Jun 15 00:00:00 2026 GMT" }), true, null, now);
    expect(r.valid).toBe(true);
    expect((r.validUntil!.getTime() - now.getTime()) / 86_400_000).toBe(14);
  });

  it("nom non couvert", () => {
    const r = evaluateCertificate("x.test", cert({ subject: { CN: "autre.test" }, subjectaltname: "DNS:autre.test" }), false, "ERR_TLS_CERT_ALTNAME_INVALID", now);
    expect(r).toMatchObject({ valid: false, hostnameMatch: false, subjectNames: ["autre.test"], error: "Le certificat ne couvre pas ce domaine." });
  });

  it("joker couvrant le domaine", () => {
    const r = evaluateCertificate("blog.x.test", cert({ subject: { CN: "*.x.test" }, subjectaltname: "DNS:*.x.test" }), true, null, now);
    expect(r.hostnameMatch).toBe(true);
    expect(r.valid).toBe(true);
    const nu = evaluateCertificate("x.test", cert({ subject: { CN: "*.x.test" }, subjectaltname: "DNS:*.x.test" }), true, null, now);
    expect(nu.hostnameMatch).toBe(false);
  });

  it("chaîne non approuvée (auto-signé) : invalide malgré date et nom corrects", () => {
    const r = evaluateCertificate("x.test", cert(), false, "DEPTH_ZERO_SELF_SIGNED_CERT", now);
    expect(r).toMatchObject({ valid: false, hostnameMatch: true, error: "Le certificat est auto-signé." });
    expect(evaluateCertificate("x.test", cert(), false, "AUTRE_CODE", now).error).toContain("n'est pas approuvé");
  });

  it("aucun certificat", () => {
    expect(evaluateCertificate("x.test", {}, false, null, now)).toMatchObject({ valid: false, validUntil: null, hostnameMatch: null, subjectNames: [] });
    expect(evaluateCertificate("x.test", null, false, null, now).error).toContain("Aucun certificat");
  });

  it("date de fin illisible : invalide avec message", () => {
    const r = evaluateCertificate("x.test", cert({ valid_to: "n'importe quoi" }), true, null, now);
    expect(r.valid).toBe(false);
    expect(r.validUntil).toBeNull();
    expect(r.error).toContain("illisible");
  });

  it("certificateNames : SAN puis CN, sans doublon, ignore les adresses IP", () => {
    expect(certificateNames({ subject: { CN: ["x.test", "y.test"] }, subjectaltname: "DNS:x.test, IP Address:1.2.3.4, DNS:z.test" })).toEqual(["x.test", "z.test", "y.test"]);
    expect(certificateNames({})).toEqual([]);
  });
});

describe("inspectCertificate", () => {
  it("refuse une adresse de bouclage sans ouvrir de connexion", async () => {
    const r = await inspectCertificate("127.0.0.1", { timeoutMs: 2000 });
    expect(r).toMatchObject({ valid: false, validUntil: null, hostnameMatch: null });
    expect(r.error).toContain("non publique");
  });

  it("refuse un nom qui se résout vers une adresse privée (localhost)", async () => {
    const r = await inspectCertificate("localhost", { timeoutMs: 3000 });
    expect(r.valid).toBe(false);
    expect(r.error).toContain("non publique");
  });
});
