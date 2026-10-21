import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Suite du lot 6 sur les routes de l'ancien module, contre une VRAIE base SQLite temporaire :
 *  - PUT /api/analytics/[id]/repo et POST /api/projects/[id]/runs refusent (400) un site SEO archivé ;
 *  - GET search et search/keyword retrouvent le domaine par le Site (Umami non relié ici), Search Console simulé.
 */
vi.mock("@/lib/gsc", () => ({
  sharedGscClient: () => ({}),
  siteSearch: vi.fn(async (_client: unknown, domain: string) => ({ simulated: "search", domain })),
  keywordHistory: vi.fn(async (_client: unknown, domain: string, q: string) => ({ simulated: "keyword", domain, q })),
}));

let dir: string;
let db: typeof import("@/lib/db");
let repoRoute: typeof import("./route");
let runsRoute: typeof import("../../../projects/[id]/runs/route");
let searchRoute: typeof import("../search/route");
let keywordSearchRoute: typeof import("../search/keyword/route");

const ID = "umami-repo";
const ctx = <T extends object>(params: T) => ({ params: Promise.resolve(params) }) as never;
const json = (method: string, body: unknown) => new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (qs = "") => new NextRequest(`http://localhost/x${qs}`);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-legacy-repo-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  for (const k of ["UMAMI_URL", "UMAMI_USERNAME", "UMAMI_PASSWORD"]) delete process.env[k];
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  repoRoute = await import("./route");
  runsRoute = await import("../../../projects/[id]/runs/route");
  searchRoute = await import("../search/route");
  keywordSearchRoute = await import("../search/keyword/route");
  await db.prisma.site.create({ data: { name: "Repo", domain: "repo-site.com", scopeValue: "repo-site.com", umamiWebsiteId: ID } });
  const project = await db.prisma.project.create({ data: { id: "p1", name: "Projet" } });
  await db.prisma.projectRepo.create({ data: { id: "r1", projectId: project.id, fullName: "acme/repo-site", siteId: ID } });
  await db.prisma.projectRepo.create({ data: { id: "r2", projectId: project.id, fullName: "acme/autre" } });
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("recherche : le domaine vient du Site", () => {
  it("search et search/keyword fonctionnent sans Umami", async () => {
    const res = await searchRoute.GET(get("?range=30d"), ctx({ id: ID }));
    expect(res.status).toBe(200);
    expect((await res.json()).domain).toBe("repo-site.com");
    const kw = await keywordSearchRoute.GET(get("?q=audit&range=30d"), ctx({ id: ID }));
    expect(kw.status).toBe(200);
    expect(await kw.json()).toMatchObject({ domain: "repo-site.com", q: "audit" });
  });

  it("un site inconnu sans Umami est refusé proprement (400)", async () => {
    const res = await searchRoute.GET(get(), ctx({ id: "inconnu" }));
    expect(res.status).toBe(400);
  });

  it("la lecture reste permise pour un site archivé", async () => {
    await db.prisma.site.update({ where: { umamiWebsiteId: ID }, data: { archivedAt: new Date() } });
    expect((await searchRoute.GET(get(), ctx({ id: ID }))).status).toBe(200);
    await db.prisma.site.update({ where: { umamiWebsiteId: ID }, data: { archivedAt: null } });
  });
});

describe("site archivé : dépôt et délégation refusés", () => {
  it("site actif : le dépôt se lie et se délie, la tâche est confiée", async () => {
    expect((await repoRoute.PUT(json("PUT", { repoId: null }), ctx({ id: ID }))).status).toBe(200);
    expect((await repoRoute.PUT(json("PUT", { repoId: "r1" }), ctx({ id: ID }))).status).toBe(200);
    const run = await runsRoute.POST(json("POST", { repo: "acme/repo-site", title: "Corriger les titres" }), ctx({ id: "p1" }));
    expect(run.status).toBe(201);
  });

  it("site archivé : PUT du dépôt et POST d'une tâche refusés en 400, rien n'est écrit", async () => {
    const runsBefore = await db.prisma.claudeRun.count();
    await db.prisma.site.update({ where: { umamiWebsiteId: ID }, data: { archivedAt: new Date() } });

    const put = await repoRoute.PUT(json("PUT", { repoId: null }), ctx({ id: ID }));
    expect(put.status).toBe(400);
    expect((await put.json()).error).toBe("Ce site est archivé : réactivez-le pour modifier son dépôt.");
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: "r1" } })).siteId).toBe(ID);

    const run = await runsRoute.POST(json("POST", { repo: "ACME/Repo-Site", title: "Autre tâche" }), ctx({ id: "p1" }));
    expect(run.status).toBe(400);
    expect((await run.json()).error).toBe("Ce site est archivé : réactivez-le pour lui confier une tâche.");
    expect(await db.prisma.claudeRun.count()).toBe(runsBefore);
  });

  it("un dépôt sans lien avec un site SEO n'est pas concerné", async () => {
    const run = await runsRoute.POST(json("POST", { repo: "acme/autre", title: "Tâche libre" }), ctx({ id: "p1" }));
    expect(run.status).toBe(201);
  });
});
