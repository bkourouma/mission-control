import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ChartAnnotationDto } from "@/lib/seo/annotations/types";

/** Routes /api/seo/[siteId]/annotations/** contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("./route");
let itemRoute: typeof import("./[annotationId]/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-annot-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("./route");
  itemRoute = await import("./[annotationId]/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoChartAnnotation.deleteMany();
  await db.prisma.seoPublication.deleteMany();
  await db.prisma.seoDeploymentObservation.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const json = async <T>(res: Response) => (await res.json()) as T;
const mkSite = (domain: string) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });

const list = async (siteId: string, query = "") =>
  (await json<{ annotations: ChartAnnotationDto[] }>(await listRoute.GET(req("GET", `/${siteId}/annotations${query}`), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId })))).annotations;
const create = (siteId: string, body: unknown) => listRoute.POST(req("POST", `/${siteId}/annotations`, body), ctx<Parameters<typeof listRoute.POST>[1]>({ siteId }));
const patch = (siteId: string, id: string, body: unknown) => itemRoute.PATCH(req("PATCH", `/${siteId}/annotations/${id}`, body), ctx<Parameters<typeof itemRoute.PATCH>[1]>({ siteId, annotationId: id }));
const remove = (siteId: string, id: string) => itemRoute.DELETE(req("DELETE", `/${siteId}/annotations/${id}`), ctx<Parameters<typeof itemRoute.DELETE>[1]>({ siteId, annotationId: id }));

describe("routes annotations d'un site", () => {
  it("crée pour ce site et pour tous les sites, puis liste (site + « tous les sites »), sans fuite vers un autre site", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const one = await create(a.id, { date: "2026-03-10", type: "deploy", label: "Refonte", url: "https://a.com/pr/1" });
    expect(one.status).toBe(201);
    expect(await json<ChartAnnotationDto>(one)).toMatchObject({ scope: "site", source: "manual", editable: true, url: "https://a.com/pr/1" });
    const all = await create(a.id, { date: "2026-03-13", type: "google_update", label: "Core update de mars", scope: "all" });
    expect(await json<ChartAnnotationDto>(all)).toMatchObject({ scope: "all", type: "google_update" });
    await create(b.id, { date: "2026-03-11", type: "manual", label: "Seulement B" });

    expect((await list(a.id)).map((x) => x.label).sort()).toEqual(["Core update de mars", "Refonte"]);
    expect((await list(b.id)).map((x) => x.label).sort()).toEqual(["Core update de mars", "Seulement B"]);
    expect((await list(a.id, "?du=2026-03-12&au=2026-03-31")).map((x) => x.label)).toEqual(["Core update de mars"]);
  });

  it("la liste inclut les publications réussies et les déploiements vérifiés, en lecture seule, sans rien écrire dans la table", async () => {
    const site = await mkSite("a.com");
    const other = await mkSite("b.com");
    const doc = await db.prisma.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: "a.com", keyword: "logiciel", title: "Guide du logiciel immobilier" } });
    const pub = { siteId: site.id, postId: 1, contentHash: "h" };
    await db.prisma.seoPublication.create({ data: { ...pub, documentId: doc.id, status: "VERIFIED", publishedAt: new Date("2026-03-12T10:00:00Z") } });
    await db.prisma.seoPublication.create({ data: { ...pub, documentId: "doc-en-cours", status: "PUBLISHING", publishedAt: new Date("2026-03-12T10:00:00Z") } });
    await db.prisma.seoPublication.create({ data: { siteId: other.id, postId: 2, contentHash: "h", documentId: "doc-autre", status: "VERIFIED", publishedAt: new Date("2026-03-12T10:00:00Z") } });
    const run = { siteId: site.id, repo: "org/a", commitSha: "abcdef1234567", runUrl: "https://github.com/org/a/actions/runs/9" };
    await db.prisma.seoDeploymentObservation.create({ data: { ...run, runId: "9", state: "VERIFIED", checkedAt: new Date("2026-03-14T08:00:00Z") } });
    await db.prisma.seoDeploymentObservation.create({ data: { ...run, runId: "10", state: "WAITING" } });
    await db.prisma.seoDeploymentObservation.create({ data: { ...run, runId: "11", state: "REGRESSION", checkedAt: new Date("2026-03-15T08:00:00Z") } });

    const items = await list(site.id, "?du=2026-03-01&au=2026-03-31");
    expect(items).toHaveLength(2);
    const content = items.find((x) => x.type === "content");
    const deploy = items.find((x) => x.type === "deploy");
    expect(content).toMatchObject({ date: "2026-03-12", label: "Guide du logiciel immobilier", source: "automatic", editable: false });
    expect(deploy).toMatchObject({ date: "2026-03-14", label: "Déploiement vérifié (abcdef1)", url: "https://github.com/org/a/actions/runs/9", source: "automatic", editable: false });
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
    expect(await list(site.id, "?du=2026-04-01&au=2026-04-30")).toEqual([]);
  });

  it("modifie (libellé, portée) et supprime une annotation manuelle ; « tous les sites » se modifie depuis un autre site", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const created = await json<ChartAnnotationDto>(await create(a.id, { date: "2026-03-13", type: "google_update", label: "Core update", scope: "all" }));
    const edited = await patch(b.id, created.id, { label: "Core update de mars", url: "" });
    expect(edited.status).toBe(200);
    expect(await json<ChartAnnotationDto>(edited)).toMatchObject({ label: "Core update de mars", url: null, scope: "all" });
    const narrowed = await json<ChartAnnotationDto>(await patch(b.id, created.id, { scope: "site" }));
    expect(narrowed.scope).toBe("site");
    expect((await db.prisma.seoChartAnnotation.findUniqueOrThrow({ where: { id: created.id } })).siteId).toBe(b.id);
    expect((await patch(a.id, created.id, { label: "X" })).status).toBe(404);

    expect((await remove(b.id, created.id)).status).toBe(200);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
    expect((await remove(b.id, created.id)).status).toBe(404);
  });

  it("refuse (403) de modifier ou supprimer une annotation autopilote ou un événement automatique", async () => {
    const site = await mkSite("a.com");
    const row = await db.prisma.seoChartAnnotation.create({ data: { siteId: site.id, date: "2026-03-13", type: "deploy", label: "Auto", source: "autopilot" } });
    const listed = (await list(site.id, "?du=2026-03-01&au=2026-03-31")).find((x) => x.id === row.id);
    expect(listed).toMatchObject({ source: "autopilot", editable: false });
    expect((await patch(site.id, row.id, { label: "X" })).status).toBe(403);
    expect((await remove(site.id, row.id)).status).toBe(403);
    expect((await patch(site.id, "auto:publication:abc", { label: "X" })).status).toBe(403);
    expect((await remove(site.id, "auto:deploiement:abc")).status).toBe(403);
    expect((await db.prisma.seoChartAnnotation.findUniqueOrThrow({ where: { id: row.id } })).label).toBe("Auto");
  });

  it("404 : site inconnu, annotation d'un autre site ou inexistante", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const mine = await json<ChartAnnotationDto>(await create(a.id, { date: "2026-03-13", type: "manual", label: "À moi" }));
    expect((await listRoute.GET(req("GET", "/nope/annotations"), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId: "nope" }))).status).toBe(404);
    expect((await create("nope", { date: "2026-03-13", type: "manual", label: "x" })).status).toBe(404);
    expect((await patch(b.id, mine.id, { label: "Piraté" })).status).toBe(404);
    expect((await remove(b.id, mine.id)).status).toBe(404);
    expect((await remove(a.id, "inconnue")).status).toBe(404);
    expect((await db.prisma.seoChartAnnotation.findUniqueOrThrow({ where: { id: mine.id } })).label).toBe("À moi");
  });

  it("site archivé : écriture refusée en 409 (créer, modifier, supprimer), lecture toujours possible", async () => {
    const site = await mkSite("a.com");
    const created = await json<ChartAnnotationDto>(await create(site.id, { date: "2026-03-13", type: "manual", label: "Avant archivage" }));
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date("2026-09-01T00:00:00Z") } });
    const message = "Ce site est archivé : réactivez-le pour modifier ses annotations.";
    const post = await create(site.id, { date: "2026-03-14", type: "manual", label: "Refusée" });
    expect(post.status).toBe(409);
    expect((await json<{ error: string }>(post)).error).toBe(message);
    const edit = await patch(site.id, created.id, { label: "Piratée" });
    expect(edit.status).toBe(409);
    expect((await json<{ error: string }>(edit)).error).toBe(message);
    expect((await remove(site.id, created.id)).status).toBe(409);
    expect((await list(site.id)).map((x) => x.label)).toEqual(["Avant archivage"]);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(1);
  });

  it("400 avec un message français : date, type, libellé, lien, portée, corps, plage", async () => {
    const site = await mkSite("a.com");
    const bad = async (body: unknown) => {
      const res = await create(site.id, body);
      expect(res.status).toBe(400);
      return (await json<{ error: string }>(res)).error;
    };
    expect(await bad({ date: "2026-02-30", type: "manual", label: "x" })).toContain("date");
    expect(await bad({ date: "2026-03-01", type: "inconnu", label: "x" })).toBe("Le type d'annotation n'est pas reconnu.");
    expect(await bad({ date: "2026-03-01", type: "manual", label: "   " })).toBe("Le libellé est obligatoire.");
    expect(await bad({ date: "2026-03-01", type: "manual", label: "a".repeat(81) })).toContain("80 caractères");
    expect(await bad({ date: "2026-03-01", type: "manual", label: "x", url: "javascript:alert(1)" })).toContain("http");
    expect(await bad({ date: "2026-03-01", type: "manual", label: "x", scope: "monde" })).toContain("portée");
    expect(await bad("pas du json")).toBe("Corps de requête JSON invalide.");
    expect((await patch(site.id, "x", {})).status).toBe(400);
    const range = await listRoute.GET(req("GET", `/${site.id}/annotations?du=2026-05-01&au=2026-04-01`), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId: site.id }));
    expect(range.status).toBe(400);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
  });
});
