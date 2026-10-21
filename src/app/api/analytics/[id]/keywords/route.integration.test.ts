import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Routes de l'ancien module rattachées au Site (mots-clés, analyses) contre une VRAIE base SQLite temporaire :
 * le domaine vient du Site du module SEO (Umami non relié ici), et un site archivé refuse toute écriture (400, vouvoiement).
 */

let dir: string;
let db: typeof import("@/lib/db");
let keywordsRoute: typeof import("./route");
let keywordRoute: typeof import("./[keywordId]/route");
let auditsRoute: typeof import("../audits/route");

const ID = "umami-route";
const ctx = <T extends object>(params: T) => ({ params: Promise.resolve(params) }) as never;
const post = (body: unknown) => new NextRequest("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const patch = (body: unknown) => new NextRequest("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-legacy-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  // Ni Umami, ni DataForSEO, ni Search Console : seul le Site du module SEO fournit le domaine.
  for (const k of ["UMAMI_URL", "UMAMI_USERNAME", "UMAMI_PASSWORD", "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "GSC_CREDENTIALS"]) delete process.env[k];
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  keywordsRoute = await import("./route");
  keywordRoute = await import("./[keywordId]/route");
  auditsRoute = await import("../audits/route");
  await db.prisma.site.create({ data: { name: "Route", domain: "route.com", scopeValue: "route.com", umamiWebsiteId: ID } });
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("routes rattachées au Site", () => {
  it("site actif sans Umami : le domaine vient du Site, le mot-clé est ajouté puis décidé", async () => {
    const res = await keywordsRoute.POST(post({ query: "audit seo" }), ctx({ id: ID }));
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const row = await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id } });
    const site = await db.prisma.site.findUniqueOrThrow({ where: { umamiWebsiteId: ID } });
    expect(row).toMatchObject({ siteDomain: "route.com", siteId: ID, seoSiteId: site.id, source: "manual", status: "TRACKED" });
    // Aucun relevé immédiat : la position est relevée au prochain passage hebdomadaire du worker.
    expect(await db.prisma.seoRankCheck.count()).toBe(0);
    expect(await db.prisma.serpCheck.count()).toBe(0);
    const list = await (await keywordsRoute.GET(new NextRequest("http://localhost/x"), ctx({ id: ID }))).json();
    expect(list).toMatchObject({ domain: "route.com", configured: false, maxTracked: 500, country: "ci" });
    expect(list.tracked.map((t: { query: string }) => t.query)).toEqual(["audit seo"]);
    const upd = await keywordRoute.PATCH(patch({ status: "REJECTED" }), ctx({ id: ID, keywordId: id }));
    expect(upd.status).toBe(200);
    expect(await upd.json()).toEqual({ id, status: "REJECTED" });
    // Même mot-clé ajouté deux fois : 409 ; mot-clé trop court : 400.
    expect((await keywordsRoute.POST(post({ query: "audit seo" }), ctx({ id: ID }))).status).toBe(201); // écarté : il redevient suivi
    expect((await keywordsRoute.POST(post({ query: "audit seo" }), ctx({ id: ID }))).status).toBe(409);
    expect((await keywordsRoute.POST(post({ query: "a" }), ctx({ id: ID }))).status).toBe(400);
    await keywordRoute.PATCH(patch({ status: "REJECTED" }), ctx({ id: ID, keywordId: id }));
  });

  it("site archivé : lecture permise, ajout, décision et analyse refusés en 400", async () => {
    const kw = await db.prisma.seoKeyword.findFirstOrThrow({ where: { siteId: ID } });
    await db.prisma.site.update({ where: { umamiWebsiteId: ID }, data: { archivedAt: new Date() } });

    expect((await keywordsRoute.GET(new NextRequest("http://localhost/x"), ctx({ id: ID }))).status).toBe(200);

    const add = await keywordsRoute.POST(post({ query: "autre mot" }), ctx({ id: ID }));
    expect(add.status).toBe(400);
    expect((await add.json()).error).toBe("Ce site est archivé : réactivez-le pour modifier ses mots-clés.");

    const upd = await keywordRoute.PATCH(patch({ status: "TRACKED" }), ctx({ id: ID, keywordId: kw.id }));
    expect(upd.status).toBe(400);
    expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).status).toBe("REJECTED");

    const audit = await auditsRoute.POST(post({ range: "30d" }), ctx({ id: ID }));
    expect(audit.status).toBe(400);
    expect((await audit.json()).error).toBe("Ce site est archivé : réactivez-le pour lancer une analyse.");
    expect(await db.prisma.claudeRun.count({ where: { siteId: ID } })).toBe(0);
    expect(await db.prisma.seoKeyword.count({ where: { siteId: ID } })).toBe(1);
  });

  it("une période invalide est refusée avant toute analyse", async () => {
    await db.prisma.site.update({ where: { umamiWebsiteId: ID }, data: { archivedAt: null } });
    const res = await auditsRoute.POST(post({ range: "abc" }), ctx({ id: ID }));
    expect(res.status).toBe(400);
  });
});
