import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Route des termes de marque contre une VRAIE base SQLite temporaire (migrations réelles), sans mock. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-marque-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
  await db.prisma.site.create({ data: { id: "s1", name: "ImmoTopia", domain: "immotopia.cloud", scopeValue: "" } });
  await db.prisma.site.create({ data: { id: "s2", name: "Ancien", domain: "ancien.net", scopeValue: "", archivedAt: new Date() } });
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const get = (id: string) => route.GET(new Request(`http://localhost/api/seo/${id}/marque`), ctx(id));
const put = (id: string, body: unknown, raw = false) => route.PUT(new Request(`http://localhost/api/seo/${id}/marque`, { method: "PUT", body: raw ? (body as string) : JSON.stringify(body) }), ctx(id));
const stored = async (id: string) => (await db.prisma.site.findUniqueOrThrow({ where: { id } })).brandTerms;

describe("route /api/seo/[siteId]/marque (intégration)", () => {
  it("GET sans terme : saved false, proposition fournie, sans cache", async () => {
    const res = await get("s1");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await res.json()).brand).toEqual({ terms: [], saved: false, suggested: ["immotopia"] });
  });

  it("PUT puis GET : termes assainis et enregistrés en minuscules", async () => {
    const res = await put("s1", { terms: ["ImmoTopia", "immo-topia", "Alliance Consultants", "ab", ""] });
    expect(res.status).toBe(200);
    expect((await res.json()).brand).toMatchObject({ terms: ["immotopia", "alliance consultants"], saved: true });
    expect(await stored("s1")).toBe('["immotopia","alliance consultants"]');
    expect((await (await get("s1")).json()).brand.terms).toEqual(["immotopia", "alliance consultants"]);
  });

  it("PUT liste vide : null en base, saved false", async () => {
    const res = await put("s1", { terms: [] });
    expect(res.status).toBe(200);
    expect((await res.json()).brand).toMatchObject({ terms: [], saved: false });
    expect(await stored("s1")).toBeNull();
  });

  it("404 pour un site inconnu (GET et PUT)", async () => {
    const r = await get("nope");
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBe("Site introuvable.");
    expect((await put("nope", { terms: ["abc"] })).status).toBe(404);
  });

  it("corps invalide : 400", async () => {
    expect((await put("s1", "{pas du json", true)).status).toBe(400);
    expect((await put("s1", {})).status).toBe(400);
    expect((await put("s1", { terms: "abc" })).status).toBe(400);
    expect((await put("s1", { terms: [1] })).status).toBe(400);
    expect((await put("s1", { terms: ["x".repeat(201)] })).status).toBe(400);
    expect((await put("s1", { terms: Array.from({ length: 41 }, (_, i) => `terme${i}`) })).status).toBe(400);
    expect((await put("s1", { terms: [], extra: 1 })).status).toBe(400);
    expect((await put("s1", { terms: ["a".repeat(20_000)] })).status).toBe(400);
  });

  it("site archivé : accepté, comme les autres réglages (convention de sites.ts)", async () => {
    const res = await put("s2", { terms: ["Ancien"] });
    expect(res.status).toBe(200);
    expect(await stored("s2")).toBe('["ancien"]');
  });
});
