import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { htmlPage, startTestSite, testExternalFetcher, testFetcher, TEST_DOMAIN, type TestSite } from "./crawl-testkit";
import type { CrawlContext } from "./crawl-types";
import { createGuardedFetcher, type GuardedFetcherOptions } from "./fetch-guard";
import type { JobDeps } from "./job-run";

/**
 * Bout en bout : file → claim → vrai robot (runCrawl) contre un site de test local → vrai magasin Prisma → bouchons de contrôles et de
 * vitesse → rétention, sur une VRAIE base SQLite temporaire. Aucune requête ne quitte la machine (127.0.0.1).
 */

let dir: string;
let db: typeof import("@/lib/db");
let queue: typeof import("@/lib/seo/audit/job-queue");
let run: typeof import("@/lib/seo/audit/job-run");
let crawl: typeof import("@/lib/seo/audit/crawl");
let facts: typeof import("@/lib/seo/audit/site-facts");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-job-e2e-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  queue = await import("@/lib/seo/audit/job-queue");
  run = await import("@/lib/seo/audit/job-run");
  crawl = await import("@/lib/seo/audit/crawl");
  facts = await import("@/lib/seo/audit/site-facts");
}, 60_000);

afterAll(async () => {
  await run?.waitForSpeedSeries(); // la série PageSpeed part détachée : on l'attend avant de fermer la base
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const noSleep = async () => {};

/** Dépendances réelles, sauf : le robot vise le site de test en http, les fetchers résolvent vers 127.0.0.1, la politesse est sautée. */
function e2eDeps(site: TestSite, extra: Partial<JobDeps> = {}): Partial<JobDeps> {
  return {
    runCrawl: (ctx: CrawlContext) => crawl.runCrawl(ctx, { originUrl: `${site.url}/`, startUrl: `${site.url}/` }),
    createFetcher: (o) => (o.allowAnyHost ? testExternalFetcher() : testFetcher(TEST_DOMAIN, site.port)),
    sleep: noSleep,
    runSpeedMeasures: async () => {}, // aucun appel réseau à PageSpeed
    ...extra,
  };
}

async function newSite(name = "Site de test") {
  return (await db.prisma.site.create({ data: { name, domain: TEST_DOMAIN, scopeValue: TEST_DOMAIN } })).id;
}

async function launch(siteId: string) {
  const r = await queue.enqueueAudit(siteId, "MANUAL");
  if (!r.ok) throw new Error(r.message);
  const claimed = await queue.claimNextAudit();
  expect(claimed?.id).toBe(r.audit.id);
  return r.audit.id;
}

describe("audit de bout en bout", () => {
  it("explore le site de test, écrit pages, liens et faits, puis termine en SUCCESS", async () => {
    const ext = await startTestSite({ "/ok": "externe ok" }, { domain: "ext.test" });
    const site = await startTestSite({
      "/": htmlPage({ title: "Accueil", links: ["/a", "/casse", "/vieux", `${ext.at("/ok")}`, `${ext.at("/absent")}`] }),
      "/a": htmlPage({ title: "Page A", links: ["/", "/a?utm_source=x"] }),
      "/vieux": { status: 301, headers: { location: "/a" }, body: "" },
      "/casse": { status: 404, body: "<!doctype html><title>404</title>" },
      "/orpheline": htmlPage({ title: "Orpheline" }),
      "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /prive/\nSitemap: {{origin}}/sitemap.xml\n" },
      "/sitemap.xml": { type: "application/xml", body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>{{origin}}/</loc></url><url><loc>{{origin}}/a</loc></url><url><loc>{{origin}}/orpheline</loc></url></urlset>` },
    });
    try {
      const siteId = await newSite();
      await db.prisma.siteAuditSettings.create({ data: { siteId, stripParams: JSON.stringify(["utm_source"]) } });
      const auditId = await launch(siteId);

      const outcome = await run.runAudit(auditId, e2eDeps(site));
      expect(outcome).toBe("SUCCESS");

      const audit = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: auditId } });
      expect(audit.status).toBe("SUCCESS");
      expect(audit.finishedAt).not.toBeNull();
      expect(audit.pagesCrawled).toBeGreaterThanOrEqual(5);
      expect(audit.pagesDiscovered).toBeGreaterThanOrEqual(audit.pagesCrawled);

      const pages = await db.prisma.auditPage.findMany({ where: { auditId } });
      const byPath = (p: string) => pages.find((x) => x.url === site.at(p));
      expect(byPath("/")).toMatchObject({ statusCode: 200, depth: 0, inSitemap: true, title: "Accueil" });
      expect(byPath("/casse")?.statusCode).toBe(404);
      expect(byPath("/vieux")).toMatchObject({ statusCode: 301 });
      expect(JSON.parse(byPath("/vieux")!.redirectChain)).toEqual([{ url: site.at("/vieux"), status: 301 }]);
      expect(byPath("/a")).toMatchObject({ statusCode: 200, depth: 1, inSitemap: true });
      expect(pages.some((p) => p.url.includes("utm_source"))).toBe(false); // paramètre supprimé, variante fusionnée
      // Page du sitemap sans lien entrant : explorée via le sitemap, inlinks = 0.
      expect(byPath("/orpheline")).toMatchObject({ statusCode: 200, inSitemap: true, inlinks: 0 });
      expect(byPath("/a")!.inlinks).toBe(1); // lié depuis l'accueil seulement (le lien /a?utm_source=x de /a vers elle-même ne compte pas)
      expect(byPath("/")!.brokenLinksOut).toBe(1); // lien vers /casse

      const links = await db.prisma.auditLink.findMany({ where: { auditId } });
      const status = (to: string) => links.find((l) => l.toUrl === to)?.toStatus;
      expect(status(site.at("/casse"))).toBe(404);
      expect(status(site.at("/vieux"))).toBe(301);
      expect(status(ext.at("/ok"))).toBe(200); // lien externe sondé
      expect(status(ext.at("/absent"))).toBe(404);

      const parsed = facts.parseSiteFacts(audit.siteFacts);
      expect(parsed.robotsTxt.present).toBe(true);
      expect(parsed.robotsTxt.sitemapsDeclared).toEqual([`${site.url}/sitemap.xml`]);
      expect(parsed.sitemaps[0]).toMatchObject({ found: true, urlCount: 3 });
      expect(parsed.crawl?.robotsRespected).toBe(true);

      // Une seule requête à la fois côté site, et rien n'a été envoyé hors de 127.0.0.1.
      expect(site.maxConcurrent).toBe(1);
      expect(site.requests.every((r) => r.headers["user-agent"]?.toString().includes("MissionControlAudit"))).toBe(true);
    } finally {
      await site.close();
      await ext.close();
    }
  });

  it("annulation pendant l'exploration : CANCELED, pages déjà écrites conservées, pas de finalisation", async () => {
    const routes: Record<string, string | { body: string; delayMs: number }> = { "/": htmlPage({ links: Array.from({ length: 12 }, (_, i) => `/p${i}`) }) };
    for (let i = 0; i < 12; i++) routes[`/p${i}`] = { body: htmlPage({ title: `P${i}` }), delayMs: 150 };
    const site = await startTestSite(routes);
    try {
      const siteId = await newSite("Site annulé");
      const auditId = await launch(siteId);
      let finalized = false;
      const promise = run.runAudit(auditId, e2eDeps(site, { finalizeAudit: async () => { finalized = true; } }));
      // Dès qu'au moins trois pages ont été demandées, la route d'annulation passe l'audit en CANCELED.
      for (let i = 0; i < 200 && site.requests.length < 4; i++) await new Promise((r) => setTimeout(r, 25));
      const cancel = await queue.cancelAudit(siteId, auditId);
      expect(cancel.ok).toBe(true);
      expect(await promise).toBe("CANCELED");
      const audit = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: auditId } });
      expect(audit.status).toBe("CANCELED");
      expect(finalized).toBe(false);
      expect(audit.pagesCrawled).toBeLessThan(13);
      expect(await db.prisma.auditPage.count({ where: { auditId } })).toBeGreaterThan(0);
    } finally {
      await site.close();
    }
  });

  it("identifiants HTTP : envoyés au site de test, absents de toutes les colonnes de l'audit", async () => {
    const site = await startTestSite({ "/": htmlPage({ title: "Protégé" }) });
    try {
      const siteId = await newSite("Site protégé");
      const { updateAuditSettings } = await import("@/lib/seo/audit/schedule-settings");
      await updateAuditSettings(siteId, { credentials: { utilisateur: "alice-secrete", motDePasse: "mdp-tres-secret" } });
      const auditId = await launch(siteId);
      let sawCredentials = false;
      // Vrai récupérateur sûr (il décide seul d'envoyer ou non l'en-tête Authorization), branché sur le site de test.
      const guarded = (o: GuardedFetcherOptions) =>
        createGuardedFetcher({
          ...o,
          testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, allowPort: (p) => p === site.port },
        });
      const outcome = await run.runAudit(
        auditId,
        e2eDeps(site, {
          createFetcher: (o) => {
            if (o.credentials) sawCredentials = !o.allowAnyHost;
            return guarded(o);
          },
        }),
      );
      expect(outcome).toBe("SUCCESS");
      expect(sawCredentials).toBe(true);
      // Le site de test est en http et le site audité en https par défaut : aucun identifiant ne doit partir en clair.
      expect(site.requests.length).toBeGreaterThan(0);
      expect(site.requests.filter((r) => r.headers.authorization !== undefined)).toEqual([]);
      const audit = await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: auditId } });
      const everything = JSON.stringify(audit);
      expect(everything).not.toContain("alice-secrete");
      expect(everything).not.toContain("mdp-tres-secret");
      expect(JSON.parse(audit.settingsSnapshot).hasCredentials).toBe(true);
    } finally {
      await site.close();
    }
  });
});
