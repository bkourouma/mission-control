import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PageBatchItem } from "./crawl-types";
import type { AuditLinkData, AuditPageData } from "./types";

/** Magasin Prisma (persist.ts) contre une VRAIE base SQLite temporaire (migrations réelles), équivalence avec la version en mémoire. */

let dir: string;
let db: typeof import("@/lib/db");
let persist: typeof import("@/lib/seo/audit/persist");
let memory: typeof import("@/lib/seo/audit/persist-memory");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-persist-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  persist = await import("@/lib/seo/audit/persist");
  memory = await import("@/lib/seo/audit/persist-memory");
  siteId = (await db.prisma.site.create({ data: { name: "Test", domain: "exemple.com", scopeValue: "exemple.com" } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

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

const newAudit = async () => (await db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "RUNNING", startedAt: new Date() } })).id;

/** Jeu de données commun (voir persist-memory.test.ts pour les attentes). */
const dataset = (): PageBatchItem[] => [
  { page: page("/", { depth: 0, inSitemap: true, hreflang: [{ lang: "fr", url: B + "/" }], schemaTypes: ["Organization"], redirectChain: [{ url: B + "/old", status: 301 }] }), links: [link("/", "/a", { anchor: "x".repeat(200) }), link("/", "/a"), link("/", "/b"), link("/", "/d"), link("/", "/absente"), link("/", "https://autre.com/x")] },
  { page: page("/a", { inSitemap: true }), links: [link("/a", "/b"), link("/a", "/a"), link("/a", "/")] },
  { page: page("/b", { statusCode: 404 }), links: [] },
  { page: page("/c", { depth: null, inSitemap: true }), links: [link("/c", "/a")] },
  { page: page("/d", { statusCode: null, fetchError: "Délai dépassé" }), links: [] },
];

describe("createPrismaAuditStore", () => {
  it("écrit pages (JSON texte) et liens, avec ancre coupée et doublon de cible ignoré", async () => {
    const auditId = await newAudit();
    const store = persist.createPrismaAuditStore(auditId);
    await store.savePages(dataset());
    const home = await db.prisma.auditPage.findUniqueOrThrow({ where: { auditId_url: { auditId, url: B + "/" } } });
    expect(JSON.parse(home.hreflang)).toEqual([{ lang: "fr", url: B + "/" }]);
    expect(JSON.parse(home.schemaTypes)).toEqual(["Organization"]);
    expect(JSON.parse(home.redirectChain)).toEqual([{ url: B + "/old", status: 301 }]);
    expect(home.crawledAt).toBeInstanceOf(Date);
    const links = await db.prisma.auditLink.findMany({ where: { auditId, fromPageId: home.id } });
    expect(links).toHaveLength(5);
    expect(links.find((l) => l.toUrl === B + "/a")?.anchor).toHaveLength(120);
    expect(links.every((l) => l.toPageId === null && l.toStatus === null)).toBe(true);
  });

  it("est idempotent : page réécrite mise à jour, liens remplacés, aucun doublon", async () => {
    const auditId = await newAudit();
    const store = persist.createPrismaAuditStore(auditId, { pageChunk: 2, linkChunk: 2 });
    await store.savePages(dataset());
    await store.savePages(dataset());
    expect(await db.prisma.auditPage.count({ where: { auditId } })).toBe(5);
    expect(await db.prisma.auditLink.count({ where: { auditId } })).toBe(9);
    await store.savePages([{ page: page("/c", { depth: 2, inSitemap: true, title: "Nouveau" }), links: [link("/c", "/b")] }]);
    expect((await db.prisma.auditPage.findUniqueOrThrow({ where: { auditId_url: { auditId, url: B + "/c" } } })).title).toBe("Nouveau");
    const c = await db.prisma.auditLink.findMany({ where: { auditId, fromPage: { url: B + "/c" } } });
    expect(c.map((l) => l.toUrl)).toEqual([B + "/b"]);
  });

  it("finalizeLinks : même résultat que la version en mémoire, et idempotent", async () => {
    const auditId = await newAudit();
    const store = persist.createPrismaAuditStore(auditId);
    await store.savePages(dataset());
    const mem = memory.createMemoryAuditStore();
    await mem.savePages(dataset());

    const r = await store.finalizeLinks();
    expect(r).toEqual(await mem.finalizeLinks());
    expect(r).toEqual({ storedLinks: 9, internalLinks: 8, brokenInternalLinks: 3, orphanPages: 1 });

    const pages = await db.prisma.auditPage.findMany({ where: { auditId } });
    for (const p of pages) {
      expect({ url: p.url, inlinks: p.inlinks, broken: p.brokenLinksOut }).toEqual({ url: p.url, inlinks: mem.pages.get(p.url)!.inlinks, broken: mem.pages.get(p.url)!.brokenLinksOut });
    }
    const links = await db.prisma.auditLink.findMany({ where: { auditId }, include: { fromPage: true, toPage: true } });
    for (const l of links) {
      const m = mem.links.find((x) => x.fromUrl === l.fromPage.url && x.toUrl === l.toUrl)!;
      expect({ to: l.toPage?.url ?? null, status: l.toStatus }).toEqual({ to: m.toPageUrl, status: m.toStatus });
    }
    expect(await store.finalizeLinks()).toEqual(r);
    const again = await db.prisma.auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" }, select: { inlinks: true, brokenLinksOut: true } });
    expect(again).toEqual(pages.sort((a, b) => a.id - b.id).map((p) => ({ inlinks: p.inlinks, brokenLinksOut: p.brokenLinksOut })));
  });

  it("orpheline = page HTML lue, dans le sitemap, de profondeur nulle (même définition que le contrôle)", async () => {
    const auditId = await newAudit();
    const store = persist.createPrismaAuditStore(auditId);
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
    await store.savePages(items);
    const r = await store.finalizeLinks();
    expect(r.orphanPages).toBe(3);
  });

  it("source « site » désactivée dans les réglages de l'audit : aucune orpheline (même règle que le contrôle)", async () => {
    const auditId = await newAudit();
    await db.prisma.siteAudit.update({ where: { id: auditId }, data: { settingsSnapshot: JSON.stringify({ sourceSite: false, sourceSitemap: true }) } });
    await persist.createPrismaAuditStore(auditId).savePages([{ page: page("/depuis-sitemap", { depth: null, inSitemap: true }), links: [] }]);
    expect((await persist.createPrismaAuditStore(auditId).finalizeLinks()).orphanPages).toBe(0);
    await db.prisma.siteAudit.update({ where: { id: auditId }, data: { settingsSnapshot: JSON.stringify({ sourceSite: true }) } });
    expect((await persist.createPrismaAuditStore(auditId).finalizeLinks()).orphanPages).toBe(1);
  });

  it("ne mélange pas deux audits (mêmes URL)", async () => {
    const a1 = await newAudit();
    const a2 = await newAudit();
    await persist.createPrismaAuditStore(a1).savePages(dataset());
    await persist.createPrismaAuditStore(a2).savePages([{ page: page("/", { depth: 0 }), links: [link("/", "/a")] }]);
    const r1 = await persist.createPrismaAuditStore(a1).finalizeLinks();
    const r2 = await persist.createPrismaAuditStore(a2).finalizeLinks();
    expect(r1.storedLinks).toBe(9);
    expect(r2).toEqual({ storedLinks: 1, internalLinks: 1, brokenInternalLinks: 0, orphanPages: 0 });
  });

  it("volume : 1 000 pages et 30 000 liens s'écrivent et se finalisent en quelques secondes", async () => {
    const auditId = await newAudit();
    const store = persist.createPrismaAuditStore(auditId);
    const N = 1000;
    const t0 = performance.now();
    for (let start = 0; start < N; start += 50) {
      const items: PageBatchItem[] = [];
      for (let i = start; i < start + 50; i++) {
        const links: AuditLinkData[] = [];
        for (let k = 1; k <= 30; k++) links.push(link(`/p${i}`, `/p${(i * 7 + k * 13) % (N + 50)}`)); // quelques cibles inconnues (≥ N)
        items.push({ page: page(`/p${i}`, { depth: i === 0 ? 0 : 1, inSitemap: true, statusCode: i % 50 === 3 ? 404 : 200 }), links });
      }
      await store.savePages(items);
    }
    const tWrite = performance.now() - t0;
    const t1 = performance.now();
    const r = await store.finalizeLinks();
    const tFinal = performance.now() - t1;
    expect(r.storedLinks).toBeGreaterThan(25_000);
    expect(r.internalLinks).toBe(r.storedLinks);
    expect(r.brokenInternalLinks).toBeGreaterThan(0);
    console.log(`[volume] écriture ${Math.round(tWrite)} ms, finalisation ${Math.round(tFinal)} ms, ${r.storedLinks} liens`);
    expect(tWrite).toBeLessThan(60_000);
    expect(tFinal).toBeLessThan(30_000);
  }, 120_000);
});

describe("createPrismaAuditStore : mesures du lot 1", () => {
  it("aller-retour des quatre colonnes, null conservé", async () => {
    const auditId = await newAudit();
    const store = persist.createPrismaAuditStore(auditId);
    const sec = { hsts: true, csp: false, xContentTypeOptions: true, xFrameOptions: false, referrerPolicy: true };
    await store.savePages([
      { page: page("/mesure", { simhash: "00ab12cd34ef5600", securityHeaders: sec, imagesLegacyFormat: 3, imagesWithoutSize: 0 }), links: [] },
      { page: page("/vide"), links: [] },
      { page: page("/explicite", { simhash: null, securityHeaders: null, imagesLegacyFormat: null, imagesWithoutSize: null }), links: [] },
    ]);
    const row = (path: string) => db.prisma.auditPage.findUniqueOrThrow({ where: { auditId_url: { auditId, url: B + path } } });
    const m = await row("/mesure");
    expect(m.simhash).toBe("00ab12cd34ef5600");
    expect(JSON.parse(m.securityHeaders!)).toEqual(sec);
    expect(m.securityHeaders).toBe('{"hsts":true,"csp":false,"xContentTypeOptions":true,"xFrameOptions":false,"referrerPolicy":true}');
    expect(m.imagesLegacyFormat).toBe(3);
    expect(m.imagesWithoutSize).toBe(0);
    for (const path of ["/vide", "/explicite"]) {
      const r = await row(path);
      expect([r.simhash, r.securityHeaders, r.imagesLegacyFormat, r.imagesWithoutSize]).toEqual([null, null, null, null]);
    }
    // Relecture : le décodeur redonne l'objet.
    const { decodeAuditPage } = await import("@/lib/seo/audit/checks-logic-codec");
    expect(decodeAuditPage(m).securityHeaders).toEqual(sec);
    expect(decodeAuditPage(await row("/vide")).securityHeaders).toBeNull();
  });
});
