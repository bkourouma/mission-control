import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Route POST de lancement des mesures PageSpeed, contre une vraie base SQLite temporaire ; l'API PageSpeed est simulée. */

let release: (() => void) | null = null;
let gate: Promise<void> | null = null;
const body = JSON.parse(readFileSync(join(process.cwd(), "src/lib/seo/speed/fixtures/psi-mobile-crux-url.json"), "utf8")) as unknown;

vi.mock("@/lib/seo/speed/pagespeed-client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/speed/pagespeed-client")>();
  return {
    ...original,
    runPagespeed: vi.fn(async () => {
      if (gate) await gate;
      return { ok: true as const, body };
    }),
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let measure: typeof import("@/lib/seo/speed/measure");
let route: typeof import("./route");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-speed-route-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  measure = await import("@/lib/seo/speed/measure");
  route = await import("./route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  gate = null;
  release = null;
  measure.__resetForceCounters();
  await db.prisma.pageSpeedMeasure.deleteMany();
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.test", scopeValue: "exemple.test", country: "ci", language: "fr" } })).id;
});

const post = (id: string, payload?: unknown) =>
  route.POST(
    new Request("http://localhost/api/seo/x/audit/speed/mesure", { method: "POST", body: payload === undefined ? undefined : typeof payload === "string" ? payload : JSON.stringify(payload) }),
    { params: Promise.resolve({ siteId: id }) } as never,
  );

const settle = async (value?: unknown) => {
  for (let i = 0; i < 200 && measure.isSpeedSeriesRunning(siteId); i++) await new Promise((r) => setTimeout(r, 10));
  return value;
};

describe("POST /api/seo/[siteId]/audit/speed/mesure", () => {
  it("corps vide : 202, toute la série en tâche de fond", async () => {
    const res = await post(siteId);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ started: true, planned: 2, alreadyMeasured: 0, forceLimit: { used: 0, max: 10, resetsOnRestart: true } });
    await settle();
    expect(await db.prisma.pageSpeedMeasure.count({ where: { siteId } })).toBe(2);
  });

  it("tout déjà mesuré aujourd'hui sans force : 200, rien de lancé ; une ligne en erreur est à refaire", async () => {
    await settle(await post(siteId));
    const again = await post(siteId);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      started: false,
      planned: 0,
      alreadyMeasured: 2,
      message: "Toutes les pages ont déjà été mesurées aujourd'hui.",
      forceLimit: { used: 0, max: 10, resetsOnRestart: true },
    });
    // Une ligne en erreur ne compte pas comme mesurée : la demande suivante la retente.
    await db.prisma.pageSpeedMeasure.updateMany({ where: { siteId, device: "MOBILE" }, data: { error: "Échec" } });
    const retry = await post(siteId);
    expect(retry.status).toBe(202);
    expect(await retry.json()).toMatchObject({ started: true, planned: 1, alreadyMeasured: 1 });
    await settle();
    expect(await db.prisma.pageSpeedMeasure.count({ where: { siteId, error: { not: null } } })).toBe(0);
  });

  it("une page avec force : 202 et compteur incrémenté", async () => {
    const res = await post(siteId, { url: "https://exemple.test/tarifs", force: true });
    expect(res.status).toBe(202);
    expect((await res.json()).forceLimit.used).toBe(2);
    await settle();
  });

  it("site inconnu : 404", async () => {
    const res = await post("inconnu", {});
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Site introuvable.");
  });

  it("URL hors domaine, invalide, corps mal formé ou champ inconnu : 400", async () => {
    expect((await post(siteId, { url: "https://autre.org/" })).status).toBe(400);
    expect((await post(siteId, { url: "pas une url" })).status).toBe(400);
    expect((await post(siteId, "{pas du json")).status).toBe(400);
    expect((await post(siteId, { force: "oui" })).status).toBe(400);
    expect((await post(siteId, { autre: 1 })).status).toBe(400);
  });

  it("série déjà en cours : 409", async () => {
    gate = new Promise<void>((r) => (release = r));
    expect((await post(siteId)).status).toBe(202);
    const res = await post(siteId);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Une mesure de vitesse est déjà en cours pour ce site.");
    release?.();
    await settle();
  });

  it("limite des mesures forcées : 429 à la sixième demande d'une page", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await post(siteId, { url: "https://exemple.test/", force: true })).status).toBe(202);
      await settle();
    }
    const res = await post(siteId, { url: "https://exemple.test/", force: true });
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("La limite de 10 mesures forcées par jour pour ce site est atteinte.");
  });
});
