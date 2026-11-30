import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** GET / PUT / DELETE /api/seo/superviseur/centre/regles contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const URL_REGLES = "http://localhost/api/seo/superviseur/centre/regles";

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-centre-regles-route-"));
  const url = toUrl(join(dir, "regles.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoCentreRegle.deleteMany();
  await db.prisma.site.deleteMany();
});

const put = (body: unknown) => route.PUT(new Request(URL_REGLES, { method: "PUT", body: JSON.stringify(body) }));
const del = (qs: string) => route.DELETE(new Request(`${URL_REGLES}${qs}`, { method: "DELETE" }));
const corps = (rep: Response) => rep.json() as Promise<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = { siteId: null, intervalleHeures: 24, relanceAuto: true, maxRelances: 2 };

describe("route centre/regles", () => {
  it("GET renvoie les règles globales virtuelles des actions gratuites automatisables", async () => {
    const rep = await route.GET();
    expect(rep.status).toBe(200);
    const { regles } = await corps(rep);
    expect(regles.map((r: { actionId: string }) => r.actionId)).toEqual(["AUDIT_TECHNIQUE", "VITESSE_PAGESPEED", "ORIGINALITE_PAGES"]);
    expect(regles.every((r: { active: boolean; siteId: unknown }) => r.active && r.siteId === null)).toBe(true);
  });

  it("PUT enregistre une règle, refuse une payante sans plafond (400) et DELETE revient au défaut", async () => {
    const ok = await put({ ...base, actionId: "POSITIONS_RELEVE", active: true, maxCostUsd: 5 });
    expect(ok.status).toBe(200);
    expect((await corps(ok)).regle).toMatchObject({ siteId: null, actionId: "POSITIONS_RELEVE", active: true, maxCostUsd: 5 });

    const refus = await put({ ...base, actionId: "BACKLINKS_RELEVE", active: true });
    expect(refus.status).toBe(400);
    expect(String((await corps(refus)).error)).toContain("plafond");

    const inconnu = await put({ ...base, actionId: "AUDIT_TECHNIQUE", siteId: "inexistant", active: true });
    expect(inconnu.status).toBe(404);

    await put({ ...base, actionId: "AUDIT_TECHNIQUE", active: false });
    const avant = (await corps(await route.GET())).regles.find((r: { actionId: string }) => r.actionId === "AUDIT_TECHNIQUE");
    expect(avant.active).toBe(false);

    const suppr = await del("?actionId=AUDIT_TECHNIQUE");
    expect(suppr.status).toBe(200);
    expect(await corps(suppr)).toEqual({ supprimee: true });
    const apres = (await corps(await route.GET())).regles.find((r: { actionId: string }) => r.actionId === "AUDIT_TECHNIQUE");
    expect(apres.active).toBe(true);
    expect(await corps(await del("?actionId=AUDIT_TECHNIQUE&siteId=*"))).toEqual({ supprimee: false });
  });

  it("DELETE d'une règle de site laisse la règle globale", async () => {
    const site = await db.prisma.site.create({ data: { name: "S", domain: "s.exemple.com", scopeValue: "s.exemple.com" } });
    await put({ ...base, actionId: "AUDIT_TECHNIQUE", active: false, siteId: site.id });
    expect(await corps(await del(`?actionId=AUDIT_TECHNIQUE&siteId=${site.id}`))).toEqual({ supprimee: true });
    expect(await db.prisma.seoCentreRegle.count({ where: { siteId: site.id } })).toBe(0);
  });

  it("DELETE refuse une action invalide (400)", async () => {
    expect((await del("?actionId=NOPE")).status).toBe(400);
    expect((await del("")).status).toBe(400);
  });
});
