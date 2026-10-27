import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Réglages du pilote automatique : un site SANS Umami est retrouvé dans la table Site ; un site Umami garde son comportement. */

const sharedClient = vi.fn();
const findSite = vi.fn();
vi.mock("@/lib/umami", () => ({
  sharedClient: () => sharedClient(),
  findSite: (...a: unknown[]) => findSite(...a),
}));

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const put = (id: string, body: unknown) =>
  route.PUT(new NextRequest("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx(id));
const get = (id: string) => route.GET(new NextRequest("http://localhost/x"), ctx(id));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autopilot-route-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  sharedClient.mockReset().mockReturnValue(null);
  findSite.mockReset().mockResolvedValue(null);
  await db.prisma.seoAutopilot.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string, extra: { umamiWebsiteId?: string; archivedAt?: Date } = {}) => db.prisma.site.create({ data: { name: `Nom ${domain}`, domain, scopeValue: domain, ...extra } });

async function linkRepo(siteKey: string) {
  const project = await db.prisma.project.create({ data: { name: `Projet ${siteKey}` } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: `acme/${siteKey}`, siteId: siteKey } });
}

describe("PUT /api/analytics/[id]/autopilot", () => {
  it("site sans Umami (Umami non relié) : retrouvé dans la table Site, réglages sous Site.id avec son domaine", async () => {
    const site = await mkSite("sans-umami.test");
    await linkRepo(site.id);
    const res = await put(site.id, { enabled: true });
    expect(res.status).toBe(200);
    expect((await res.json()).enabled).toBe(true);
    const row = await db.prisma.seoAutopilot.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(row).toMatchObject({ siteDomain: "sans-umami.test", enabled: true });
  });

  it("site sans Umami alors qu'Umami est relié : repli sur la table Site", async () => {
    sharedClient.mockReturnValue({});
    const site = await mkSite("sans-umami.test");
    await linkRepo(site.id);
    expect((await put(site.id, { enabled: true })).status).toBe(200);
    expect(findSite).toHaveBeenCalledOnce();
    expect(await db.prisma.seoAutopilot.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("site relié à Umami désigné par son identifiant de Site : la clé des réglages est l'UUID Umami", async () => {
    const site = await mkSite("avec-umami.test", { umamiWebsiteId: "umami-1" });
    await linkRepo("umami-1");
    expect((await put(site.id, { enabled: true })).status).toBe(200);
    expect(await db.prisma.seoAutopilot.count({ where: { siteId: "umami-1" } })).toBe(1);
    expect(await db.prisma.seoAutopilot.count({ where: { siteId: site.id } })).toBe(0);
  });

  it("site connu d'Umami : comportement d'avant (nom et domaine d'Umami)", async () => {
    sharedClient.mockReturnValue({});
    findSite.mockResolvedValue({ id: "umami-9", name: "Nom Umami", domain: "domaine-umami.test" });
    await linkRepo("umami-9");
    expect((await put("umami-9", { enabled: true })).status).toBe(200);
    expect(await db.prisma.seoAutopilot.findUniqueOrThrow({ where: { siteId: "umami-9" } })).toMatchObject({ siteDomain: "domaine-umami.test" });
  });

  it("site inconnu : 400 sans Umami, 404 avec Umami", async () => {
    expect((await put("inconnu", { enabled: false })).status).toBe(400);
    sharedClient.mockReturnValue({});
    expect((await put("inconnu", { enabled: false })).status).toBe(404);
  });

  it("site archivé de la table Site : 400", async () => {
    const site = await mkSite("archive.test", { archivedAt: new Date() });
    expect((await put(site.id, { enabled: false })).status).toBe(400);
  });

  it("Umami injoignable et site absent de la table Site : l'erreur d'origine remonte (500)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sharedClient.mockReturnValue({});
    findSite.mockRejectedValue(new Error("Umami injoignable"));
    expect((await put("inconnu", { enabled: false })).status).toBe(500);
  });

  it("Umami injoignable mais site présent dans la table Site : la table suffit", async () => {
    sharedClient.mockReturnValue({});
    findSite.mockRejectedValue(new Error("Umami injoignable"));
    const site = await mkSite("sans-umami.test");
    await linkRepo(site.id);
    expect((await put(site.id, { enabled: true })).status).toBe(200);
  });
});

describe("GET /api/analytics/[id]/autopilot", () => {
  it("retrouve les réglages d'un site sans Umami et d'un site Umami désigné par son identifiant de Site", async () => {
    const sans = await mkSite("sans-umami.test");
    await linkRepo(sans.id);
    await put(sans.id, { enabled: true, intervalDays: 7 });
    expect((await (await get(sans.id)).json()).intervalDays).toBe(7);

    const avec = await mkSite("avec-umami.test", { umamiWebsiteId: "umami-2" });
    await linkRepo("umami-2");
    await put(avec.id, { enabled: true, intervalDays: 5 });
    expect((await (await get(avec.id)).json()).intervalDays).toBe(5);
    expect((await (await get("umami-2")).json()).intervalDays).toBe(5);
  });
});
