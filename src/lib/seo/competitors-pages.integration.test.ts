import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FetchRequest, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import { checkCompetitorSitemap, checkCompetitorSitemapOnDemand, checkCompetitorSitemapsWeekly, gunzipBounded, loadCompetitorNewPages, type PagesDeps } from "./competitors-pages";
import { PagesCheckRefusal, SITEMAP_LIMITS } from "./competitors-pages-logic";

/**
 * Veille des pages des concurrents sur une VRAIE base SQLite temporaire. Le récupérateur est SIMULÉ : aucun appel réseau.
 */

let dir: string;
let prisma: typeof import("@/lib/db").prisma;
let siteId: string;
let competitorId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "comp-pages-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  prisma = (await import("@/lib/db")).prisma;
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await prisma.seoCompetitorPage.deleteMany();
  await prisma.siteCompetitor.deleteMany();
  await prisma.site.deleteMany();
  const site = await prisma.site.create({ data: { name: "Site", domain: "site.com", scopeValue: "site.com", country: "ci", language: "fr" } });
  siteId = site.id;
  const c = await prisma.siteCompetitor.create({ data: { siteId, domain: "rival.com", createdAt: new Date("2026-01-01T00:00:00Z") } });
  competitorId = c.id;
});

// ───────────── Récupérateur simulé ─────────────

type Reply = { status?: number; body?: string | Buffer; headers?: Record<string, string>; throws?: FetchGuardError; truncated?: boolean };

const urlset = (urls: string[]) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;
const index = (urls: string[]) => `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<sitemap><loc>${u}</loc></sitemap>`).join("")}</sitemapindex>`;

class FakeWeb {
  readonly requests: FetchRequest[] = [];
  readonly sleeps: number[] = [];
  now = new Date("2026-11-01T10:00:00Z");
  constructor(public routes: Record<string, Reply>) {}

  fetcher: GuardedFetcher = {
    fetchOnce: () => Promise.reject(new Error("non utilisé")),
    assertAllowed: () => Promise.resolve(),
    fetchFollow: (req: FetchRequest): Promise<FollowResult> => {
      this.requests.push(req);
      const reply = this.routes[req.url] ?? { status: 404, body: "introuvable" };
      if (reply.throws) return Promise.reject(reply.throws);
      const body = typeof reply.body === "string" ? Buffer.from(reply.body) : (reply.body ?? Buffer.alloc(0));
      return Promise.resolve({
        response: {
          url: req.url,
          status: reply.status ?? 200,
          headers: reply.headers ?? {},
          body,
          bodyBytes: body.length,
          contentLength: body.length,
          truncated: reply.truncated ?? false,
          elapsedMs: 1,
          ttfbMs: 1,
        },
        chain: [],
        finalUrl: req.url,
        loop: false,
        tooManyRedirects: false,
        leftDomain: null,
      });
    },
  };

  deps(): Partial<PagesDeps> {
    return { prisma, createFetcher: () => this.fetcher, now: () => this.now, sleep: (ms) => (this.sleeps.push(ms), Promise.resolve()) };
  }
  /** Requêtes autres que robots.txt. */
  get sitemapRequests() {
    return this.requests.filter((r) => !r.url.endsWith("/robots.txt"));
  }
  reset() {
    this.requests.length = 0;
    this.sleeps.length = 0;
  }
}

const page = (n: number | string) => `https://rival.com/blog/article-${n}`;

describe("checkCompetitorSitemap : première lecture, puis nouveautés", () => {
  it("enregistre l'état de référence sans nouveauté, puis détecte les nouvelles pages", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { body: "User-agent: *\nDisallow: /prive/\nSitemap: https://rival.com/sitemap_index.xml\n" },
      "https://rival.com/sitemap_index.xml": { body: index(["https://rival.com/s1.xml", "https://rival.com/s2.xml.gz"]) },
      "https://rival.com/s1.xml": { body: urlset(["https://rival.com/", page(1), page(2), "https://autre-site.com/hors", "https://blog.rival.com/sous-domaine"]) },
      "https://rival.com/s2.xml.gz": { body: gzipSync(urlset([page(3), page(2)])), headers: { "content-type": "application/gzip" } },
    });

    // 1re lecture : référence.
    const first = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(first).toMatchObject({ status: "ok", urlsRead: 4, newPages: 0, baseline: true, reason: null, truncated: false });
    const rows = await prisma.seoCompetitorPage.findMany({ where: { siteId } });
    expect(rows).toHaveLength(4); // pages hors hôte écartées, doublon retiré
    expect(new Set(rows.map((r) => r.firstSeenAt.getTime())).size).toBe(1); // un seul horodatage pour le lot
    expect(rows.every((r) => r.title === null)).toBe(true);
    const comp = await prisma.siteCompetitor.findUniqueOrThrow({ where: { id: competitorId } });
    expect(comp).toMatchObject({ sitemapStatus: "ok", sitemapUrl: "https://rival.com/sitemap_index.xml" });
    expect(comp.sitemapCheckedAt?.getTime()).toBe(web.now.getTime());

    const report = await loadCompetitorNewPages(siteId, { now: web.now, deps: { prisma } });
    expect(report?.competitors[0]).toMatchObject({ status: "ok", totalPages: 4, referenceOnly: true, newPages: [], newPagesCount: 0 });

    // 2e lecture, 10 jours plus tard : 2 pages nouvelles, une disparue (aucune suppression).
    web.now = new Date("2026-11-11T10:00:00Z");
    web.routes["https://rival.com/s1.xml"] = { body: urlset([page(1), "https://rival.com/Nos-Services/audit_seo.html", page(4)]) };
    web.reset();
    const second = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(second).toMatchObject({ status: "ok", urlsRead: 5, newPages: 2, baseline: false });
    expect(await prisma.seoCompetitorPage.count({ where: { siteId } })).toBe(6);
    const old = await prisma.seoCompetitorPage.findFirstOrThrow({ where: { url: page(1) } });
    expect(old.firstSeenAt.toISOString()).toBe("2026-11-01T10:00:00.000Z");
    expect(old.lastSeenAt.toISOString()).toBe("2026-11-11T10:00:00.000Z");
    const gone = await prisma.seoCompetitorPage.findFirstOrThrow({ where: { url: "https://rival.com/" } });
    expect(gone.lastSeenAt.toISOString()).toBe("2026-11-01T10:00:00.000Z"); // disparue du sitemap : conservée, non mise à jour
  });

  it("fenêtre de 30 jours : les nouvelles pages plus anciennes sortent de la liste", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { body: urlset([page(1)]) } });
    await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    web.now = new Date("2026-11-11T10:00:00Z");
    web.routes["https://rival.com/sitemap.xml"] = { body: urlset([page(1), "https://rival.com/guide-complet-seo", page(2)]) };
    await prisma.seoCompetitorPage.updateMany({ where: { url: page(1) }, data: { title: "Titre lu" } });
    await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    web.now = new Date("2026-11-20T10:00:00Z");
    web.routes["https://rival.com/sitemap.xml"] = { body: urlset([page(1), "https://rival.com/guide-complet-seo", page(2), page(3)]) };
    await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });

    const recent = await loadCompetitorNewPages(siteId, { now: new Date("2026-11-25T10:00:00Z"), deps: { prisma } });
    const card = recent!.competitors[0];
    expect(card.referenceOnly).toBe(false);
    expect(card.newPagesCount).toBe(3);
    expect(card.newPages.map((p) => p.url)).toEqual([page(3), expect.any(String), expect.any(String)]); // la plus récente d'abord
    expect(card.newPages[0]).toMatchObject({ title: "Article 3", firstSeenAt: "2026-11-20T10:00:00.000Z" });
    expect(card.newPages.map((p) => p.title)).toContain("Guide complet seo");

    // 35 jours après la 2e lecture : seules les pages du 20 novembre restent dans la fenêtre.
    const later = await loadCompetitorNewPages(siteId, { now: new Date("2026-12-16T10:00:00Z"), deps: { prisma } });
    expect(later!.competitors[0].newPages.map((p) => p.url)).toEqual([page(3)]);
    expect(later!.competitors[0].totalPages).toBe(4);
  });

  it("un titre lu en base est préféré au titre déduit", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { body: urlset([page(1)]) } });
    await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    web.now = new Date("2026-11-02T10:00:00Z");
    web.routes["https://rival.com/sitemap.xml"] = { body: urlset([page(1), page(2)]) };
    await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    await prisma.seoCompetitorPage.updateMany({ where: { url: page(2) }, data: { title: "Le vrai titre" } });
    const report = await loadCompetitorNewPages(siteId, { now: web.now, deps: { prisma } });
    expect(report!.competitors[0].newPages[0].title).toBe("Le vrai titre");
  });
});

describe("checkCompetitorSitemap : découverte, statuts et robots.txt", () => {
  it("essaie /sitemap.xml puis /sitemap_index.xml quand rien n'est déclaré", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { body: "User-agent: *\nDisallow:\n" }, "https://rival.com/sitemap_index.xml": { body: urlset([page(1)]) } });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r.status).toBe("ok");
    expect(web.sitemapRequests.map((q) => q.url)).toEqual(["https://rival.com/sitemap.xml", "https://rival.com/sitemap_index.xml"]);
  });

  it("aucun sitemap : statut not_found, aucune page, pas d'exception", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { body: "<html><body>Page introuvable</body></html>" } });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r).toMatchObject({ status: "not_found", urlsRead: 0, newPages: 0 });
    expect(await prisma.seoCompetitorPage.count()).toBe(0);
    const comp = await prisma.siteCompetitor.findUniqueOrThrow({ where: { id: competitorId } });
    expect(comp).toMatchObject({ sitemapStatus: "not_found", sitemapUrl: null });
    expect(comp.sitemapCheckedAt).not.toBeNull();
    const report = await loadCompetitorNewPages(siteId, { deps: { prisma } });
    expect(report!.competitors[0]).toMatchObject({ status: "not_found", totalPages: null, referenceOnly: false });
    expect(report!.competitors[0].statusMessage).toMatch(/^Aucun sitemap trouvé/);
  });

  it("sitemap interdit par robots.txt : il n'est JAMAIS lu, statut error avec le motif", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { body: "User-agent: MissionControlAudit\nDisallow: /sitemap\n\nUser-agent: *\nDisallow:\n" },
      "https://rival.com/sitemap.xml": { body: urlset([page(1)]) },
      "https://rival.com/sitemap_index.xml": { body: urlset([page(1)]) },
    });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r.status).toBe("error");
    expect(r.reason).toMatch(/robots\.txt/);
    expect(web.sitemapRequests).toEqual([]); // aucune requête vers un chemin interdit
    expect(await prisma.seoCompetitorPage.count()).toBe(0);
  });

  it("un sitemap enfant interdit n'est pas lu, les autres le sont", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { body: "User-agent: *\nDisallow: /interdit/\nSitemap: https://rival.com/index.xml\n" },
      "https://rival.com/index.xml": { body: index(["https://rival.com/interdit/s.xml", "https://rival.com/ok.xml"]) },
      "https://rival.com/interdit/s.xml": { body: urlset([page("secret")]) },
      "https://rival.com/ok.xml": { body: urlset([page(1)]) },
    });
    await prisma.seoCompetitorPage.create({ data: { siteId, domain: "rival.com", url: page(0) } }); // pas de référence à fixer
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r.status).toBe("ok");
    expect(web.requests.map((q) => q.url)).not.toContain("https://rival.com/interdit/s.xml");
    expect((await prisma.seoCompetitorPage.findMany()).map((p) => p.url).sort()).toEqual([page(0), page(1)]);
  });

  it("échec réseau : statut error avec motif, jamais d'exception", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { throws: new FetchGuardError("TIMEOUT", "délai") },
      "https://rival.com/sitemap.xml": { throws: new FetchGuardError("CONNECT", "connexion") },
      "https://rival.com/sitemap_index.xml": { throws: new FetchGuardError("CONNECT", "connexion") },
    });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r).toMatchObject({ status: "error", reason: "connexion impossible" });
    expect((await prisma.siteCompetitor.findUniqueOrThrow({ where: { id: competitorId } })).sitemapStatus).toBe("error");
  });

  it("erreur 503 du serveur : statut error", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { status: 503 }, "https://rival.com/sitemap_index.xml": { status: 404 } });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r).toMatchObject({ status: "error", reason: "erreur du serveur 503" });
  });

  it("lecture de référence incomplète : rien n'est enregistré (statut error)", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { body: "Sitemap: https://rival.com/index.xml\n" },
      "https://rival.com/index.xml": { body: index(["https://rival.com/a.xml", "https://rival.com/b.xml"]) },
      "https://rival.com/a.xml": { body: urlset([page(1)]) },
      "https://rival.com/b.xml": { status: 500 },
    });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r.status).toBe("error");
    expect(await prisma.seoCompetitorPage.count()).toBe(0);
    // Une fois la référence posée, une lecture partielle reste utile : elle ne supprime rien.
    web.routes["https://rival.com/b.xml"] = { body: urlset([page(2)]) };
    expect((await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() })).baseline).toBe(true);
  });

  it("contrôle simultané (autre processus) : le doublon (siteId, url) n'annule pas le contrôle, il est rejoué", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { body: "Sitemap: https://rival.com/sitemap.xml\n" },
      "https://rival.com/sitemap.xml": { body: urlset([page(1), page(2)]) },
    });
    // Un autre processus enregistre page(1) entre la lecture de l'état connu et l'écriture de ce contrôle.
    let injected = false;
    const racing = new Proxy(prisma, {
      get(target, prop, receiver) {
        if (prop !== "seoCompetitorPage") return Reflect.get(target, prop, receiver);
        return new Proxy(target.seoCompetitorPage, {
          get(delegate, key, r) {
            if (key !== "findMany") return Reflect.get(delegate, key, r);
            return async (args: Parameters<typeof delegate.findMany>[0]) => {
              const rows = await delegate.findMany(args);
              if (!injected) {
                injected = true;
                await delegate.create({ data: { siteId, domain: "rival.com", url: page(1), firstSeenAt: web.now, lastSeenAt: web.now } });
              }
              return rows;
            };
          },
        });
      },
    }) as typeof prisma;

    const result = await checkCompetitorSitemap({ siteId, competitorId, deps: { ...web.deps(), prisma: racing } });
    expect(injected).toBe(true);
    expect(result).toMatchObject({ status: "ok", baseline: true, newPages: 0 });
    expect(await prisma.seoCompetitorPage.count({ where: { siteId } })).toBe(2);
    expect((await prisma.siteCompetitor.findUniqueOrThrow({ where: { id: competitorId } })).sitemapStatus).toBe("ok");
  });

  it("concurrent inconnu pour ce site : refus not_found", async () => {
    const web = new FakeWeb({});
    await expect(checkCompetitorSitemap({ siteId, competitorId: "inconnu", deps: web.deps() })).rejects.toMatchObject({ code: "not_found" });
    const other = await prisma.site.create({ data: { name: "Autre", domain: "autre.com", scopeValue: "autre.com", country: "ci", language: "fr" } });
    await expect(checkCompetitorSitemap({ siteId: other.id, competitorId, deps: web.deps() })).rejects.toBeInstanceOf(PagesCheckRefusal);
  });
});

describe("bornes strictes de lecture", () => {
  it("demande chaque fichier avec 5 Mo et 10 s au plus, et attend au moins 1 s entre deux requêtes", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { status: 404 }, "https://rival.com/sitemap_index.xml": { body: urlset([page(1)]) } });
    await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(web.sitemapRequests.length).toBeGreaterThan(0);
    for (const req of web.sitemapRequests) {
      expect(req.maxBytes).toBe(5 * 1024 * 1024);
      expect(req.timeoutMs).toBe(10_000);
    }
    expect(web.sleeps).toHaveLength(web.requests.length - 1); // pas d'attente avant la première requête
    expect(web.sleeps.every((ms) => ms >= 1000)).toBe(true);
  });

  it("5 000 adresses au plus : le reste est ignoré et la lecture marquée tronquée", async () => {
    const many = Array.from({ length: 6000 }, (_, i) => page(i));
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { body: urlset(many) } });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(r).toMatchObject({ status: "ok", urlsRead: SITEMAP_LIMITS.maxUrls, truncated: true });
    expect(await prisma.seoCompetitorPage.count()).toBe(5000);
  });

  it("10 fichiers au plus, même avec un index de 30 enfants", async () => {
    const children = Array.from({ length: 30 }, (_, i) => `https://rival.com/c${i}.xml`);
    const routes: Record<string, Reply> = { "https://rival.com/robots.txt": { body: "Sitemap: https://rival.com/index.xml\n" }, "https://rival.com/index.xml": { body: index(children) } };
    children.forEach((u, i) => (routes[u] = { body: urlset([page(i)]) }));
    const web = new FakeWeb(routes);
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(web.sitemapRequests).toHaveLength(SITEMAP_LIMITS.maxSitemapFiles);
    expect(r).toMatchObject({ status: "ok", urlsRead: 9, truncated: true });
  });

  it("profondeur 2 au plus : un sitemap à la profondeur 3 n'est pas demandé", async () => {
    const web = new FakeWeb({
      "https://rival.com/robots.txt": { body: "Sitemap: https://rival.com/d0.xml\n" },
      "https://rival.com/d0.xml": { body: index(["https://rival.com/d1.xml"]) },
      "https://rival.com/d1.xml": { body: index(["https://rival.com/d2.xml"]) },
      "https://rival.com/d2.xml": { body: index(["https://rival.com/d3.xml"]) },
      "https://rival.com/d3.xml": { body: urlset([page(1)]) },
    });
    const r = await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() });
    expect(web.sitemapRequests.map((q) => q.url)).toEqual(["https://rival.com/d0.xml", "https://rival.com/d1.xml", "https://rival.com/d2.xml"]);
    expect(r.truncated).toBe(true);
  });

  it("gzip borné : la sortie décompressée est coupée à la limite", async () => {
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024, 0x61));
    const cut = await gunzipBounded(bomb, 5 * 1024 * 1024);
    expect(cut.truncated).toBe(true);
    expect(cut.data.length).toBe(5 * 1024 * 1024);
    const fine = await gunzipBounded(gzipSync(Buffer.from("abc")), 1024);
    expect(fine).toMatchObject({ truncated: false });
    expect(fine.data.toString()).toBe("abc");
    await expect(gunzipBounded(Buffer.from([0x1f, 0x8b, 0x00, 0x01]), 1024)).rejects.toThrow();
  });

  it("un fichier gzip corrompu donne le statut error", async () => {
    const web = new FakeWeb({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { body: Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff]) }, "https://rival.com/sitemap_index.xml": { status: 404 } });
    expect((await checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() })).status).toBe("error");
  });
});

describe("contrôle à la demande", () => {
  const routes = () => ({ "https://rival.com/robots.txt": { status: 404 }, "https://rival.com/sitemap.xml": { body: urlset([page(1)]) } }) as Record<string, Reply>;

  it("refuse un nouveau contrôle avant 10 minutes, l'accepte ensuite", async () => {
    const web = new FakeWeb(routes());
    await expect(checkCompetitorSitemapOnDemand({ siteId, competitorId, deps: web.deps() })).resolves.toMatchObject({ status: "ok" });
    web.now = new Date(web.now.getTime() + 4 * 60_000);
    web.reset();
    await expect(checkCompetitorSitemapOnDemand({ siteId, competitorId, deps: web.deps() })).rejects.toMatchObject({ code: "too_soon", retryAfterSeconds: 360 });
    expect(web.requests).toHaveLength(0); // aucun accès au site du concurrent
    web.now = new Date(web.now.getTime() + 6 * 60_000);
    await expect(checkCompetitorSitemapOnDemand({ siteId, competitorId, deps: web.deps() })).resolves.toMatchObject({ status: "ok" });
  });

  it("refuse un site archivé", async () => {
    await prisma.site.update({ where: { id: siteId }, data: { archivedAt: new Date() } });
    const web = new FakeWeb(routes());
    await expect(checkCompetitorSitemapOnDemand({ siteId, competitorId, deps: web.deps() })).rejects.toMatchObject({ code: "site_archived" });
    expect(web.requests).toHaveLength(0);
  });

  it("refuse un contrôle déjà en cours pour ce concurrent", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const web = new FakeWeb(routes());
    const slow = { ...web.deps(), sleep: () => gate };
    // Le 1er contrôle attend à la 2e requête (pause) ; le 2e démarre pendant ce temps.
    web.routes["https://rival.com/sitemap.xml"] = { body: urlset([page(1)]) };
    const first = checkCompetitorSitemap({ siteId, competitorId, deps: slow });
    await new Promise((r) => setTimeout(r, 50));
    await expect(checkCompetitorSitemap({ siteId, competitorId, deps: web.deps() })).rejects.toMatchObject({ code: "already_running" });
    release();
    await expect(first).resolves.toMatchObject({ status: "ok" });
  });
});

describe("contrôle hebdomadaire", () => {
  it("ne lit que les concurrents échus des sites non archivés, un par un, et fait le bilan", async () => {
    const now = new Date("2026-11-20T10:00:00Z");
    const mk = (domain: string, checked: Date | null, sId = siteId) => prisma.siteCompetitor.create({ data: { siteId: sId, domain, sitemapCheckedAt: checked, createdAt: new Date("2026-02-01T00:00:00Z") } });
    await prisma.siteCompetitor.update({ where: { id: competitorId }, data: { sitemapCheckedAt: null } }); // rival.com : jamais contrôlé
    await mk("recent.com", new Date("2026-11-18T10:00:00Z")); // 2 jours : pas échu
    await mk("vieux.com", new Date("2026-11-01T10:00:00Z")); // 19 jours : échu
    await mk("absent.com", null); // pas de sitemap
    const archived = await prisma.site.create({ data: { name: "Vieux", domain: "vieux-site.com", scopeValue: "vieux-site.com", country: "ci", language: "fr", archivedAt: new Date() } });
    await mk("archive.com", null, archived.id);

    const web = new FakeWeb({
      "https://rival.com/robots.txt": { status: 404 },
      "https://rival.com/sitemap.xml": { body: urlset([page(1), page(2)]) },
      "https://vieux.com/robots.txt": { status: 404 },
      "https://vieux.com/sitemap.xml": { throws: new FetchGuardError("TIMEOUT", "délai") },
      "https://vieux.com/sitemap_index.xml": { status: 404 },
    });
    const seen: string[] = [];
    const deps: Partial<PagesDeps> = { ...web.deps(), now: () => now, createFetcher: (domain) => (seen.push(domain), web.fetcher) };
    const summary = await checkCompetitorSitemapsWeekly({ now, deps });
    expect(summary).toEqual({ checked: 3, ok: 1, notFound: 1, errors: 1, newPages: 0 });
    expect([...seen].sort()).toEqual(["absent.com", "rival.com", "vieux.com"]);
    expect(seen).not.toContain("archive.com");
    expect(seen).not.toContain("recent.com");
    // Pause entre concurrents (au moins deux pauses de 5 s pour trois concurrents).
    expect(web.sleeps.filter((ms) => ms === SITEMAP_LIMITS.pauseBetweenCompetitorsMs).length).toBe(2);

    // Rien d'échu juste après.
    expect(await checkCompetitorSitemapsWeekly({ now, deps })).toEqual({ checked: 0, ok: 0, notFound: 0, errors: 0, newPages: 0 });
  });
});

describe("loadCompetitorNewPages", () => {
  it("site inconnu : null ; concurrent jamais contrôlé : « Pas encore vérifié »", async () => {
    expect(await loadCompetitorNewPages("inconnu", { deps: { prisma } })).toBeNull();
    const report = await loadCompetitorNewPages(siteId, { deps: { prisma } });
    expect(report).toMatchObject({ siteId, siteArchived: false, days: 30 });
    expect(report!.competitors[0]).toMatchObject({ domain: "rival.com", status: null, statusMessage: "Pas encore vérifié", checkedAt: null, totalPages: null, newPages: [] });
  });

  it("borne la liste à 200 pages par concurrent et compte le total réel", async () => {
    const base = new Date("2026-11-01T00:00:00Z");
    await prisma.seoCompetitorPage.create({ data: { siteId, domain: "rival.com", url: "https://rival.com/ref", firstSeenAt: base, lastSeenAt: base } });
    const later = new Date("2026-11-10T00:00:00Z");
    await prisma.seoCompetitorPage.createMany({ data: Array.from({ length: 250 }, (_, i) => ({ siteId, domain: "rival.com", url: page(i), firstSeenAt: new Date(later.getTime() + i * 1000), lastSeenAt: later })) });
    const report = await loadCompetitorNewPages(siteId, { now: new Date("2026-11-15T00:00:00Z"), deps: { prisma } });
    expect(report!.competitors[0].newPages).toHaveLength(200);
    expect(report!.competitors[0].newPagesCount).toBe(250);
    expect(report!.competitors[0].newPages[0].url).toBe(page(249));
  });
});
