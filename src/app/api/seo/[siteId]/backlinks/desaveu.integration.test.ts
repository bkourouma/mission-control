import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Routes /api/seo/[siteId]/backlinks/desaveu/** contre une VRAIE base SQLite temporaire. Aucun appel DataForSEO. */

let dir: string;
let db: typeof import("@/lib/db");
let list: typeof import("./desaveu/route");
let entry: typeof import("./desaveu/[entryId]/route");
let file: typeof import("./desaveu/fichier/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bl-disavow-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  list = await import("./desaveu/route");
  entry = await import("./desaveu/[entryId]/route");
  file = await import("./desaveu/fichier/route");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let siteId: string;
beforeEach(async () => {
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } })).id;
});

const BASE = "http://localhost/api/seo";
const url = (id: string, path = "") => `${BASE}/${id}/backlinks/desaveu${path}`;
const ctx = <T>(id: string, entryId?: string) => ({ params: Promise.resolve({ siteId: id, ...(entryId ? { entryId } : {}) }) }) as unknown as T;
type LC<K extends "GET" | "POST"> = Parameters<Extract<(typeof import("./desaveu/route"))[K], (...a: never[]) => unknown>>[1];
type EC<K extends "PATCH" | "DELETE"> = Parameters<Extract<(typeof import("./desaveu/[entryId]/route"))[K], (...a: never[]) => unknown>>[1];
type FC = Parameters<(typeof import("./desaveu/fichier/route"))["GET"]>[1];

const add = (id: string, body: unknown) => list.POST(new Request(url(id), { method: "POST", body: JSON.stringify(body) }), ctx<LC<"POST">>(id));
const getList = (id = siteId) => list.GET(new Request(url(id)), ctx<LC<"GET">>(id));

describe("liste et ajout", () => {
  it("liste vide au départ, no-store", async () => {
    const res = await getList();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ items: [], total: 0 });
  });

  it("ajoute un domaine (201, normalisé) et une page, puis les liste", async () => {
    const d = await add(siteId, { type: "domain", value: "https://WWW.Spam.com/x", note: "annuaire" });
    expect(d.status).toBe(201);
    expect(await d.json()).toMatchObject({ created: true, entry: { type: "domain", value: "spam.com", note: "annuaire" } });
    expect((await add(siteId, { type: "url", value: "https://autre.com/p" })).status).toBe(201);
    const body = await (await getList()).json();
    expect(body.total).toBe(2);
    expect(body.items.map((i: { value: string }) => i.value).sort()).toEqual(["https://autre.com/p", "spam.com"]);
  });

  it("doublon : 200, pas de nouvelle ligne, la note est mise à jour (et conservée si absente)", async () => {
    await add(siteId, { type: "domain", value: "spam.com", note: "v1" });
    const again = await add(siteId, { type: "domain", value: "www.spam.com", note: "v2" });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ created: false, entry: { note: "v2" } });
    const noNote = await add(siteId, { type: "domain", value: "spam.com" });
    expect(await noNote.json()).toMatchObject({ created: false, entry: { note: "v2" } });
    expect((await (await getList()).json()).total).toBe(1);
  });

  it("corps invalide : 400 invalid_param", async () => {
    for (const body of [{}, { type: "domain" }, { type: "domain", value: "pas un domaine" }, { type: "url", value: "ftp://a.com/x" }, { type: "autre", value: "a.com" }, { type: "domain", value: "a.com", note: 5 }, { type: "domain", value: "exemple.com" }]) {
      const res = await add(siteId, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toMatchObject({ code: "invalid_param", error: expect.any(String) });
    }
    const notJson = await list.POST(new Request(url(siteId), { method: "POST", body: "pas du json" }), ctx<LC<"POST">>(siteId));
    expect(notJson.status).toBe(400);
    expect((await (await getList()).json()).total).toBe(0);
  });

  it("site inconnu : 404 ; site archivé : écriture refusée (409), lecture permise", async () => {
    expect((await getList("inconnu")).status).toBe(404);
    expect((await add("inconnu", { type: "domain", value: "a.com" })).status).toBe(404);
    await db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: new Date() } });
    const res = await add(siteId, { type: "domain", value: "a.com" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "site_archived" });
    expect((await getList()).status).toBe(200);
  });
});

describe("modifier la note et retirer", () => {
  async function seed(id = siteId) {
    return (await db.prisma.seoDisavow.create({ data: { siteId: id, type: "domain", value: "spam.com", note: "avant" } })).id;
  }
  const patch = (id: string, entryId: string, body: unknown) => entry.PATCH(new Request(url(id, `/${entryId}`), { method: "PATCH", body: JSON.stringify(body) }), ctx<EC<"PATCH">>(id, entryId));
  const del = (id: string, entryId: string) => entry.DELETE(new Request(url(id, `/${entryId}`), { method: "DELETE" }), ctx<EC<"DELETE">>(id, entryId));

  it("PATCH change ou efface la note", async () => {
    const id = await seed();
    const res = await patch(siteId, id, { note: "après\nsur deux lignes" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ entry: { id, note: "après sur deux lignes" } });
    expect(await (await patch(siteId, id, { note: null })).json()).toMatchObject({ entry: { note: null } });
    expect((await patch(siteId, id, {})).status).toBe(400);
    expect((await patch(siteId, id, { note: 3 })).status).toBe(400);
  });

  it("DELETE retire l'entrée ; une seconde fois : 404", async () => {
    const id = await seed();
    const res = await del(siteId, id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await del(siteId, id)).status).toBe(404);
    expect((await (await getList()).json()).total).toBe(0);
  });

  it("entrée d'un autre site : 404, et rien n'est modifié ni supprimé", async () => {
    const other = await db.prisma.site.create({ data: { name: "B", domain: "b.com", scopeValue: "b.com", country: "ci", language: "fr" } });
    const foreign = await seed(other.id);
    expect((await patch(siteId, foreign, { note: "piraté" })).status).toBe(404);
    expect((await del(siteId, foreign)).status).toBe(404);
    expect(await db.prisma.seoDisavow.findUniqueOrThrow({ where: { id: foreign } })).toMatchObject({ note: "avant" });
    expect((await (await getList(other.id)).json()).total).toBe(1);
  });
});

describe("fichier", () => {
  const getFile = (id = siteId) => file.GET(new Request(url(id, "/fichier")), ctx<FC>(id));

  it("liste vide : 409 no_data", async () => {
    const res = await getFile();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "no_data" });
  });

  it("texte en pièce jointe : domaines d'abord, puis pages, notes en commentaire, uniquement ce site", async () => {
    const other = await db.prisma.site.create({ data: { name: "B", domain: "b.com", scopeValue: "b.com", country: "ci", language: "fr" } });
    await db.prisma.seoDisavow.create({ data: { siteId: other.id, type: "domain", value: "autre-site.com" } });
    await add(siteId, { type: "url", value: "https://z.com/p" });
    await add(siteId, { type: "domain", value: "spam.com", note: "annuaire payant" });
    const res = await getFile();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="desaveu-exemple\.com-\d{4}-\d{2}-\d{2}\.txt"$/);
    const text = await res.text();
    expect(text).toContain("# Site : exemple.com");
    expect(text).toContain("# Nombre d'entrées : 2");
    expect(text).toContain("# annuaire payant\ndomain:spam.com\nhttps://z.com/p\n");
    expect(text.indexOf("domain:spam.com")).toBeLessThan(text.indexOf("https://z.com/p"));
    expect(text).not.toContain("autre-site.com");
  });

  it("site inconnu : 404", async () => {
    expect((await getFile("inconnu")).status).toBe(404);
  });
});
