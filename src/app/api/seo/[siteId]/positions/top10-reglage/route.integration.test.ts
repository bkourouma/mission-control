import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Route du réglage de l'enregistrement du top 10, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-reglage-route-"));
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
  await db.prisma.seoSerpTop10Settings.deleteMany();
  await db.prisma.site.deleteMany();
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const URL_ = "http://localhost/api/seo/x/positions/top10-reglage";
const get = (siteId: string) => route.GET(new Request(URL_), ctx(siteId));
const put = (siteId: string, body: unknown) => route.PUT(new Request(URL_, { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(siteId));
const rows = () => db.prisma.seoSerpTop10Settings.count();
const seed = (id: string, extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr", ...extra } });

describe("/api/seo/[siteId]/positions/top10-reglage", () => {
  it("GET sans ligne : mode par défaut, no-store, aucune ligne créée", async () => {
    await seed("siteA");
    const res = await get("siteA");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ reglage: { siteId: "siteA", mode: "tous", parDefaut: true } });
    expect(await rows()).toBe(0);
  });

  it("404 : site inconnu (GET et PUT)", async () => {
    expect((await get("fantome")).status).toBe(404);
    expect((await put("fantome", { mode: "desactive" })).status).toBe(404);
    expect(await rows()).toBe(0);
  });

  it("PUT : enregistre le mode, relu ensuite", async () => {
    await seed("siteA");
    const res = await put("siteA", { mode: "prioritaires_et_chutes" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reglage: { siteId: "siteA", mode: "prioritaires_et_chutes", parDefaut: false } });
    expect((await (await get("siteA")).json()).reglage.mode).toBe("prioritaires_et_chutes");
  });

  it("une écriture sur siteA laisse siteB intact", async () => {
    await seed("siteA");
    await seed("siteB");
    await put("siteB", { mode: "tous" });
    await put("siteA", { mode: "desactive" });
    expect((await (await get("siteA")).json()).reglage).toMatchObject({ mode: "desactive", parDefaut: false });
    expect((await (await get("siteB")).json()).reglage).toMatchObject({ mode: "tous", parDefaut: true });
    expect(await rows()).toBe(1);
  });

  it("400 : mode inconnu, champ inconnu, corps vide ou illisible, mode absent", async () => {
    await seed("siteA");
    for (const b of [{ mode: "peut-etre" }, { mode: "tous", extra: 1 }, {}, { mode: 3 }, "pas du json", []]) {
      expect((await put("siteA", b)).status, JSON.stringify(b)).toBe(400);
    }
    expect(await rows()).toBe(0);
  });

  it("site archivé : seule la désactivation est acceptée (409 sinon, rien modifié)", async () => {
    await seed("siteA", { archivedAt: new Date() });
    const refus = await put("siteA", { mode: "tous" });
    expect(refus.status).toBe(409);
    expect((await refus.json()).error).toBe("Ce site est archivé : l'enregistrement du top 10 ne peut plus être modifié (seule la désactivation reste possible).");
    expect((await put("siteA", { mode: "prioritaires_et_chutes" })).status).toBe(409);
    expect(await rows()).toBe(0);
    const ok = await put("siteA", { mode: "desactive" });
    expect(ok.status).toBe(200);
    expect((await ok.json()).reglage.mode).toBe("desactive");
  });
});
