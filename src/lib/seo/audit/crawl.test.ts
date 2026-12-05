import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CRAWL_TIME_BUDGET_MS, DEFAULT_CRAWL_LIMITS, formatPageCount, runCrawl, type CrawlTestOverrides } from "./crawl";
import { htmlPage, startTestSite, testExternalFetcher, testFetcher, TEST_DOMAIN, type TestRoutes, type TestSite } from "./crawl-testkit";
import type {
  AuditStore,
  CrawlContext,
  CrawlLimits,
  CrawlResult,
  CrawlSite,
  FetchRequest,
  FetchResponse,
  FollowResult,
  GuardedFetcher,
  PageBatchItem,
  PageRenderer,
} from "./crawl-types";
import { createGuardedFetcher } from "./fetch-guard";
import { createMemoryAuditStore, type MemoryAuditStore } from "./persist-memory";
import { DEFAULT_AUDIT_SETTINGS, type AuditSettingsDto } from "./types-settings";

// Tous les tests parlent à des serveurs locaux 127.0.0.1 ou à un faux récupérateur : aucune requête vers Internet.

// ───────────── Aides ─────────────

const stubCertificate: CrawlTestOverrides["certificateInspector"] = async () => ({
  valid: true,
  validUntil: null,
  hostnameMatch: true,
  subjectNames: [],
  issuer: null,
  error: null,
});

/** Horloge virtuelle : `sleep` fait avancer `now`, les attentes demandées sont gardées. */
function virtualClock() {
  let t = 1_000_000;
  const waits: number[] = [];
  return {
    waits,
    now: () => t,
    sleep: async (ms: number) => {
      waits.push(ms);
      t += ms;
    },
  };
}

/** Magasin en mémoire qui garde la trace des lots reçus. */
function spyStore() {
  const mem: MemoryAuditStore = createMemoryAuditStore();
  const batches: PageBatchItem[][] = [];
  let finalizeCalls = 0;
  const store: AuditStore = {
    async savePages(items) {
      batches.push([...items]);
      await mem.savePages(items);
    },
    async finalizeLinks() {
      finalizeCalls++;
      return mem.finalizeLinks();
    },
  };
  return { store, mem, batches, finalizeCalls: () => finalizeCalls };
}

const siteOf = (domain = TEST_DOMAIN): CrawlSite => ({ id: "s1", domain, scope: "DOMAIN", scopeValue: domain });

type RunOptions = {
  settings?: Partial<AuditSettingsDto>;
  limits?: Partial<CrawlLimits>;
  renderer?: PageRenderer | null;
  externalFetcher?: GuardedFetcher | null;
  fetcher?: GuardedFetcher;
  plainFetcher?: GuardedFetcher | null;
  shouldCancel?: CrawlContext["shouldCancel"];
  onProgress?: CrawlContext["onProgress"];
  crawlSite?: CrawlSite;
  overrides?: CrawlTestOverrides;
};

async function crawl(site: TestSite | null, o: RunOptions = {}) {
  const spy = spyStore();
  const clock = virtualClock();
  const ctx: CrawlContext = {
    auditId: "a1",
    site: o.crawlSite ?? siteOf(),
    settings: { ...DEFAULT_AUDIT_SETTINGS, ...o.settings },
    store: spy.store,
    fetcher: o.fetcher ?? testFetcher(TEST_DOMAIN, site?.port),
    renderer: o.renderer ?? null,
    externalFetcher: o.externalFetcher ?? null,
    ...(o.plainFetcher !== undefined ? { plainFetcher: o.plainFetcher } : {}),
    bot: "DESKTOP",
    sleep: clock.sleep,
    now: clock.now,
    shouldCancel: o.shouldCancel,
    onProgress: o.onProgress,
    limits: o.limits,
  };
  const overrides: CrawlTestOverrides = { ...(site ? { originUrl: `${site.url}/` } : {}), certificateInspector: stubCertificate, ...o.overrides };
  const result = await runCrawl(ctx, overrides);
  return { ...spy, clock, result };
}

async function withSite<T>(routes: TestRoutes, fn: (site: TestSite) => Promise<T>): Promise<T> {
  const site = await startTestSite(routes);
  try {
    return await fn(site);
  } finally {
    await site.close();
  }
}

// ───────────── Le site de test principal ─────────────

function mainRoutes(): TestRoutes {
  const css = "a".repeat(1000);
  return {
    "/": htmlPage({
      title: "Accueil",
      links: [
        "/a", "/b", "/redir301", "/redir302", "/chain1", "/loop1", "/out", "/missing", "/err500", "/slow", "/private/secret",
        "/dir/page?utm_source=x", "/dir/page", "/res", "/res2", "/jsonld", "/doc.pdf", "/x-noindex", "https://autre.test/ext",
      ],
      body: '<a href="/nf" rel="nofollow">Page nofollow</a>',
    }),
    "/a": htmlPage({ title: "Page A", links: ["/b", "/deep1"] }),
    "/b": htmlPage({ title: "Page B" }),
    "/nf": htmlPage({ title: "Page nofollow" }),
    "/deep1": htmlPage({ title: "Profonde 1", links: ["/deep2"] }),
    "/deep2": htmlPage({ title: "Profonde 2", links: ["/deep3"] }),
    "/deep3": htmlPage({ title: "Profonde 3" }),
    "/redir301": { status: 301, headers: { location: "/a" } },
    "/redir302": { status: 302, headers: { location: "/b" } },
    "/chain1": { status: 301, headers: { location: "/chain2" } },
    "/chain2": { status: 302, headers: { location: "/chain3" } },
    "/chain3": { status: 301, headers: { location: "/final" } },
    "/final": htmlPage({ title: "Page finale" }),
    "/loop1": { status: 302, headers: { location: "/loop2" } },
    "/loop2": { status: 302, headers: { location: "/loop1" } },
    "/out": { status: 301, headers: { location: "http://autre.test:9/ailleurs" } },
    "/err500": { status: 500, body: "<html><title>Erreur</title></html>" },
    "/slow": { delayMs: 120, body: htmlPage({ title: "Lente" }) },
    "/private/secret": htmlPage({ title: "Secret" }),
    "/dir/page": htmlPage({ title: "Dossier" }),
    "/res": htmlPage({ title: "Ressources", head: '<link rel="stylesheet" href="/s.css"><script src="/app.js"></script>', body: '<img src="/img.png" alt="">' }),
    "/res2": htmlPage({ title: "Ressources 2", head: '<link rel="stylesheet" href="/s.css">' }),
    "/s.css": { type: "text/css", body: css },
    "/app.js": { type: "application/javascript", body: "b".repeat(2000) },
    "/img.png": { type: "image/png", body: Buffer.alloc(3000) },
    "/jsonld": htmlPage({
      title: "Balisage",
      head: [
        '<link rel="canonical" href="/jsonld">',
        '<link rel="alternate" hreflang="en" href="/jsonld-en">',
        '<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>',
        '<script type="application/ld+json">{oops</script>',
      ].join(""),
    }),
    "/doc.pdf": { type: "application/pdf", body: "abc" },
    "/x-noindex": { headers: { "x-robots-tag": "noindex" }, body: htmlPage({ title: "Noindex" }) },
    "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /private/\nSitemap: {{origin}}/sitemap_index.xml\n" },
    "/sitemap_index.xml": {
      type: "application/xml",
      body: '<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>{{origin}}/sitemap-1.xml</loc></sitemap></sitemapindex>',
    },
    "/sitemap-1.xml": {
      type: "application/xml",
      body: '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>{{origin}}/</loc></url><url><loc>{{origin}}/a</loc></url><url><loc>{{origin}}/orphan</loc></url><url><loc>{{origin}}/gone</loc></url></urlset>',
    },
    "/orphan": htmlPage({ title: "Orpheline" }),
  };
}

describe("runCrawl : site de test complet", () => {
  let site: TestSite;
  let run: Awaited<ReturnType<typeof crawl>>;
  const page = (path: string) => run.mem.pages.get(site.at(path));

  beforeAll(async () => {
    site = await startTestSite(mainRoutes());
    run = await crawl(site, { settings: { stripParams: ["utm_*"] } });
  }, 30_000);
  afterAll(async () => {
    await site.close();
  });

  it("se termine et compte les pages", () => {
    expect(run.result.outcome).toBe("completed");
    expect(run.result.limitReached).toBe(false);
    expect(run.result.pagesCrawled).toBeGreaterThan(20);
    expect(run.result.pagesDiscovered).toBeGreaterThanOrEqual(run.result.pagesCrawled);
    expect(run.result.externalProbes).toBe(0); // pas de récupérateur externe
    expect(run.finalizeCalls()).toBe(1);
  });

  it("calcule la profondeur en clics (0 pour l'accueil, +1 par clic)", () => {
    expect(page("/")?.depth).toBe(0);
    expect(page("/a")?.depth).toBe(1);
    expect(page("/deep1")?.depth).toBe(2);
    expect(page("/deep2")?.depth).toBe(3);
    expect(page("/deep3")?.depth).toBe(4);
  });

  it("remplit les champs d'une page HTML", () => {
    const p = page("/a")!;
    expect(p.statusCode).toBe(200);
    expect(p.title).toBe("Page A");
    expect(p.titleLength).toBe(6);
    expect(p.metaDescription).toBe("Description de Page A");
    expect(p.h1).toBe("Page A");
    expect(p.h1Count).toBe(1);
    expect(p.lang).toBe("fr");
    expect(p.contentType).toContain("text/html");
    expect(p.htmlBytes).toBeGreaterThan(100);
    expect(p.responseMs).not.toBeNull();
    expect(p.indexable).toBe(true);
    expect(p.blockedByRobots).toBe(false);
    expect(p.internalLinksOut).toBe(2);
    expect(p.externalLinksOut).toBe(0);
    expect(p.rendered).toBe(false);
    expect(p.fetchError).toBeNull();
    expect(p.finalUrl).toBe(site.at("/a"));
    expect(p.redirectChain).toEqual([]);
    expect(p.inlinks).toBeGreaterThan(0); // calculé par finalizeLinks
    expect(p.linkRank).toBeNull();
    expect(p.crawledAt).toBeInstanceOf(Date);
    expect(page("/")?.externalLinksOut).toBe(1);
  });

  it("garde le code de la première réponse et la chaîne de redirections", () => {
    const r301 = page("/redir301")!;
    expect(r301.statusCode).toBe(301);
    expect(r301.redirectChain).toEqual([{ url: site.at("/redir301"), status: 301 }]);
    expect(r301.finalUrl).toBe(site.at("/a"));
    expect(r301.indexable).toBe(false);
    expect(r301.title).toBeNull(); // rien n'est extrait d'une page redirigée

    expect(page("/redir302")?.statusCode).toBe(302);

    const chain = page("/chain1")!;
    expect(chain.statusCode).toBe(301);
    expect(chain.redirectChain.map((h) => h.status)).toEqual([301, 302, 301]);
    expect(chain.finalUrl).toBe(site.at("/final"));
  });

  it("explore la cible d'une redirection à part, à la même profondeur", () => {
    expect(page("/final")?.statusCode).toBe(200);
    expect(page("/final")?.depth).toBe(page("/chain1")?.depth);
    expect(page("/chain2")).toBeUndefined(); // saut intermédiaire : jamais exploré tant qu'aucun lien n'y mène
  });

  it("signale les boucles et les redirections hors domaine", () => {
    const loop = page("/loop1")!;
    expect(loop.fetchError).toBe("Boucle de redirections.");
    expect(loop.statusCode).toBe(302);
    const out = page("/out")!;
    expect(out.statusCode).toBe(301);
    expect(out.fetchError).toBeNull();
    expect(out.finalUrl).toBe("http://autre.test:9/ailleurs");
    expect(run.mem.pages.has("http://autre.test:9/ailleurs")).toBe(false);
  });

  it("enregistre les erreurs 404 et 500 comme non indexables", () => {
    expect(page("/missing")?.statusCode).toBe(404);
    expect(page("/missing")?.indexable).toBe(false);
    expect(page("/err500")?.statusCode).toBe(500);
    expect(page("/err500")?.indexable).toBe(false);
    expect(page("/err500")?.title).toBeNull();
  });

  it("mesure la durée d'une page lente", () => {
    expect(page("/slow")?.responseMs).toBeGreaterThanOrEqual(100);
  });

  it("respecte robots.txt : ligne bloquée, aucune requête", () => {
    const p = page("/private/secret")!;
    expect(p.blockedByRobots).toBe(true);
    expect(p.statusCode).toBeNull();
    expect(p.fetchError).toBeNull();
    expect(p.indexable).toBe(true);
    expect(site.requests.some((r) => r.path.startsWith("/private/"))).toBe(false);
    expect(run.mem.links.filter((l) => l.fromUrl === p.url)).toHaveLength(0);
    expect(run.result.facts.crawl?.robotsRespected).toBe(true);
  });

  it("marque inSitemap, l'orpheline du sitemap et l'URL du sitemap en 404", () => {
    expect(page("/a")?.inSitemap).toBe(true);
    expect(page("/b")?.inSitemap).toBe(false);
    const orphan = page("/orphan")!;
    expect(orphan.inSitemap).toBe(true);
    expect(orphan.depth).toBeNull(); // trouvée par le sitemap seulement
    expect(orphan.inlinks).toBe(0);
    expect(orphan.statusCode).toBe(200);
    expect(page("/gone")?.statusCode).toBe(404);
    expect(page("/gone")?.inSitemap).toBe(true);
    expect(run.result.links.orphanPages).toBeGreaterThanOrEqual(1);
  });

  it("remplit les faits du site", () => {
    const f = run.result.facts;
    expect(f.robotsTxt.present).toBe(true);
    expect(f.sitemaps.length).toBeGreaterThanOrEqual(2);
    expect(f.crawl).toEqual({ limitReached: false, sitemapTruncated: false, resourceProbes: expect.any(Number), robotsRespected: true, renderJs: false });
  });

  it("supprime les paramètres demandés et fusionne les doublons", () => {
    expect(page("/dir/page")).toBeDefined();
    expect([...run.mem.pages.keys()].filter((u) => u.includes("utm_source"))).toHaveLength(0);
    expect([...run.mem.pages.keys()].filter((u) => u.includes("/dir/page"))).toHaveLength(1);
  });

  it("enregistre le nofollow et l'ancre des liens", () => {
    const nf = run.mem.links.find((l) => l.fromUrl === site.at("/") && l.toUrl === site.at("/nf"));
    expect(nf?.nofollow).toBe(true);
    expect(nf?.isInternal).toBe(true);
    expect(nf?.anchor).toBe("Page nofollow");
    const normal = run.mem.links.find((l) => l.fromUrl === site.at("/") && l.toUrl === site.at("/a"));
    expect(normal?.nofollow).toBe(false);
    expect(page("/nf")?.statusCode).toBe(200);
  });

  it("garde les liens externes et leur nombre exact", () => {
    const ext = run.mem.links.find((l) => l.toUrl === "https://autre.test/ext");
    expect(ext?.isInternal).toBe(false);
    expect(run.mem.pages.has("https://autre.test/ext")).toBe(false);
  });

  it("lit la canonique, l'hreflang et le JSON-LD", () => {
    const p = page("/jsonld")!;
    expect(p.canonical).toBe(site.at("/jsonld"));
    expect(p.hreflang).toEqual([{ lang: "en", url: site.at("/jsonld-en") }]);
    expect(p.schemaTypes).toEqual(["Organization"]);
    expect(p.schemaInvalidCount).toBe(1);
  });

  it("traite les ressources non HTML et l'en-tête X-Robots-Tag", () => {
    const pdf = page("/doc.pdf")!;
    expect(pdf.contentType).toBe("application/pdf");
    expect(pdf.htmlBytes).toBe(3);
    expect(pdf.title).toBeNull();
    expect(pdf.h1Count).toBe(0);
    expect(pdf.indexable).toBe(true);
    const noindex = page("/x-noindex")!;
    expect(noindex.xRobotsTag).toBe("noindex");
    expect(noindex.indexable).toBe(false);
    expect(noindex.title).toBe("Noindex");
  });

  it("mesure le poids des ressources, avec un cache par adresse", () => {
    const res = page("/res")!;
    expect(res.cssBytes).toBe(1000);
    expect(res.jsBytes).toBe(2000);
    expect(res.imageBytes).toBe(3000);
    const res2 = page("/res2")!;
    expect(res2.cssBytes).toBe(1000);
    expect(res2.jsBytes).toBe(0); // des ressources sont mesurées, mais pas de ce type
    expect(page("/b")?.cssBytes).toBeNull(); // aucune ressource mesurée
    const heads = site.requests.filter((r) => r.method === "HEAD" && r.path === "/s.css");
    expect(heads).toHaveLength(1);
    expect(run.result.facts.crawl?.resourceProbes).toBe(3);
  });

  it("n'envoie qu'une requête à la fois, espacée de 500 ms à 2 requêtes par seconde", () => {
    expect(site.maxConcurrent).toBe(1);
    expect(run.clock.waits.length).toBeGreaterThan(20);
    expect(Math.min(...run.clock.waits)).toBeGreaterThanOrEqual(500);
  });

  it("annonce son identité (User-Agent) dans chaque requête", () => {
    expect(site.requests.every((r) => String(r.headers["user-agent"]).includes("MissionControlAudit"))).toBe(true);
  });
});

// ───────────── Plafonds, débit, annulation, lots ─────────────

describe("runCrawl : limites et déroulement", () => {
  it("s'arrête au plafond de pages et le signale", async () => {
    await withSite(mainRoutes(), async (site) => {
      const { result, mem } = await crawl(site, { settings: { maxPages: 3 } });
      expect(result.pagesCrawled).toBe(3);
      expect(result.limitReached).toBe(true);
      expect(result.facts.crawl?.limitReached).toBe(true);
      expect(mem.pages.size).toBe(3);
      expect(result.pagesDiscovered).toBeGreaterThan(3);
    });
  });

  it("budget de temps dépassé : arrêt propre, succès partiel, pages conservées", async () => {
    const routes: TestRoutes = { "/": htmlPage({ links: ["/a", "/b", "/c", "/d", "/e"] }) };
    for (const p of ["a", "b", "c", "d", "e"]) routes[`/${p}`] = htmlPage({ title: p });
    await withSite(routes, async (site) => {
      // 500 ms entre deux requêtes (horloge virtuelle) : 1 300 ms de budget ne laissent explorer que quelques pages.
      const { result, mem, finalizeCalls } = await crawl(site, { settings: { sourceSitemap: false }, limits: { timeBudgetMs: 1_300 } });
      expect(result.outcome).toBe("completed");
      expect(result.pagesCrawled).toBeGreaterThan(0);
      expect(result.pagesCrawled).toBeLessThan(6);
      expect(mem.pages.size).toBe(result.pagesCrawled);
      expect(result.facts.crawl?.stoppedByTimeBudget).toBe(true);
      expect(result.facts.crawl?.pagesNotCrawled).toBeGreaterThan(0);
      expect(result.facts.crawl?.pagesNotCrawled).toBe(result.pagesDiscovered - result.pagesCrawled);
      expect(result.limitReached).toBe(true);
      expect(finalizeCalls()).toBe(1);
    });
  });

  it("budget de temps non atteint : aucun champ d'arrêt dans les faits", async () => {
    await withSite({ "/": htmlPage({ links: ["/a"] }), "/a": htmlPage() }, async (site) => {
      const { result } = await crawl(site, { settings: { sourceSitemap: false } });
      expect(result.facts.crawl?.stoppedByTimeBudget).toBeUndefined();
      expect(result.facts.crawl?.pagesNotCrawled).toBeUndefined();
      expect(result.facts.crawl?.crawlDelayIncompatible).toBeUndefined();
      expect(result.pagesCrawled).toBe(2);
    });
  });

  it("budget de temps par défaut : 3 h", () => {
    expect(CRAWL_TIME_BUDGET_MS).toBe(3 * 60 * 60 * 1000);
    expect(DEFAULT_CRAWL_LIMITS.timeBudgetMs).toBe(CRAWL_TIME_BUDGET_MS);
  });

  it("signale un Crawl-delay incompatible avec le budget (message français)", async () => {
    const routes: TestRoutes = {
      "/": htmlPage({ links: ["/a", "/b"] }),
      "/a": htmlPage(),
      "/b": htmlPage(),
      "/robots.txt": { type: "text/plain", body: "User-agent: *\nCrawl-delay: 100\n" },
    };
    await withSite(routes, async (site) => {
      const { result } = await crawl(site, { settings: { sourceSitemap: false }, limits: { timeBudgetMs: 60_000 } });
      // Le Crawl-delay effectif est plafonné à 30 s : 30 s x 3 pages > 1 min.
      expect(result.facts.crawl?.crawlDelayIncompatible).toBe(
        "Le Crawl-delay du robots.txt (30 s) ne permet pas d'explorer 3 pages en 1 min : l'exploration sera partielle.",
      );
      expect(result.facts.crawl?.stoppedByTimeBudget).toBe(true);
    });
  });

  it("formate le nombre de pages avec le séparateur de milliers français", () => {
    expect(formatPageCount(5000)).toBe("5\u202f000");
    expect(formatPageCount(3)).toBe("3");
    expect(formatPageCount(10000)).toBe("10\u202f000");
  });

  it("ne signale pas de Crawl-delay incompatible quand il tient dans le budget", async () => {
    const routes: TestRoutes = { "/": htmlPage({ links: ["/a"] }), "/a": htmlPage(), "/robots.txt": { type: "text/plain", body: "User-agent: *\nCrawl-delay: 2\n" } };
    await withSite(routes, async (site) => {
      const { result } = await crawl(site, { settings: { sourceSitemap: false } });
      expect(result.facts.crawl?.crawlDelayIncompatible).toBeUndefined();
    });
  });

  it("ne signale pas de limite quand tout le site tient dans le plafond", async () => {
    await withSite({ "/": htmlPage({ links: ["/a"] }), "/a": htmlPage() }, async (site) => {
      const { result } = await crawl(site, { settings: { maxPages: 2, sourceSitemap: false } });
      expect(result.pagesCrawled).toBe(2);
      expect(result.limitReached).toBe(false);
    });
  });

  it("plafonne le débit demandé à 5 requêtes par seconde (200 ms)", async () => {
    await withSite({ "/": htmlPage({ links: ["/a", "/b"] }), "/a": htmlPage(), "/b": htmlPage() }, async (site) => {
      const { clock } = await crawl(site, { settings: { requestsPerSecond: 50 } });
      expect(Math.min(...clock.waits)).toBeGreaterThanOrEqual(200);
      expect(Math.max(...clock.waits)).toBeLessThan(250);
    });
  });

  it("applique le Crawl-delay de robots.txt, sauf si on l'ignore", async () => {
    const routes: TestRoutes = {
      "/": htmlPage({ links: ["/a"] }),
      "/a": htmlPage(),
      "/robots.txt": { type: "text/plain", body: "User-agent: *\nCrawl-delay: 2\n" },
    };
    await withSite(routes, async (site) => {
      const slow = await crawl(site, { settings: { sourceSitemap: false } });
      expect(slow.clock.waits.slice(-2).every((w) => w >= 2000)).toBe(true);
      const free = await crawl(site, { settings: { sourceSitemap: false, respectRobots: false } });
      expect(Math.max(...free.clock.waits)).toBeLessThan(1000);
    });
  });

  it("explore malgré robots.txt si on ne le respecte pas, en gardant blockedByRobots", async () => {
    await withSite(mainRoutes(), async (site) => {
      const { mem, result } = await crawl(site, { settings: { respectRobots: false } });
      const p = mem.pages.get(site.at("/private/secret"))!;
      expect(p.blockedByRobots).toBe(true);
      expect(p.statusCode).toBe(200);
      expect(p.title).toBe("Secret");
      expect(site.requests.some((r) => r.path === "/private/secret")).toBe(true);
      expect(result.facts.crawl?.robotsRespected).toBe(false);
    });
  });

  it("sources : le sitemap seul explore l'accueil et le sitemap, sans suivre les liens", async () => {
    await withSite(mainRoutes(), async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSite: false, sourceSitemap: true } });
      expect([...mem.pages.keys()].sort()).toEqual([site.at("/"), site.at("/a"), site.at("/gone"), site.at("/orphan")].sort());
      expect(mem.pages.get(site.at("/a"))?.depth).toBeNull();
      expect(mem.pages.get(site.at("/"))?.depth).toBe(0);
      expect(mem.links.some((l) => l.fromUrl === site.at("/") && l.toUrl === site.at("/b"))).toBe(true); // lien gardé, page non explorée
      expect(mem.pages.has(site.at("/b"))).toBe(false);
    });
  });

  it("sources : le site seul ne lit pas les URL du sitemap, mais marque inSitemap", async () => {
    await withSite(mainRoutes(), async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSite: true, sourceSitemap: false } });
      expect(mem.pages.has(site.at("/orphan"))).toBe(false);
      expect(mem.pages.get(site.at("/a"))?.inSitemap).toBe(true);
    });
  });

  it("sources : la liste d'adresses est restreinte au domaine du site", async () => {
    await withSite(mainRoutes(), async (site) => {
      const urlList = [site.at("/b"), "https://autre.test/x", site.at("/deep3"), "http://exemple.test.evil.test/y", "pas une url"];
      const { mem } = await crawl(site, { settings: { sourceSite: false, sourceSitemap: false, sourceUrlList: true, urlList } });
      expect([...mem.pages.keys()].sort()).toEqual([site.at("/"), site.at("/b"), site.at("/deep3")].sort());
      expect(mem.pages.get(site.at("/b"))?.depth).toBeNull();
    });
  });

  it("la profondeur d'un lien l'emporte sur celle de la liste d'adresses", async () => {
    await withSite(mainRoutes(), async (site) => {
      const { mem } = await crawl(site, { settings: { sourceUrlList: true, urlList: [site.at("/deep2"), site.at("/zzz")] } });
      expect(mem.pages.get(site.at("/deep2"))?.depth).toBe(3);
      expect(mem.pages.get(site.at("/zzz"))?.depth).toBeNull();
    });
  });

  it("règles d'exclusion et d'inclusion : la page n'est pas explorée mais le lien reste", async () => {
    await withSite(mainRoutes(), async (site) => {
      const excluded = await crawl(site, { settings: { excludeRules: ["/a", "/deep*"], sourceSitemap: false } });
      expect(excluded.mem.pages.has(site.at("/a"))).toBe(false);
      expect(excluded.mem.pages.has(site.at("/deep1"))).toBe(false);
      expect(excluded.mem.pages.has(site.at("/b"))).toBe(true);
      const link = excluded.mem.links.find((l) => l.fromUrl === site.at("/") && l.toUrl === site.at("/a"));
      expect(link?.isInternal).toBe(true);

      const included = await crawl(site, { settings: { includeRules: ["/dir/", "/b"], stripParams: ["utm_*"], sourceSitemap: false } });
      expect([...included.mem.pages.keys()].map((u) => new URL(u).pathname).sort()).toEqual(["/", "/b", "/dir/page"]);
    });
  });

  it("annule entre deux pages : lot écrit, outcome canceled, pas de finalizeLinks", async () => {
    await withSite(mainRoutes(), async (site) => {
      let checks = 0;
      const { result, mem, finalizeCalls, batches } = await crawl(site, { shouldCancel: () => ++checks > 3 });
      expect(result.outcome).toBe("canceled");
      expect(result.pagesCrawled).toBe(3);
      expect(mem.pages.size).toBe(3);
      expect(finalizeCalls()).toBe(0);
      expect(batches).toHaveLength(1); // le lot en cours a été écrit
      expect(result.links).toEqual({ storedLinks: 0, internalLinks: 0, brokenInternalLinks: 0, orphanPages: 0 });
    });
  });

  it("lève l'erreur inattendue après avoir écrit le lot courant", async () => {
    await withSite(mainRoutes(), async (site) => {
      let checks = 0;
      const spy = spyStore();
      const clock = virtualClock();
      const ctx: CrawlContext = {
        auditId: "a1",
        site: siteOf(),
        settings: { ...DEFAULT_AUDIT_SETTINGS },
        store: spy.store,
        fetcher: testFetcher(TEST_DOMAIN, site.port),
        renderer: null,
        bot: "DESKTOP",
        sleep: clock.sleep,
        now: clock.now,
        shouldCancel: () => {
          if (++checks > 2) throw new Error("panne inattendue");
          return false;
        },
      };
      await expect(runCrawl(ctx, { originUrl: `${site.url}/`, certificateInspector: stubCertificate })).rejects.toThrow("panne inattendue");
      expect(spy.mem.pages.size).toBe(2);
    });
  });

  it("écrit par lots de la taille demandée et signale la progression", async () => {
    await withSite(mainRoutes(), async (site) => {
      const progress: { pagesDiscovered: number; pagesCrawled: number }[] = [];
      const { batches, result, mem } = await crawl(site, { limits: { batchSize: 4 }, onProgress: (p) => void progress.push(p) });
      expect(batches.length).toBeGreaterThan(3);
      expect(batches.every((b) => b.length <= 4 && b.length > 0)).toBe(true);
      expect(batches.reduce((n, b) => n + b.length, 0)).toBe(mem.pages.size);
      expect(progress.length).toBeGreaterThanOrEqual(batches.length);
      expect(progress[progress.length - 1].pagesCrawled).toBe(result.pagesCrawled);
      for (let i = 1; i < progress.length; i++) expect(progress[i].pagesCrawled).toBeGreaterThanOrEqual(progress[i - 1].pagesCrawled);
    });
  });

  it("n'appelle onProgress qu'une fois par seconde entre deux lots", async () => {
    await withSite({ "/": htmlPage({ links: ["/1", "/2", "/3", "/4", "/5", "/6"] }), ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`/${n}`, htmlPage()])) }, async (site) => {
      let calls = 0;
      const { clock } = await crawl(site, { settings: { sourceSitemap: false, requestsPerSecond: 1 }, onProgress: () => void calls++ });
      // 7 pages à 1 requête par seconde : au plus une notification par page, plus l'écriture finale.
      expect(calls).toBeLessThanOrEqual(8);
      expect(calls).toBeGreaterThanOrEqual(2);
      expect(clock.waits.every((w) => w >= 1000)).toBe(true);
    });
  });

  it("enregistre une erreur de récupération sans secret (port refusé)", async () => {
    await withSite({ "/": htmlPage({ links: ["http://exemple.test:1/page?secret=abc"] }) }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false } });
      const bad = mem.pages.get("http://exemple.test:1/page?secret=abc")!;
      expect(bad.statusCode).toBeNull();
      expect(bad.indexable).toBe(false);
      expect(bad.fetchError).toContain("Port 1 non autorisé");
      expect(bad.fetchError).not.toContain("secret");
    });
  });

  it("enregistre un délai dépassé", async () => {
    await withSite({ "/": htmlPage({ links: ["/slow"] }), "/slow": { delayMs: 600, body: htmlPage() } }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false }, limits: { requestTimeoutMs: 150 } });
      const slow = mem.pages.get(site.at("/slow"))!;
      expect(slow.statusCode).toBeNull();
      expect(slow.fetchError).toMatch(/Délai dépassé/);
    });
  });

  it("signale trop de redirections", async () => {
    const routes: TestRoutes = { "/": htmlPage({ links: ["/r1"] }) };
    for (let i = 1; i <= 6; i++) routes[`/r${i}`] = { status: 301, headers: { location: `/r${i + 1}` } };
    routes["/r7"] = htmlPage();
    await withSite(routes, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false }, limits: { maxRedirectHops: 3 } });
      const p = mem.pages.get(site.at("/r1"))!;
      expect(p.statusCode).toBe(301);
      expect(p.fetchError).toBe("Trop de redirections (4 sauts).");
    });
  });

  it("extrait quand même un corps tronqué", async () => {
    const big = htmlPage({ title: "Grande page", body: `<p>${"mot ".repeat(5000)}</p>` });
    await withSite({ "/": big }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false }, limits: { htmlMaxBytes: 2000 } });
      const p = mem.pages.get(site.at("/"))!;
      expect(p.title).toBe("Grande page");
      expect(p.htmlBytes).toBe(2000);
    });
  });

  it("plafonne à 1 000 liens internes par page, compteur exact", async () => {
    const internal = Array.from({ length: 1200 }, (_, i) => `/m${i}`);
    await withSite({ "/": htmlPage({ links: internal }) }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSite: false, sourceSitemap: false } });
      const p = mem.pages.get(site.at("/"))!;
      expect(p.internalLinksOut).toBe(1200);
      expect(mem.links.filter((l) => l.fromUrl === p.url)).toHaveLength(1000);
    });
  });

  it("plafonne à 100 liens externes par page, compteur exact", async () => {
    const external = Array.from({ length: 150 }, (_, i) => `https://autre.test/e${i}`);
    await withSite({ "/": htmlPage({ links: external }) }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSite: false, sourceSitemap: false } });
      const p = mem.pages.get(site.at("/"))!;
      expect(p.externalLinksOut).toBe(150);
      expect(mem.links.filter((l) => l.fromUrl === p.url)).toHaveLength(100);
    });
  });

  it("applique les deux plafonds séparément : 400 internes + 400 externes donnent 400 + 100", async () => {
    const external = Array.from({ length: 400 }, (_, i) => `https://autre.test/e${i}`);
    const internal = Array.from({ length: 400 }, (_, i) => `/m${i}`);
    await withSite({ "/": htmlPage({ links: [...external, ...internal] }) }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSite: false, sourceSitemap: false } });
      const p = mem.pages.get(site.at("/"))!;
      expect(p.internalLinksOut).toBe(400);
      expect(p.externalLinksOut).toBe(400);
      const links = mem.links.filter((l) => l.fromUrl === p.url);
      expect(links.filter((l) => l.isInternal)).toHaveLength(400);
      expect(links.filter((l) => !l.isInternal)).toHaveLength(100);
    });
  });

  it("garde les liens externes quand il reste de la place, après les internes", async () => {
    await withSite({ "/": htmlPage({ links: ["https://autre.test/e1", "/a", "https://autre.test/e2"] }) }, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSite: false, sourceSitemap: false } });
      expect(mem.links.map((l) => l.toUrl)).toEqual([site.at("/a"), "https://autre.test/e1", "https://autre.test/e2"]);
    });
  });
});

// ───────────── Ressources ─────────────

describe("runCrawl : pages tronquées et vérification HTTP", () => {
  it("compte les pages dont le HTML dépasse htmlMaxBytes, avec leur adresse", async () => {
    const big = htmlPage({ body: `<p>${"x".repeat(5000)}</p>` });
    await withSite({ "/": htmlPage({ links: ["/grosse", "/petite"] }), "/grosse": big, "/petite": htmlPage() }, async (site) => {
      const { result } = await crawl(site, { settings: { sourceSitemap: false }, limits: { htmlMaxBytes: 2000 } });
      expect(result.truncatedPages.count).toBeGreaterThanOrEqual(1);
      expect(result.truncatedPages.urls).toContain(site.at("/grosse"));
      expect(result.truncatedPages.urls).not.toContain(site.at("/petite"));
      expect(result.truncatedPages.urls.length).toBe(result.truncatedPages.count);
    });
  });

  it("ne garde que 20 adresses mais compte toutes les pages tronquées", async () => {
    const big = htmlPage({ body: `<p>${"x".repeat(5000)}</p>` });
    const paths = Array.from({ length: 25 }, (_, i) => `/p${i}`);
    // liens placés AVANT le remplissage : ils restent lisibles dans le HTML coupé
    const anchors = paths.map((p) => `<a href="${p}">lien</a>`).join("");
    const routes: TestRoutes = { "/": htmlPage({ body: `${anchors}<p>${"x".repeat(5000)}</p>` }) };
    for (const path of paths) routes[path] = big;
    await withSite(routes, async (site) => {
      const { result } = await crawl(site, { settings: { sourceSitemap: false, maxPages: 100 }, limits: { htmlMaxBytes: 2000 } });
      expect(result.truncatedPages.count).toBe(26);
      expect(result.truncatedPages.urls).toHaveLength(20);
    });
  });

  it("aucune page tronquée : compteur à zéro", async () => {
    await withSite({ "/": htmlPage() }, async (site) => {
      const { result } = await crawl(site, { settings: { sourceSitemap: false } });
      expect(result.truncatedPages).toEqual({ count: 0, urls: [] });
    });
  });

  it("passe le récupérateur sans identifiants (plainFetcher) à la vérification HTTP vers HTTPS", async () => {
    await withSite({ "/": htmlPage() }, async (site) => {
      const main = testFetcher(TEST_DOMAIN, site.port);
      const seen: string[] = [];
      const plain: GuardedFetcher = {
        ...main,
        fetchOnce: (req) => { seen.push(req.url); return main.fetchOnce(req); },
        fetchFollow: (req, opts) => { seen.push(req.url); return main.fetchFollow(req, opts); },
      };
      // site https simulé : la vérification HTTP (http://<hôte>/) part, et seulement par le récupérateur sans identifiants
      const mainSeen: string[] = [];
      const principal: GuardedFetcher = {
        ...main,
        fetchOnce: (req) => { mainSeen.push(req.url); return main.fetchOnce(req); },
        fetchFollow: (req, opts) => { mainSeen.push(req.url); return main.fetchFollow(req, opts); },
      };
      await crawl(site, { settings: { sourceSitemap: false }, fetcher: principal, plainFetcher: plain, overrides: { originUrl: "https://exemple.test/", startUrl: `${site.url}/` } });
      expect(seen.some((u) => u.startsWith("http://exemple.test"))).toBe(true);
      expect(mainSeen.some((u) => u.startsWith("http://exemple.test/") && u.length === "http://exemple.test/".length)).toBe(false);
    });
  });
});

describe("runCrawl : poids des ressources", () => {
  const routes: TestRoutes = {
    "/": htmlPage({ links: ["/p"], head: '<link rel="stylesheet" href="/s.css"><link rel="stylesheet" href="https://cdn.exemple-externe.test/x.css">' }),
    "/p": htmlPage({ head: '<link rel="stylesheet" href="/s.css">', body: '<img src="/i1.png"><img src="/i2.png"><img src="/i3.png">' }),
    "/s.css": { type: "text/css", body: "a".repeat(500) },
    "/i1.png": { type: "image/png", body: Buffer.alloc(100) },
    "/i2.png": { status: 404, type: "text/html", body: "pas là" },
    "/i3.png": { type: "image/png", body: "" },
  };

  it("ne sonde que les ressources du domaine ; une erreur ou l'absence de longueur compte 0", async () => {
    await withSite(routes, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false } });
      expect(mem.pages.get(site.at("/"))?.cssBytes).toBe(500);
      expect(mem.pages.get(site.at("/p"))?.imageBytes).toBe(100);
      expect(site.requests.filter((r) => r.method === "HEAD").map((r) => r.path).sort()).toEqual(["/i1.png", "/i2.png", "/i3.png", "/s.css"]);
    });
  });

  it("respecte le budget de sondes et le plafond par page", async () => {
    await withSite(routes, async (site) => {
      const none = await crawl(site, { settings: { sourceSitemap: false }, limits: { maxResourceProbes: 0 } });
      expect(none.mem.pages.get(site.at("/"))?.cssBytes).toBeNull();
      expect(none.result.facts.crawl?.resourceProbes).toBe(0);

      const one = await crawl(site, { settings: { sourceSitemap: false }, limits: { maxResourceProbes: 1 } });
      expect(one.result.facts.crawl?.resourceProbes).toBe(1);
      expect(one.mem.pages.get(site.at("/p"))?.cssBytes).toBe(500); // le cache sert encore
      expect(one.mem.pages.get(site.at("/p"))?.imageBytes).toBe(0); // images : budget épuisé, rien de mesuré pour ce type (mais le CSS l'est)

      const capped = await crawl(site, { settings: { sourceSitemap: false }, limits: { maxResourcesPerPage: 2 } });
      expect(capped.result.facts.crawl?.resourceProbes).toBe(2); // /s.css, puis /i1.png : la page /p s'arrête à 2 ressources
    });
  });
});

// ───────────── Rendu JavaScript ─────────────

describe("runCrawl : rendu JavaScript", () => {
  it("extrait le DOM rendu à la place du HTML brut", async () => {
    await withSite({ "/": htmlPage({ title: "Brut", links: [] }) }, async (site) => {
      const rendered: string[] = [];
      const renderer: PageRenderer = {
        async render(url) {
          rendered.push(url);
          return { html: htmlPage({ title: "Rendu", links: ["/dyn"] }), status: 200, finalUrl: url, elapsedMs: 5, blockedRequests: 0 };
        },
        async close() {},
      };
      const { mem, result } = await crawl(site, { renderer, settings: { renderJs: true, sourceSitemap: false } });
      expect(rendered).toEqual([site.at("/")]);
      const p = mem.pages.get(site.at("/"))!;
      expect(p.rendered).toBe(true);
      expect(p.title).toBe("Rendu");
      expect(mem.pages.has(site.at("/dyn"))).toBe(true); // lien créé par le JavaScript, suivi
      expect(result.facts.crawl?.renderJs).toBe(true);
    });
  });

  it("garde le HTML brut quand le rendu échoue", async () => {
    await withSite({ "/": htmlPage({ title: "Brut" }) }, async (site) => {
      const renderer: PageRenderer = {
        async render() {
          throw new Error("navigateur indisponible");
        },
        async close() {},
      };
      const { mem } = await crawl(site, { renderer, settings: { renderJs: true, sourceSitemap: false } });
      const p = mem.pages.get(site.at("/"))!;
      expect(p.rendered).toBe(false);
      expect(p.title).toBe("Brut");
      expect(p.fetchError).toBeNull();
    });
  });
});

// ───────────── Sonde des liens externes ─────────────

describe("runCrawl : sonde des liens externes", () => {
  it("lit le code des cibles externes dans la limite du budget", async () => {
    const external = await startTestSite(
      {
        "/ok": htmlPage(),
        "/gone": { status: 404, body: "non" },
        "/no-head": (req, res) => {
          res.writeHead(req.method === "HEAD" ? 405 : 200, { "content-type": "text/html" });
          res.end(req.method === "HEAD" ? undefined : "x");
        },
        "/third": htmlPage(),
      },
      { domain: "autre.test" },
    );
    try {
      const links = [external.at("/ok"), external.at("/gone"), external.at("/no-head"), external.at("/third")];
      await withSite({ "/": htmlPage({ links }) }, async (site) => {
        const saved: PageBatchItem[] = [];
        const spy = spyStore();
        const store: AuditStore = { savePages: async (items) => { saved.push(...items); await spy.store.savePages(items); }, finalizeLinks: () => spy.store.finalizeLinks() };
        const clock = virtualClock();
        const result: CrawlResult = await runCrawl(
          {
            auditId: "a1",
            site: siteOf(),
            settings: { ...DEFAULT_AUDIT_SETTINGS, sourceSitemap: false },
            store,
            fetcher: testFetcher(TEST_DOMAIN, site.port),
            externalFetcher: testExternalFetcher(external.port),
            renderer: null,
            bot: "DESKTOP",
            sleep: clock.sleep,
            now: clock.now,
            limits: { maxExternalProbes: 3 },
          },
          { originUrl: `${site.url}/`, certificateInspector: stubCertificate },
        );
        const status = Object.fromEntries(saved.flatMap((i) => i.links).map((l) => [new URL(l.toUrl).pathname, l.toStatus]));
        expect(status).toEqual({ "/ok": 200, "/gone": 404, "/no-head": 200, "/third": null });
        expect(result.externalProbes).toBe(3);
        expect(external.requests.map((r) => `${r.method} ${r.path}`)).toEqual(["HEAD /ok", "HEAD /gone", "HEAD /no-head", "GET /no-head"]);
        expect(external.maxConcurrent).toBe(1);
        expect(site.maxConcurrent).toBe(1);
        expect(Math.min(...clock.waits)).toBeGreaterThanOrEqual(500); // même débit que le reste
      });
    } finally {
      await external.close();
    }
  });

  it("refuse une cible privée (récupérateur sans crochets de test) et continue", async () => {
    const target = await startTestSite({ "/secret": "ne doit pas être lu" });
    try {
      await withSite({ "/": htmlPage({ links: [`http://127.0.0.1:${target.port}/secret`, "/a"]}), "/a": htmlPage() }, async (site) => {
        const saved: PageBatchItem[] = [];
        const spy = spyStore();
        const store: AuditStore = { savePages: async (items) => { saved.push(...items); await spy.store.savePages(items); }, finalizeLinks: () => spy.store.finalizeLinks() };
        const clock = virtualClock();
        const result = await runCrawl(
          {
            auditId: "a1",
            site: siteOf(),
            settings: { ...DEFAULT_AUDIT_SETTINGS, sourceSitemap: false },
            store,
            fetcher: testFetcher(TEST_DOMAIN, site.port),
            externalFetcher: createGuardedFetcher({ domain: TEST_DOMAIN, userAgent: "T/1", allowAnyHost: true, allowedPorts: [target.port] }),
            renderer: null,
            bot: "DESKTOP",
            sleep: clock.sleep,
            now: clock.now,
          },
          { originUrl: `${site.url}/`, certificateInspector: stubCertificate },
        );
        const link = saved.flatMap((i) => i.links).find((l) => l.toUrl.includes("/secret"));
        expect(link?.toStatus).toBeNull();
        expect(link?.isInternal).toBe(false);
        expect(target.requests).toHaveLength(0);
        expect(result.pagesCrawled).toBe(2); // l'exploration continue
      });
    } finally {
      await target.close();
    }
  });
});

// ───────────── Faux récupérateur : https, contenu mixte, portée sous-dossier ─────────────

describe("runCrawl : site https simulé", () => {
  type Canned = { status?: number; body?: string; type?: string };
  const html = (title: string, links: string[] = [], extra = "") =>
    ({ body: `<!doctype html><html lang="fr"><head><title>${title}</title></head><body><h1>${title}</h1>${extra}${links.map((l) => `<a href="${l}">x</a>`).join("")}</body></html>` }) satisfies Canned;

  function fake(table: Record<string, Canned>): GuardedFetcher & { calls: string[] } {
    const calls: string[] = [];
    const respond = (url: string, method: string): FetchResponse => {
      calls.push(`${method} ${url}`);
      const c = table[url] ?? { status: 404, body: "" };
      const body = Buffer.from(c.body ?? "");
      return { url, status: c.status ?? 200, headers: { "content-type": c.type ?? "text/html" }, body: method === "HEAD" ? Buffer.alloc(0) : body, bodyBytes: method === "HEAD" ? 0 : body.length, contentLength: body.length, truncated: false, elapsedMs: 3, ttfbMs: 1 };
    };
    return {
      calls,
      async fetchOnce(req: FetchRequest) {
        return respond(req.url, req.method ?? "GET");
      },
      async fetchFollow(req: FetchRequest): Promise<FollowResult> {
        return { response: respond(req.url, "GET"), chain: [], finalUrl: req.url, loop: false, tooManyRedirects: false, leftDomain: null };
      },
      async assertAllowed() {},
    };
  }

  it("compte le contenu mixte d'une page https", async () => {
    const fetcher = fake({
      "https://exemple.test/": html("Accueil", [], '<img src="http://exemple.test/logo.png" alt="">'),
      "http://exemple.test/logo.png": { type: "image/png", body: "x".repeat(40) },
    });
    const { mem } = await crawl(null, { fetcher, settings: { sourceSitemap: false } });
    const p = mem.pages.get("https://exemple.test/")!;
    expect(p.mixedContentCount).toBe(1);
    expect(p.imageBytes).toBe(40);
    // l'adresse http:// du même domaine est une ressource du domaine : sondée par le récupérateur du site
    expect(fetcher.calls).toContain("HEAD http://exemple.test/logo.png");
  });

  it("limite l'exploration au sous-dossier suivi", async () => {
    const fetcher = fake({
      "https://exemple.test/blog": html("Blog", ["/blog/a", "/shop/x", "https://exemple.test/blog/b"]),
      "https://exemple.test/blog/a": html("Article A"),
      "https://exemple.test/blog/b": html("Article B"),
      "https://exemple.test/shop/x": html("Boutique"),
    });
    const { mem } = await crawl(null, { fetcher, crawlSite: { id: "s1", domain: "exemple.test", scope: "SUBFOLDER", scopeValue: "exemple.test/blog" }, settings: { sourceSitemap: false } });
    expect([...mem.pages.keys()].sort()).toEqual(["https://exemple.test/blog", "https://exemple.test/blog/a", "https://exemple.test/blog/b"]);
    const shop = mem.links.find((l) => l.toUrl === "https://exemple.test/shop/x");
    expect(shop?.isInternal).toBe(false); // hors portée : lien externe à l'audit
    expect(fetcher.calls.some((c) => c.includes("/shop/"))).toBe(false); // jamais sondé (hôte du site)
  });
});

// ───────────── Mémoire ─────────────

describe("runCrawl : gros site", () => {
  it("explore 2 000 pages (chaîne et étoile) en lots de 50", async () => {
    const N = 2000;
    const routes: TestRoutes = { "/": htmlPage({ links: ["/hub"] }) };
    routes["/hub"] = htmlPage({ links: Array.from({ length: 1000 }, (_, i) => `/p${i + 1}`) }); // étoile
    for (let i = 1; i <= N; i++) routes[`/p${i}`] = htmlPage({ title: `P${i}`, links: i < N ? [`/p${i + 1}`] : [] }); // chaîne
    await withSite(routes, async (site) => {
      const { batches, result, mem } = await crawl(site, { settings: { sourceSitemap: false, requestsPerSecond: 5 } });
      expect(result.pagesCrawled).toBe(N + 2);
      expect(mem.pages.size).toBe(N + 2);
      expect(batches.every((b) => b.length <= 50)).toBe(true);
      expect(batches.length).toBe(Math.ceil((N + 2) / 50));
      expect(mem.pages.get(site.at("/p1000"))?.depth).toBe(2);
      expect(mem.pages.get(site.at(`/p${N}`))?.depth).toBe(1002);
      expect(result.limitReached).toBe(false);
      expect(site.maxConcurrent).toBe(1);
    });
  }, 120_000);
});

// ───────────── Mesures du lot 1 (en-têtes de sécurité, images, simhash) ─────────────

describe("runCrawl : mesures de sécurité, images et simhash", () => {
  it("remplit les mesures d'une page HTML 2xx et laisse null le reste", async () => {
    const body =
      '<p>Un texte assez long pour que la page possède une empreinte de contenu utile à la détection des quasi-doublons.</p><img src="/a.jpg"><img src="/b.webp" width="2" height="2">';
    const routes: TestRoutes = {
      "/": htmlPage({ title: "Accueil", links: ["/redir", "/erreur", "/doc"], body }),
      "/redir": { status: 301, headers: { location: "/cible" } },
      "/cible": htmlPage({ title: "Cible" }),
      "/erreur": { status: 500, body: "<p>Erreur</p>" },
      "/doc": { type: "application/pdf", body: "%PDF-1.4" },
    };
    routes["/"] = {
      headers: { "strict-transport-security": "max-age=1", "x-content-type-options": "nosniff", "content-security-policy": "frame-ancestors 'none'" },
      body: htmlPage({ title: "Accueil", links: ["/redir", "/erreur", "/doc"], body }),
    };
    await withSite(routes, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false } });
      const home = mem.pages.get(site.at("/"))!;
      expect(home.securityHeaders).toEqual({ hsts: true, csp: true, xContentTypeOptions: true, xFrameOptions: true, referrerPolicy: false });
      expect(home.imagesLegacyFormat).toBe(1);
      expect(home.imagesWithoutSize).toBe(1);
      expect(home.simhash).toMatch(/^[0-9a-f]{16}$/);
      for (const path of ["/redir", "/erreur", "/doc"]) {
        const p = mem.pages.get(site.at(path))!;
        expect([p.securityHeaders, p.simhash, p.imagesLegacyFormat, p.imagesWithoutSize]).toEqual([null, null, null, null]);
      }
      const cible = mem.pages.get(site.at("/cible"))!;
      expect(cible.securityHeaders).toEqual({ hsts: false, csp: false, xContentTypeOptions: false, xFrameOptions: false, referrerPolicy: false });
      expect(cible.imagesLegacyFormat).toBe(0);
    });
  });

  it("page bloquée par robots.txt : mesures null", async () => {
    const routes: TestRoutes = {
      "/": htmlPage({ title: "Accueil", links: ["/prive/x"] }),
      "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /prive/\n" },
      "/prive/x": htmlPage({ title: "Privé" }),
    };
    await withSite(routes, async (site) => {
      const { mem } = await crawl(site, { settings: { sourceSitemap: false } });
      const p = mem.pages.get(site.at("/prive/x"));
      if (p) expect([p.securityHeaders, p.simhash, p.imagesLegacyFormat, p.imagesWithoutSize]).toEqual([null, null, null, null]);
    });
  });

  it("page rendue en JavaScript : en-têtes de la réponse brute, images et simhash du DOM rendu", async () => {
    const routes: TestRoutes = {
      "/": { headers: { "x-frame-options": "DENY" }, body: htmlPage({ title: "Brut", body: "<p>brut</p>" }) },
    };
    await withSite(routes, async (site) => {
      const renderer: PageRenderer = {
        async render(url) {
          return { html: htmlPage({ title: "Rendu", body: '<p>Le contenu rendu par JavaScript est plus riche que le brut.</p><img src="/r.png">' }), status: 200, finalUrl: url, elapsedMs: 5, blockedRequests: 0 };
        },
        async close() {},
      };
      const { mem } = await crawl(site, { renderer, settings: { renderJs: true, sourceSitemap: false } });
      const p = mem.pages.get(site.at("/"))!;
      expect(p.securityHeaders?.xFrameOptions).toBe(true);
      expect(p.imagesLegacyFormat).toBe(1);
      expect(p.simhash).not.toBeNull();
    });
  });
});
