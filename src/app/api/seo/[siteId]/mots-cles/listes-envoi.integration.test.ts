import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Routes des listes de mots-clés et de l'envoi en un clic, contre une vraie base SQLite temporaire (aucun appel réseau). */

let dir: string;
let db: typeof import("@/lib/db");
let listes: typeof import("./listes/route");
let liste: typeof import("./listes/[listId]/route");
let elements: typeof import("./listes/[listId]/elements/route");
let element: typeof import("./listes/[listId]/elements/[itemId]/route");
let envoi: typeof import("./envoi/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-listes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listes = await import("./listes/route");
  liste = await import("./listes/[listId]/route");
  elements = await import("./listes/[listId]/elements/route");
  element = await import("./listes/[listId]/elements/[itemId]/route");
  envoi = await import("./envoi/route");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const makeSite = (domain: string, extra: { archivedAt?: Date } = {}) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, country: "ci", language: "fr", ...extra } });

const req = (method: string, body?: unknown, query = "") =>
  new Request(`http://localhost/api/seo/x/mots-cles/test${query}`, {
    method,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) }) as never;

const overview = (query: string, volume: number | null, difficulty: number | null) => ({
  query,
  locationCode: 2250,
  languageCode: "fr",
  volume,
  globalVolume: null,
  trend: [],
  difficulty,
  difficultyLevel: null,
  intent: null,
  cpc: null,
  competition: null,
  serpFeatures: [],
  trafficPotential: null,
  parentTopic: null,
  collectedAt: "2026-10-01T00:00:00.000Z",
});
const item = (keyword: string, volume: number | null = null, difficulty: number | null = null) => ({
  keyword,
  locationCode: 2250,
  languageCode: "fr",
  ...(volume === null && difficulty === null ? {} : { data: overview(keyword, volume, difficulty) }),
});

async function createList(siteId: string, name: string) {
  const res = await listes.POST(req("POST", { name }), ctx({ siteId }));
  expect(res.status).toBe(201);
  return (await res.json()).list as { id: string; name: string; itemCount: number };
}

describe("listes de mots-clés", () => {
  it("cycle complet : création, ajout, lecture filtrée, renommage, retrait, suppression", async () => {
    const site = await makeSite("cycle.example");
    const created = await createList(site.id, "Ma liste");
    expect(created).toMatchObject({ name: "Ma liste", itemCount: 0 });

    const add = await elements.POST(
      req("POST", { items: [item("Chaussures Rouges", 1000, 20), item("chaussures noires", 50, 60), item("sac à dos", 500, 35), item("chaussures rouges", 1)] }),
      ctx({ siteId: site.id, listId: created.id }),
    );
    expect(add.status).toBe(201);
    const added = await add.json();
    expect(added).toMatchObject({ added: 3, alreadyPresent: 1 });
    expect(added.items).toHaveLength(3);

    const summaries = await (await listes.GET(req("GET"), ctx({ siteId: site.id }))).json();
    expect(summaries.lists).toEqual([expect.objectContaining({ id: created.id, itemCount: 3 })]);

    const all = await (await liste.GET(req("GET"), ctx({ siteId: site.id, listId: created.id }))).json();
    expect(all).toMatchObject({ total: 3, filtered: 3, page: 1, pageCount: 1 });
    expect(all.items.map((i: { keyword: string }) => i.keyword)).toEqual(["chaussures rouges", "sac à dos", "chaussures noires"]);

    const filtered = await (await liste.GET(req("GET", undefined, "?volMin=100&tri=keyword:asc"), ctx({ siteId: site.id, listId: created.id }))).json();
    expect(filtered).toMatchObject({ total: 3, filtered: 2 });
    expect(filtered.items.map((i: { keyword: string }) => i.keyword)).toEqual(["chaussures rouges", "sac à dos"]);

    const paged = await (await liste.GET(req("GET", undefined, "?taille=2&page=2"), ctx({ siteId: site.id, listId: created.id }))).json();
    expect(paged).toMatchObject({ page: 2, pageSize: 2, pageCount: 2, filtered: 3 });
    expect(paged.items).toHaveLength(1);

    const renamed = await liste.PATCH(req("PATCH", { name: "Nouvelle liste", tags: ["été"] }), ctx({ siteId: site.id, listId: created.id }));
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).list).toMatchObject({ name: "Nouvelle liste", tags: ["été"], itemCount: 3 });

    const first = all.items[0] as { id: string };
    const patched = await element.PATCH(req("PATCH", { tags: ["Phare"], note: "à traiter" }), ctx({ siteId: site.id, listId: created.id, itemId: first.id }));
    expect(patched.status).toBe(200);
    expect((await patched.json()).item).toMatchObject({ id: first.id, note: "à traiter" });

    const one = await element.DELETE(req("DELETE"), ctx({ siteId: site.id, listId: created.id, itemId: first.id }));
    expect(one.status).toBe(200);
    expect(await one.json()).toEqual({ removed: 1 });
    expect((await element.DELETE(req("DELETE"), ctx({ siteId: site.id, listId: created.id, itemId: first.id }))).status).toBe(404);

    const rest = (all.items as { id: string }[]).slice(1).map((i) => i.id);
    const removed = await elements.DELETE(req("DELETE", { itemIds: [...rest, "inconnu"] }), ctx({ siteId: site.id, listId: created.id }));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ removed: 2 });

    const del = await liste.DELETE(req("DELETE"), ctx({ siteId: site.id, listId: created.id }));
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ deleted: true });
    expect((await liste.GET(req("GET"), ctx({ siteId: site.id, listId: created.id }))).status).toBe(404);
  });

  it("site inconnu : 404 sur toutes les routes", async () => {
    const siteId = "inconnu";
    expect((await listes.GET(req("GET"), ctx({ siteId }))).status).toBe(404);
    expect((await listes.POST(req("POST", { name: "x" }), ctx({ siteId }))).status).toBe(404);
    expect((await liste.GET(req("GET"), ctx({ siteId, listId: "l" }))).status).toBe(404);
    expect((await envoi.POST(req("POST", { to: "tracking", items: [item("mot")] }), ctx({ siteId }))).status).toBe(404);
  });

  it("isolation : une liste du site A est introuvable depuis le site B", async () => {
    const a = await makeSite("a.example");
    const b = await makeSite("b.example");
    const listA = await createList(a.id, "Liste A");
    const added = await (await elements.POST(req("POST", { items: [item("mot a")] }), ctx({ siteId: a.id, listId: listA.id }))).json();
    const itemId = added.items[0].id as string;
    const p = { siteId: b.id, listId: listA.id };

    expect((await liste.GET(req("GET"), ctx(p))).status).toBe(404);
    expect((await liste.PATCH(req("PATCH", { name: "Volée" }), ctx(p))).status).toBe(404);
    expect((await liste.DELETE(req("DELETE"), ctx(p))).status).toBe(404);
    expect((await elements.POST(req("POST", { items: [item("intrus")] }), ctx(p))).status).toBe(404);
    expect((await elements.DELETE(req("DELETE", { itemIds: [itemId] }), ctx(p))).status).toBe(404);
    expect((await element.PATCH(req("PATCH", { note: "x" }), ctx({ ...p, itemId }))).status).toBe(404);
    expect((await element.DELETE(req("DELETE"), ctx({ ...p, itemId }))).status).toBe(404);
    expect((await (await listes.GET(req("GET"), ctx({ siteId: b.id }))).json()).lists).toEqual([]);

    // la liste de A est intacte
    const still = await (await liste.GET(req("GET"), ctx({ siteId: a.id, listId: listA.id }))).json();
    expect(still.list).toMatchObject({ name: "Liste A", itemCount: 1 });
  });

  it("nom déjà pris (sans casse ni accents) : 409 ; le même nom reste libre sur un autre site", async () => {
    const a = await makeSite("nom-a.example");
    const b = await makeSite("nom-b.example");
    await createList(a.id, "Été Prioritaire");
    const dup = await listes.POST(req("POST", { name: "ete prioritaire" }), ctx({ siteId: a.id }));
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ code: "list_name_taken" });
    const other = await createList(a.id, "Autre");
    const clash = await liste.PATCH(req("PATCH", { name: "ÉTÉ PRIORITAIRE" }), ctx({ siteId: a.id, listId: other.id }));
    expect(clash.status).toBe(409);
    await createList(b.id, "ete prioritaire");
  });

  it("corps invalide ou trop gros : 400 en français", async () => {
    const site = await makeSite("invalide.example");
    const created = await createList(site.id, "Valide");
    const p = { siteId: site.id, listId: created.id };

    expect((await listes.POST(req("POST", "pas du json"), ctx({ siteId: site.id }))).status).toBe(400);
    const noName = await listes.POST(req("POST", { name: "   " }), ctx({ siteId: site.id }));
    expect(noName.status).toBe(400);
    expect((await noName.json()).error).toMatch(/nom/i);
    expect((await liste.PATCH(req("PATCH", {}), ctx(p))).status).toBe(400);
    expect((await elements.POST(req("POST", { items: [] }), ctx(p))).status).toBe(400);
    expect((await elements.DELETE(req("DELETE", { itemIds: [] }), ctx(p))).status).toBe(400);
    expect((await elements.DELETE(req("DELETE", { itemIds: Array.from({ length: 501 }, (_, i) => `id${i}`) }), ctx(p))).status).toBe(400);
    expect((await envoi.POST(req("POST", { to: "ailleurs", items: [item("mot")] }), ctx({ siteId: site.id }))).status).toBe(400);
    expect((await envoi.POST(req("POST", { to: "tracking", items: [] }), ctx({ siteId: site.id }))).status).toBe(400);

    const huge = await listes.POST(req("POST", { name: "x", tags: ["y".repeat(100_000)] }), ctx({ siteId: site.id }));
    expect(huge.status).toBe(400);
    expect((await huge.json()).error).toMatch(/volumineux/);

    for (const query of ["?tri=couleur:asc", "?volMin=abc", "?tri=volume:haut"]) {
      const res = await liste.GET(req("GET", undefined, query), ctx(p));
      expect(res.status, query).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect((await liste.GET(req("GET", undefined, "?page=-1"), ctx(p))).status).toBe(400);
  });

  it("site archivé : lectures permises, écritures et envois en 409", async () => {
    const site = await makeSite("archive.example");
    const created = await createList(site.id, "Avant archivage");
    const added = await (await elements.POST(req("POST", { items: [item("mot")] }), ctx({ siteId: site.id, listId: created.id }))).json();
    const itemId = added.items[0].id as string;
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    const p = { siteId: site.id, listId: created.id };

    expect((await listes.GET(req("GET"), ctx({ siteId: site.id }))).status).toBe(200);
    expect((await liste.GET(req("GET"), ctx(p))).status).toBe(200);
    for (const res of [
      await listes.POST(req("POST", { name: "Nouvelle" }), ctx({ siteId: site.id })),
      await liste.PATCH(req("PATCH", { name: "Autre" }), ctx(p)),
      await liste.DELETE(req("DELETE"), ctx(p)),
      await elements.POST(req("POST", { items: [item("autre")] }), ctx(p)),
      await elements.DELETE(req("DELETE", { itemIds: [itemId] }), ctx(p)),
      await element.PATCH(req("PATCH", { note: "x" }), ctx({ ...p, itemId })),
      await element.DELETE(req("DELETE"), ctx({ ...p, itemId })),
      await envoi.POST(req("POST", { to: "tracking", items: [item("mot")] }), ctx({ siteId: site.id })),
      await envoi.POST(req("POST", { to: "writing", items: [item("mot")] }), ctx({ siteId: site.id })),
    ]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "site_archived" });
    }
    expect(await db.prisma.seoKeywordListItem.count({ where: { listId: created.id } })).toBe(1);
  });
});

describe("envoi en un clic", () => {
  it("vers le suivi : le mot-clé est rattaché au site", async () => {
    const site = await makeSite("suivi.example");
    const other = await makeSite("autre-suivi.example");
    const res = await envoi.POST(req("POST", { to: "tracking", items: [{ ...item("Mot Suivi"), locationLabel: "Côte d'Ivoire" }, item("autre mot")] }), ctx({ siteId: site.id }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ to: "tracking", report: { added: 2 } });
    expect(typeof body.message).toBe("string");
    const rows = await db.prisma.seoKeyword.findMany({ where: { siteId: site.id } });
    expect(rows.map((r) => r.query).sort()).toEqual(["autre mot", "mot suivi"]);
    expect(rows.every((r) => r.status === "TRACKED")).toBe(true);
    expect(await db.prisma.seoKeyword.count({ where: { siteId: other.id } })).toBe(0);

    const again = await (await envoi.POST(req("POST", { to: "tracking", items: [item("mot suivi")] }), ctx({ siteId: site.id }))).json();
    expect(again.report).toMatchObject({ added: 0, alreadyTracked: 1 });
  });

  it("vers le suivi : plafond de 500 atteint, rapport sans erreur", async () => {
    const site = await makeSite("plein.example");
    await db.prisma.seoKeyword.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({ siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query: `existant ${i}`, status: "TRACKED" })),
    });
    const res = await envoi.POST(req("POST", { to: "tracking", items: [item("un de trop")] }), ctx({ siteId: site.id }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.report.added).toBe(0);
    expect(body.report.overLimit).toHaveLength(1);
    expect(body.message).toMatch(/plafond/);
    expect(await db.prisma.seoKeyword.count({ where: { siteId: site.id, query: "un de trop" } })).toBe(0);
  });

  it("vers la rédaction : un brouillon par mot-clé, pour le bon site seulement", async () => {
    const site = await makeSite("redac.example");
    const other = await makeSite("autre-redac.example");
    const res = await envoi.POST(req("POST", { to: "writing", items: [item("Guide Complet")] }), ctx({ siteId: site.id }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.to).toBe("writing");
    expect(body.documents).toHaveLength(1);
    expect(body.documents[0]).toMatchObject({ created: true, path: `/seo/${site.id}/redaction/${body.documents[0].documentId}` });
    const doc = await db.prisma.seoWritingDocument.findUnique({ where: { id: body.documents[0].documentId } });
    expect(doc).toMatchObject({ siteId: site.id, keyword: "guide complet", status: "DRAFT" });
    expect(await db.prisma.seoWritingDocument.count({ where: { siteId: other.id } })).toBe(0);

    const again = await (await envoi.POST(req("POST", { to: "writing", items: [item("guide complet")] }), ctx({ siteId: site.id }))).json();
    expect(again.documents[0]).toMatchObject({ created: false, documentId: body.documents[0].documentId });
  });
});
