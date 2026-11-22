import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Route du passage à la demande : verrou, validation, GET contre une VRAIE base SQLite temporaire ; le moteur de passage est simulé. */

const findRunningPass = vi.fn();
const startSupervisorPass = vi.fn();
const { PassageDejaEnCours } = vi.hoisted(() => ({
  PassageDejaEnCours: class extends Error {
    constructor(readonly passId: string | null) {
      super("Un passage est déjà en cours.");
    }
  },
}));
vi.mock("@/lib/seo/superviseur/passage", () => ({
  PassageDejaEnCours,
  findRunningPass: (...a: unknown[]) => findRunningPass(...a),
  startSupervisorPass: (...a: unknown[]) => startSupervisorPass(...a),
}));

let dir: string;
let db: typeof import("@/lib/db");
let journal: typeof import("@/lib/seo/superviseur/journal");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-passage-route-"));
  const url = "file:" + join(dir, "passage.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  journal = await import("@/lib/seo/superviseur/journal");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const post = (body?: unknown, raw?: string) =>
  route.POST(new Request("http://dashboard.test/api/seo/superviseur/passage", { method: "POST", ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}) }));

/** Un passage « en arrière-plan » que le test termine à la main. */
function pending() {
  let finish!: () => void;
  const done = new Promise<object>((resolve) => {
    finish = () => resolve({});
  });
  return { done, finish };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  findRunningPass.mockReset().mockResolvedValue(null);
  startSupervisorPass.mockReset();
  await db.prisma.seoSupervisorPass.deleteMany();
});

describe("POST /api/seo/superviseur/passage", () => {
  it("démarre un passage MANUAL et répond 202 avec son identifiant, sans attendre la fin", async () => {
    const p = pending();
    startSupervisorPass.mockResolvedValue({ passId: "p1", done: p.done });
    const res = await post({ relaunchAudits: true, siteIds: ["a", "b"] });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ passId: "p1" });
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(startSupervisorPass).toHaveBeenCalledWith({ trigger: "MANUAL", siteIds: ["a", "b"], relaunchAudits: true });
    p.finish();
    await flush();
  });

  it("accepte un corps absent ou vide", async () => {
    startSupervisorPass.mockResolvedValue({ passId: "p2", done: Promise.resolve({}) });
    expect((await post()).status).toBe(202);
    await flush();
    expect((await post(undefined, "  ")).status).toBe(202);
    await flush();
    expect(startSupervisorPass).toHaveBeenLastCalledWith({ trigger: "MANUAL", siteIds: undefined, relaunchAudits: undefined });
  });

  it("répond 409 avec l'identifiant du passage déjà en cours", async () => {
    findRunningPass.mockResolvedValue({ id: "en-cours", startedAt: new Date() });
    const res = await post({});
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Un passage est déjà en cours.", passId: "en-cours" });
    expect(startSupervisorPass).not.toHaveBeenCalled();
  });

  it("refuse un corps invalide (400) sans rien démarrer", async () => {
    const bads: unknown[] = [{ relaunchAudits: "oui" }, { siteIds: "a" }, { siteIds: [""] }, { siteIds: [1] }, { siteIds: Array.from({ length: 201 }, (_, i) => `s${i}`) }, { inconnu: 1 }, []];
    for (const bad of bads) expect((await post(bad)).status, JSON.stringify(bad).slice(0, 40)).toBe(400);
    expect((await post(undefined, "{pas du json")).status).toBe(400);
    expect(startSupervisorPass).not.toHaveBeenCalled();
  });

  it("deux POST simultanés : un seul passage démarre (202 puis 409)", async () => {
    const p = pending();
    startSupervisorPass.mockImplementation(async () => {
      await flush();
      return { passId: "p3", done: p.done };
    });
    const [a, b] = await Promise.all([post({}), post({})]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    expect(startSupervisorPass).toHaveBeenCalledTimes(1);
    // Tant que le passage tourne, le verrou tient ; à sa fin, il est relâché.
    expect((await post({})).status).toBe(409);
    p.finish();
    await flush();
    startSupervisorPass.mockResolvedValue({ passId: "p4", done: Promise.resolve({}) });
    expect((await post({})).status).toBe(202);
    await flush();
  });

  it("relâche le verrou si le démarrage échoue", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    startSupervisorPass.mockRejectedValueOnce(new Error("base indisponible"));
    expect((await post({})).status).toBe(500);
    startSupervisorPass.mockResolvedValue({ passId: "p5", done: Promise.resolve({}) });
    expect((await post({})).status).toBe(202);
    await flush();
  });
});

describe("POST : passage ouvert entre-temps", () => {
  it("répond 409 avec l'identifiant du passage concurrent quand le démarrage est refusé", async () => {
    startSupervisorPass.mockRejectedValueOnce(new PassageDejaEnCours("concurrent"));
    const res = await post({});
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Un passage est déjà en cours.", passId: "concurrent" });
    // Le verrou est relâché : un POST suivant peut démarrer.
    startSupervisorPass.mockResolvedValue({ passId: "p6", done: Promise.resolve({}) });
    expect((await post({})).status).toBe(202);
    await flush();
  });

  it("passId nul quand le passage concurrent est en train de s'ouvrir", async () => {
    startSupervisorPass.mockRejectedValueOnce(new PassageDejaEnCours(null));
    const res = await post({});
    expect(res.status).toBe(409);
    expect((await res.json()).passId).toBeNull();
  });
});

describe("GET /api/seo/superviseur/passage", () => {
  it("sans passage : last et running nuls", async () => {
    const res = await route.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ last: null, running: null, hourlyEnabled: false });
  });

  it("renvoie le dernier passage TERMINÉ (pas celui en cours) et le passage en cours, dates en ISO", async () => {
    const done = await journal.startPass("AUTO", new Date("2026-10-20T10:00:00.000Z"));
    await journal.finishPass(done.id, { sitesChecked: 3, newRecommendations: 2, updatedRecommendations: 1, errors: [] }, new Date("2026-10-20T10:01:00.000Z"));
    const open = await journal.startPass("MANUAL", new Date("2026-10-20T11:00:00.000Z"));
    findRunningPass.mockResolvedValue({ id: open.id, startedAt: open.startedAt });

    const body = await (await route.GET()).json();
    expect(body.last).toMatchObject({ id: done.id, startedAt: "2026-10-20T10:00:00.000Z", finishedAt: "2026-10-20T10:01:00.000Z", sitesChecked: 3, newRecommendations: 2, updatedRecommendations: 1, errors: "", trigger: "AUTO" });
    expect(body.running).toEqual({ id: open.id, startedAt: "2026-10-20T11:00:00.000Z" });
  });
});
