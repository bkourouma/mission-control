import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CompetitorDto, FolderDto, GscPropertiesResult, SiteDetailDto, SiteDto, SitesListDto, UmamiImportResult, UmamiWebsitesResult } from "@/lib/seo/sites-types";

/**
 * Routes /api/seo/sites/** contre une VRAIE base SQLite temporaire (migrations réelles) :
 * les gestionnaires exportés sont appelés directement, comme le fait Next.
 */

let dir: string;
let db: typeof import("@/lib/db");
let sitesRoute: typeof import("./route");
let siteRoute: typeof import("./[siteId]/route");
let archiveRoute: typeof import("./[siteId]/archive/route");
let competitorsRoute: typeof import("./[siteId]/concurrents/route");
let competitorRoute: typeof import("./[siteId]/concurrents/[competitorId]/route");
let foldersRoute: typeof import("./folders/route");
let orderRoute: typeof import("./folders/ordre/route");
let folderRoute: typeof import("./folders/[folderId]/route");
let importRoute: typeof import("./import-umami/route");
let gscRoute: typeof import("./gsc-properties/route");
let umamiRoute: typeof import("./umami-websites/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-sites-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  // Ni Umami ni Search Console : les routes doivent répondre « non configuré », sans erreur.
  for (const k of ["UMAMI_URL", "UMAMI_USERNAME", "UMAMI_PASSWORD", "GSC_CREDENTIALS"]) delete process.env[k];
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sitesRoute = await import("./route");
  siteRoute = await import("./[siteId]/route");
  archiveRoute = await import("./[siteId]/archive/route");
  competitorsRoute = await import("./[siteId]/concurrents/route");
  competitorRoute = await import("./[siteId]/concurrents/[competitorId]/route");
  foldersRoute = await import("./folders/route");
  orderRoute = await import("./folders/ordre/route");
  folderRoute = await import("./folders/[folderId]/route");
  importRoute = await import("./import-umami/route");
  gscRoute = await import("./gsc-properties/route");
  umamiRoute = await import("./umami-websites/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo/sites${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
const rawReq = (method: string, path: string, body: string) =>
  new NextRequest(`http://localhost/api/seo/sites${path}`, { method, headers: { "content-type": "application/json" }, body });
/** Contexte de route typé par Next (RouteContext) : seul `params` est utilisé par les gestionnaires. */
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const json = async <T>(res: Response) => (await res.json()) as T;

describe("routes /api/seo/sites", () => {
  let site: SiteDto;
  let folder: FolderDto;
  let competitor: CompetitorDto;

  it("création d'un site (201), lecture, liste", async () => {
    const res = await sitesRoute.POST(req("POST", "", { domain: "https://www.Exemple.com/blog", name: "Exemple" }));
    expect(res.status).toBe(201);
    site = await json<SiteDto>(res);
    expect(site).toMatchObject({ name: "Exemple", domain: "exemple.com", scope: "DOMAIN", country: "ci", language: "fr", archived: false, folderId: null });

    const detailRes = await siteRoute.GET(req("GET", `/${site.id}`), ctx(({ siteId: site.id })));
    expect(detailRes.status).toBe(200);
    expect(await json<SiteDetailDto>(detailRes)).toMatchObject({ id: site.id, competitors: [], folder: null, repo: null });

    const list = await json<SitesListDto>(await sitesRoute.GET(req("GET", "")));
    expect(list.sites.map((s) => s.id)).toContain(site.id);
  });

  it("modification (PATCH)", async () => {
    const res = await siteRoute.PATCH(req("PATCH", `/${site.id}`, { name: "Exemple SA", city: "Abidjan" }), ctx({ siteId: site.id }));
    expect(res.status).toBe(200);
    expect(await json<SiteDetailDto>(res)).toMatchObject({ id: site.id, name: "Exemple SA", city: "Abidjan" });
  });

  it("dossier : créé, renommé, rempli par un site, réordonné", async () => {
    const created = await foldersRoute.POST(req("POST", "/folders", { name: "Clients" }));
    expect(created.status).toBe(201);
    folder = await json<FolderDto>(created);
    expect(folder).toMatchObject({ name: "Clients", siteCount: 0 });

    const renamed = await folderRoute.PATCH(req("PATCH", `/folders/${folder.id}`, { name: "Marques" }), ctx({ folderId: folder.id }));
    expect(await json<FolderDto>(renamed)).toMatchObject({ id: folder.id, name: "Marques" });

    const second = await json<FolderDto>(await foldersRoute.POST(req("POST", "/folders", { name: "Internes" })));
    const reordered = await json<FolderDto[]>(await orderRoute.PUT(req("PUT", "/folders/ordre", { ids: [second.id, folder.id] })));
    expect(reordered.map((f) => f.id)).toEqual([second.id, folder.id]);
    expect((await json<FolderDto[]>(await foldersRoute.GET())).map((f) => f.id)).toEqual([second.id, folder.id]);

    // Le site est rangé dans le dossier, puis le dossier supprimé : le site reste, sans dossier.
    const moved = await json<SiteDetailDto>(await siteRoute.PATCH(req("PATCH", `/${site.id}`, { folderId: folder.id }), ctx({ siteId: site.id })));
    expect(moved.folder).toEqual({ id: folder.id, name: "Marques" });
    const del = await folderRoute.DELETE(req("DELETE", `/folders/${folder.id}`), ctx({ folderId: folder.id }));
    expect(del.status).toBe(204);
    expect(await del.text()).toBe("");
    expect(await json<SiteDetailDto>(await siteRoute.GET(req("GET", `/${site.id}`), ctx({ siteId: site.id })))).toMatchObject({ folderId: null, folder: null });
    await folderRoute.DELETE(req("DELETE", `/folders/${second.id}`), ctx({ folderId: second.id }));
  });

  it("concurrent ajouté (201), doublon (409), retiré (204)", async () => {
    const res = await competitorsRoute.POST(req("POST", `/${site.id}/concurrents`, { domain: "https://www.Rival.com/", name: "Rival" }), ctx({ siteId: site.id }));
    expect(res.status).toBe(201);
    competitor = await json<CompetitorDto>(res);
    expect(competitor).toMatchObject({ domain: "rival.com", name: "Rival" });

    const dup = await competitorsRoute.POST(req("POST", `/${site.id}/concurrents`, { domain: "rival.com" }), ctx({ siteId: site.id }));
    expect(dup.status).toBe(409);
    expect((await json<{ error: string }>(dup)).error).toMatch(/\S/);

    const list = await json<CompetitorDto[]>(await competitorsRoute.GET(req("GET", `/${site.id}/concurrents`), ctx({ siteId: site.id })));
    expect(list.map((c) => c.id)).toEqual([competitor.id]);

    const del = await competitorRoute.DELETE(req("DELETE", `/${site.id}/concurrents/${competitor.id}`), ctx({ siteId: site.id, competitorId: competitor.id }));
    expect(del.status).toBe(204);
    expect(await json<CompetitorDto[]>(await competitorsRoute.GET(req("GET", `/${site.id}/concurrents`), ctx({ siteId: site.id })))).toEqual([]);
  });

  it("archivage, liste avec ?archives=1, désarchivage", async () => {
    const archived = await archiveRoute.POST(req("POST", `/${site.id}/archive`, { archived: true }), ctx({ siteId: site.id }));
    expect(archived.status).toBe(200);
    expect(await json<SiteDto>(archived)).toMatchObject({ id: site.id, archived: true });
    expect(typeof (await json<SiteDto>(await archiveRoute.POST(req("POST", `/${site.id}/archive`, { archived: true }), ctx({ siteId: site.id })))).archivedAt).toBe("string");

    const hidden = await json<SitesListDto>(await sitesRoute.GET(req("GET", "")));
    expect(hidden.sites.map((s) => s.id)).not.toContain(site.id);
    const withArchived = await json<SitesListDto>(await sitesRoute.GET(req("GET", "?archives=1")));
    expect(withArchived.sites.map((s) => s.id)).toContain(site.id);

    const back = await json<SiteDto>(await archiveRoute.POST(req("POST", `/${site.id}/archive`, { archived: false }), ctx({ siteId: site.id })));
    expect(back).toMatchObject({ archived: false, archivedAt: null });
  });

  it("cas d'erreur : 400 en français, 404, 409", async () => {
    const badDomain = await sitesRoute.POST(req("POST", "", { domain: "pas un domaine" }));
    expect(badDomain.status).toBe(400);
    expect((await json<{ error: string }>(badDomain)).error).toMatch(/domaine est invalide/);

    const notJson = await sitesRoute.POST(rawReq("POST", "", "{pas du json"));
    expect(notJson.status).toBe(400);
    expect((await json<{ error: string }>(notJson)).error).toMatch(/JSON invalide/);

    const emptyFolder = await foldersRoute.POST(req("POST", "/folders", { name: "   " }));
    expect(emptyFolder.status).toBe(400);
    expect((await json<{ error: string }>(emptyFolder)).error).toBe("Donnez un nom au dossier.");

    const badArchive = await archiveRoute.POST(req("POST", `/${site.id}/archive`, { archived: "oui" }), ctx({ siteId: site.id }));
    expect(badArchive.status).toBe(400);

    const unknown = await siteRoute.GET(req("GET", "/inconnu"), ctx({ siteId: "inconnu" }));
    expect(unknown.status).toBe(404);
    expect((await json<{ error: string }>(unknown)).error).toMatch(/introuvable/);
    expect((await siteRoute.DELETE(req("DELETE", "/inconnu"), ctx({ siteId: "inconnu" }))).status).toBe(404);
    expect((await folderRoute.PATCH(req("PATCH", "/folders/inconnu", { name: "X" }), ctx({ folderId: "inconnu" }))).status).toBe(404);
    expect((await competitorRoute.DELETE(req("DELETE", `/${site.id}/concurrents/inconnu`), ctx({ siteId: site.id, competitorId: "inconnu" }))).status).toBe(404);

    // Doublon : deux dossiers du même nom, deux sites liés au même site Umami.
    await foldersRoute.POST(req("POST", "/folders", { name: "Doublon" }));
    expect((await foldersRoute.POST(req("POST", "/folders", { name: "doublon" }))).status).toBe(409);
    const umamiId = "3f2a9c1e-1111-4222-8333-444455556666";
    const linked = await sitesRoute.POST(req("POST", "", { domain: "autre.com", umamiWebsiteId: umamiId }));
    expect(linked.status).toBe(201);
    expect((await sitesRoute.POST(req("POST", "", { domain: "troisieme.com", umamiWebsiteId: umamiId }))).status).toBe(409);
  });

  it("suppression d'un site (204), puis introuvable", async () => {
    const del = await siteRoute.DELETE(req("DELETE", `/${site.id}`), ctx({ siteId: site.id }));
    expect(del.status).toBe(204);
    expect(await del.text()).toBe("");
    expect((await siteRoute.GET(req("GET", `/${site.id}`), ctx({ siteId: site.id }))).status).toBe(404);
  });

  it("sans Umami ni Search Console : « non configuré », jamais d'erreur", async () => {
    const imported = await importRoute.POST();
    expect(imported.status).toBe(200);
    expect(await json<UmamiImportResult>(imported)).toMatchObject({ configured: false, created: [], linked: [], skipped: [], redirectSiteId: null });

    const gsc = await gscRoute.GET();
    expect(gsc.status).toBe(200);
    expect(await json<GscPropertiesResult>(gsc)).toMatchObject({ configured: false, properties: [] });

    const umami = await umamiRoute.GET();
    expect(umami.status).toBe(200);
    expect(await json<UmamiWebsitesResult>(umami)).toMatchObject({ configured: false, websites: [] });
  });
});
