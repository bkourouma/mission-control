import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Routes de réglage de l'autopilote contre une VRAIE base SQLite temporaire : politique globale, politique d'un site, suspension. */

let dir: string;
let db: typeof import("@/lib/db");
let SITE_ARCHIVE: string;
let globalRoute: typeof import("./route");
let siteRoute: typeof import("../../[siteId]/autopilote/politique/route");
let pauseRoute: typeof import("../../[siteId]/autopilote/politique/suspension/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autopilote-routes-"));
  const url = "file:" + join(dir, "routes.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  SITE_ARCHIVE = (await import("./erreurs")).SITE_ARCHIVE;
  globalRoute = await import("./route");
  siteRoute = await import("../../[siteId]/autopilote/politique/route");
  pauseRoute = await import("../../[siteId]/autopilote/politique/suspension/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let siteId: string;

beforeEach(async () => {
  vi.stubEnv("MC_SEO_AUTONOMY_ENABLED", "1");
  vi.stubEnv("MC_SEO_SUPERVISOR_ENABLED", "1");
  vi.stubEnv("MC_SEO_AUTONOMY_MERGE_ENABLED", "1");
  vi.stubEnv("GITHUB_MERGE_TOKEN", "secret-test");
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.autopilotPolicy.deleteMany();
  await db.prisma.site.deleteMany();
  const site = await db.prisma.site.create({ data: { name: "Mon site", domain: "exemple.com", scopeValue: "exemple.com" } });
  siteId = site.id;
});

const url = "http://dashboard.test/api/seo/autopilote/politique";
const req = (method: string, body?: unknown, raw?: string) =>
  new Request(url, { method, ...(raw !== undefined ? { body: raw } : body !== undefined ? { body: JSON.stringify(body) } : {}) });
const ctx = (id: string) => ({ params: Promise.resolve({ siteId: id }) });
const events = (type: string) => db.prisma.autopilotEvent.findMany({ where: { type }, orderBy: { createdAt: "asc" } });

const gGet = () => globalRoute.GET();
const gPut = (body?: unknown, raw?: string) => globalRoute.PUT(req("PUT", body, raw));
const sGet = (id = siteId) => siteRoute.GET(req("GET"), ctx(id) as never);
const sPut = (body?: unknown, id = siteId, raw?: string) => siteRoute.PUT(req("PUT", body, raw), ctx(id) as never);
const pause = (body?: unknown, id = siteId) => pauseRoute.POST(req("POST", body), ctx(id) as never);

describe("GET/PUT /api/seo/autopilote/politique", () => {
  it("renvoie les valeurs par défaut sans ligne, sans aucun secret", async () => {
    const res = await gGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const text = await res.text();
    expect(text).not.toContain("secret-test");
    const body = JSON.parse(text);
    expect(body.env).toEqual({ cycleEnabled: true, supervisorEnabled: true, mergeAllowedByEnv: true, mergeTokenConfigured: true });
    expect(body.state).toBe("ACTIVE");
    expect(body.spentThisMonthUsd).toBe(0); // aucun run IA ce mois-ci
    expect(body.sites).toHaveLength(1);
    expect(body.sites[0]).toMatchObject({ siteId, name: "Mon site", domain: "exemple.com", repoLinked: false, active: false, paused: false });
    expect(body.policy.updatedAt).toBeNull();
  });

  it("enregistre un changement et journalise POLICY_CHANGED (acteur USER)", async () => {
    const res = await gPut({ enabled: false, maxMergesPerDay: 5 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.policy.enabled).toBe(false);
    expect(body.state).toBe("OFF_POLICY");
    expect(body.mergeState).toBe("OFF_GENERAL");
    expect(typeof body.policy.updatedAt).toBe("string");
    const ev = await events("POLICY_CHANGED");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor: "USER", severity: "WARNING", siteId: null });
    expect(ev[0].message).toContain("autopilote coupé");
    expect(ev[0].message).toContain("par vous");
    expect(JSON.parse(ev[0].detail as string).changes.enabled).toEqual({ de: true, vers: false });
  });

  it("n'écrit aucun événement quand rien ne change (listes dans un autre ordre comprises)", async () => {
    await gPut({ autoApprovePriorities: ["HIGH", "MEDIUM"] });
    const before = (await events("POLICY_CHANGED")).length;
    await gPut({ autoApprovePriorities: ["MEDIUM", "HIGH"] });
    expect((await events("POLICY_CHANGED")).length).toBe(before);
  });

  it("refuse les corps invalides en français (400)", async () => {
    const cases: Array<[unknown, string | undefined, RegExp | string]> = [
      [{ maxMergesPerDay: 100000 }, undefined, /Fusions par jour/],
      [{ autoApproveKinds: ["EXTERNAL_MANUAL"] }, undefined, /ne peuvent jamais/],
      [{ inconnu: 1 }, undefined, "Réglage inconnu : inconnu."],
      [{ pausedAt: "x" }, undefined, "Réglage inconnu : pausedAt."],
      [{}, undefined, "Aucun réglage à enregistrer."],
      [undefined, "{pas du json", "Corps de requête JSON invalide."],
    ];
    for (const [body, raw, expected] of cases) {
      const res = await gPut(body, raw);
      expect(res.status, JSON.stringify(body ?? raw)).toBe(400);
      const { error } = await res.json();
      if (typeof expected === "string") expect(error).toBe(expected);
      else expect(error).toMatch(expected);
    }
    expect(await events("POLICY_CHANGED")).toHaveLength(0);
  });

  it("refuse un corps trop volumineux", async () => {
    const res = await gPut(undefined, JSON.stringify({ protectedPaths: ["a".repeat(20_000)] }));
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("indique NO_TOKEN sans jamais divulguer le jeton", async () => {
    vi.stubEnv("GITHUB_MERGE_TOKEN", "");
    const body = await (await gGet()).json();
    expect(body.env.mergeTokenConfigured).toBe(false);
    expect(body.mergeState).toBe("NO_TOKEN");
  });
});

describe("GET/PUT /api/seo/[siteId]/autopilote/politique", () => {
  it("renvoie un site sans surcharge", async () => {
    const res = await sGet();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("secret-test");
    const body = JSON.parse(text);
    expect(body).toMatchObject({ siteId, override: null, state: "ACTIVE", mergeState: "ACTIVE" });
    expect(body.effective.siteId).toBe(siteId);
    expect(body.global.maxMergesPerDay).toBeTypeOf("number");
  });

  it("répond 404 pour un site inconnu (GET, PUT, POST)", async () => {
    for (const res of [await sGet("nope"), await sPut({ enabled: true }, "nope"), await pause({ action: "suspendre" }, "nope")]) {
      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe("Site introuvable.");
    }
  });

  it("refuse toute écriture sur un site archivé (409, en français), mais le laisse lire", async () => {
    const archived = await db.prisma.site.create({ data: { name: "Ancien site", domain: "ancien.example", scopeValue: "ancien.example", archivedAt: new Date() } });
    try {
      for (const res of [await sPut({ maxMergesPerDay: 2 }, archived.id), await pause({ action: "suspendre" }, archived.id), await pause({ action: "reprendre" }, archived.id)]) {
        expect(res.status).toBe(409);
        expect((await res.json()).error).toBe(SITE_ARCHIVE);
      }
      expect(await db.prisma.autopilotSitePolicy.count({ where: { siteId: archived.id } })).toBe(0);
      expect(await events("POLICY_CHANGED")).toHaveLength(0);
      expect((await sGet(archived.id)).status).toBe(200);
    } finally {
      await db.prisma.site.delete({ where: { id: archived.id } });
    }
  });

  it("enregistre la surcharge, journalise avec le site et le nom, puis remet en « hérite »", async () => {
    const res = await sPut({ maxMergesPerDay: 2 });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.override.maxMergesPerDay).toBe(2);
    expect(body.effective.maxMergesPerDay).toBe(2);
    const ev = await events("POLICY_CHANGED");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ actor: "USER", siteId, severity: "INFO" });
    expect(ev[0].message).toContain("pour Mon site");

    const back = await (await sPut({ maxMergesPerDay: null })).json();
    expect(back.override.maxMergesPerDay).toBeNull();
    expect(await events("POLICY_CHANGED")).toHaveLength(2);

    await sPut({ maxMergesPerDay: null });
    expect(await events("POLICY_CHANGED")).toHaveLength(2);
  });

  it("refuse les corps invalides en français, y compris la suspension", async () => {
    const cases: Array<[unknown, string | undefined, RegExp | string]> = [
      [{ maxMergesPerDay: -3 }, undefined, /Fusions par jour/],
      [{ autoApproveKinds: ["EXTERNAL_MANUAL"] }, undefined, /ne peuvent jamais/],
      [{ pausedAt: null }, undefined, "Réglage inconnu : pausedAt."],
      [{ pauseReason: "x" }, undefined, "Réglage inconnu : pauseReason."],
      [{}, undefined, "Aucun réglage à enregistrer."],
      [undefined, "nope", "Corps de requête JSON invalide."],
    ];
    for (const [body, raw, expected] of cases) {
      const res = await sPut(body, siteId, raw);
      expect(res.status, JSON.stringify(body ?? raw)).toBe(400);
      const { error } = await res.json();
      if (typeof expected === "string") expect(error).toBe(expected);
      else expect(error).toMatch(expected);
    }
  });
});

describe("POST /api/seo/[siteId]/autopilote/politique/suspension", () => {
  it("suspend puis reprend, avec un événement chacun et de façon idempotente", async () => {
    const r1 = await pause({ action: "suspendre", motif: "Contrôle en cours" });
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    expect(b1.override.pauseReason).toBe("Contrôle en cours");
    expect(typeof b1.override.pausedAt).toBe("string");
    expect(b1.effective.paused).toBe(true);
    await pause({ action: "suspendre" });
    const paused = await events("SITE_PAUSED");
    expect(paused).toHaveLength(1);
    expect(paused[0]).toMatchObject({ actor: "USER", severity: "WARNING", siteId, message: "Fusions suspendues par vous pour Mon site." });

    const b2 = await (await pause({ action: "reprendre" })).json();
    expect(b2.override.pausedAt).toBeNull();
    expect(b2.effective.paused).toBe(false);
    await pause({ action: "reprendre" });
    const resumed = await events("SITE_RESUMED");
    expect(resumed).toHaveLength(1);
    expect(resumed[0]).toMatchObject({ actor: "USER", severity: "INFO", siteId });
  });

  it("utilise le motif par défaut et ne journalise pas une reprise sans suspension", async () => {
    const body = await (await pause({ action: "suspendre" })).json();
    expect(body.override.pauseReason).toBe("Suspendu par vous depuis les paramètres du site.");
    await pause({ action: "reprendre" });
    await db.prisma.autopilotEvent.deleteMany();
    await pause({ action: "reprendre" });
    expect(await events("SITE_RESUMED")).toHaveLength(0);
  });

  it("refuse les corps invalides en français", async () => {
    const bad: Array<[unknown, RegExp | string]> = [
      [{ action: "autre" }, /« action »/],
      [{}, /« action »/],
      [{ action: "suspendre", motif: "x".repeat(301) }, /300 caractères/],
      [{ action: "suspendre", extra: 1 }, "Réglage inconnu : extra."],
    ];
    for (const [body, expected] of bad) {
      const res = await pause(body);
      expect(res.status).toBe(400);
      const { error } = await res.json();
      if (typeof expected === "string") expect(error).toBe(expected);
      else expect(error).toMatch(expected);
    }
  });
});
