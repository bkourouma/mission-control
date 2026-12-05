import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Lecture de l'index des pages pour le maillage interne, contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let service: typeof import("./internal-links-service");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-linkindex-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  service = await import("./internal-links-service");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.fr") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });

async function mkAudit(siteId: string, extra: Record<string, unknown> = {}) {
  return db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS", startedAt: new Date("2026-11-01T10:00:00Z"), finishedAt: new Date("2026-11-01T10:30:00Z"), ...extra } });
}

const mkPage = (auditId: string, path: string, extra: Record<string, unknown> = {}) =>
  db.prisma.auditPage.create({ data: { auditId, url: `https://exemple.fr${path}`, statusCode: 200, title: `Page ${path}`, contentType: "text/html", ...extra } });

describe("loadSiteLinkIndex", () => {
  it("site inconnu, sans audit, audit en échec ou détails purgés : no_audit", async () => {
    expect(await service.loadSiteLinkIndex("inexistant")).toEqual({ status: "no_audit" });
    const site = await mkSite();
    expect(await service.loadSiteLinkIndex(site.id)).toEqual({ status: "no_audit" });
    const failed = await mkAudit(site.id, { status: "FAILED" });
    await mkPage(failed.id, "/a");
    expect(await service.loadSiteLinkIndex(site.id)).toEqual({ status: "no_audit" });
    const purged = await mkAudit(site.id, { detailsPurgedAt: new Date() });
    await mkPage(purged.id, "/b");
    expect(await service.loadSiteLinkIndex(site.id)).toEqual({ status: "no_audit" });
  });

  it("lit le dernier audit réussi, avec ses champs, et rattache les mots-clés suivis", async () => {
    const site = await mkSite();
    const old = await mkAudit(site.id, { startedAt: new Date("2026-10-01T10:00:00Z") });
    await mkPage(old.id, "/ancienne");
    const audit = await mkAudit(site.id);
    await mkPage(audit.id, "/assurance", {
      title: "Assurance emprunteur",
      h1: "Assurance",
      metaDescription: "Comparez.",
      inlinks: 7,
      linkRank: 42.5,
      canonical: "https://exemple.fr/assurance",
      redirectChain: "[]",
    });
    await mkPage(audit.id, "/blog/guide", { title: "Guide" });
    const kw = (query: string, extra: Record<string, unknown>) =>
      db.prisma.seoKeyword.create({ data: { siteId: `legacy-${query}`, siteDomain: "exemple.fr", seoSiteId: site.id, query, ...extra } });
    await kw("assurance emprunteur", { status: "TRACKED", page: "/assurance/" });
    await kw("meilleure assurance", { status: "TRACKED", page: "https://www.exemple.fr/assurance" });
    await kw("rejeté", { status: "REJECTED", page: "/assurance" });
    await kw("proposé", { status: "PROPOSED", page: "/assurance" });
    await kw("sans page", { status: "TRACKED" });
    await kw("page vide", { status: "TRACKED", page: "  " });
    await kw("guide", { status: "TRACKED", page: "/blog/guide" });

    const index = await service.loadSiteLinkIndex(site.id);
    expect(index.status).toBe("ok");
    if (index.status !== "ok") return;
    expect(index).toMatchObject({ auditId: audit.id, auditFinishedAt: "2026-11-01T10:30:00.000Z", truncated: false });
    expect(index.pages.map((p) => p.url)).toEqual(["https://exemple.fr/assurance", "https://exemple.fr/blog/guide"]);
    expect(index.pages[0]).toMatchObject({
      title: "Assurance emprunteur",
      h1: "Assurance",
      metaDescription: "Comparez.",
      inlinks: 7,
      linkRank: 42.5,
      indexable: true,
      statusCode: 200,
      redirectChain: [],
      canonical: "https://exemple.fr/assurance",
      fetchError: null,
      blockedByRobots: false,
      keywords: ["assurance emprunteur", "meilleure assurance"],
    });
    expect(index.pages[1]?.keywords).toEqual(["guide"]);
  });

  it("ne lit pas les pages en erreur, redirigées, non indexables ou bloquées, et lit la chaîne de redirections", async () => {
    const site = await mkSite();
    const audit = await mkAudit(site.id);
    await mkPage(audit.id, "/ok");
    await mkPage(audit.id, "/404", { statusCode: 404 });
    await mkPage(audit.id, "/301", { statusCode: 301 });
    await mkPage(audit.id, "/noindex", { indexable: false });
    await mkPage(audit.id, "/robots", { blockedByRobots: true });
    await mkPage(audit.id, "/erreur", { fetchError: "Délai dépassé." });
    await mkPage(audit.id, "/sans-code", { statusCode: null });
    await mkPage(audit.id, "/chaine", { redirectChain: JSON.stringify([{ url: "https://exemple.fr/chaine-0", status: 301 }]) });
    const index = await service.loadSiteLinkIndex(site.id);
    if (index.status !== "ok") throw new Error("index attendu");
    expect(index.pages.map((p) => p.url).sort()).toEqual(["https://exemple.fr/chaine", "https://exemple.fr/ok"]);
    expect(index.pages.find((p) => p.url.endsWith("/chaine"))?.redirectChain).toEqual(["https://exemple.fr/chaine-0"]);
  });

  it("borne l'index à MAX_INDEX_PAGES pages, les plus liées d'abord", async () => {
    const site = await mkSite();
    const audit = await mkAudit(site.id);
    const total = service.MAX_INDEX_PAGES + 5;
    await db.prisma.auditPage.createMany({
      data: Array.from({ length: total }, (_, i) => ({ auditId: audit.id, url: `https://exemple.fr/p${i}`, statusCode: 200, inlinks: i })),
    });
    const index = await service.loadSiteLinkIndex(site.id);
    if (index.status !== "ok") throw new Error("index attendu");
    expect(index.pages).toHaveLength(service.MAX_INDEX_PAGES);
    expect(index.truncated).toBe(true);
    expect(index.pages[0]?.inlinks).toBe(total - 1);
    expect(index.pages.some((p) => p.url.endsWith("/p0"))).toBe(false);
  }, 60_000);
});

describe("parseRedirectChain", () => {
  it("tolère les valeurs illisibles", () => {
    expect(service.parseRedirectChain(null)).toEqual([]);
    expect(service.parseRedirectChain("pas du json")).toEqual([]);
    expect(service.parseRedirectChain('{"a":1}')).toEqual([]);
    expect(service.parseRedirectChain('[{"url":"https://a.fr/","status":301},"https://b.fr/",{"x":1}]')).toEqual(["https://a.fr/", "https://b.fr/", ""]);
  });
});
