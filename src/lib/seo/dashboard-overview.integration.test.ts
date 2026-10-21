import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Lecture du dernier rapport de l'agent SEO contre une VRAIE base SQLite temporaire (migrations réelles).
 */

let dir: string;
let overview: typeof import("@/lib/seo/dashboard-overview");
let db: typeof import("@/lib/db");

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-overview-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  overview = await import("@/lib/seo/dashboard-overview");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.claudeRunEvent.deleteMany();
  await db.prisma.claudeRun.deleteMany();
});

let n = 0;
const makeRun = (over: Record<string, unknown>) =>
  db.prisma.claudeRun.create({
    data: { kind: "SEO_AUDIT", title: `Analyse ${++n}`, siteId: U1, status: "SUCCESS", ...over } as never,
  });

describe("loadAgentBlock", () => {
  it("site non relié à Umami : NO_UMAMI sans lecture", async () => {
    expect(await overview.loadAgentBlock(null)).toEqual({ state: "NO_UMAMI" });
    expect(await overview.loadAgentBlock("  ")).toEqual({ state: "NO_UMAMI" });
  });

  it("aucune analyse : NONE", async () => {
    expect(await overview.loadAgentBlock(U1)).toEqual({ state: "NONE", running: null });
  });

  it("renvoie la synthèse de l'analyse réussie la plus récente de ce site seulement", async () => {
    await makeRun({ createdAt: new Date("2026-09-01T10:00:00Z"), finishedAt: new Date("2026-09-01T10:05:00Z"), report: JSON.stringify({ summary: "Ancienne synthèse." }) });
    const recent = await makeRun({
      createdAt: new Date("2026-10-10T10:00:00Z"),
      finishedAt: new Date("2026-10-10T10:07:00Z"),
      report: JSON.stringify({ summary: "Synthèse récente du site.", site: { recommendations: [{}, {}] } }),
    });
    await makeRun({ siteId: U2, createdAt: new Date("2026-10-15T10:00:00Z"), finishedAt: new Date("2026-10-15T10:07:00Z"), report: JSON.stringify({ summary: "Autre site." }) });
    await makeRun({ status: "FAILED", createdAt: new Date("2026-10-12T10:00:00Z"), report: JSON.stringify({ summary: "Échec." }) });

    const block = await overview.loadAgentBlock(U1);
    expect(block).toMatchObject({ state: "OK", runId: recent.id, excerpt: "Synthèse récente du site.", recommendations: 2, date: "2026-10-10T10:07:00.000Z", running: null });
  });

  it("signale une analyse en cours, avec ou sans rapport précédent", async () => {
    const active = await makeRun({ status: "RUNNING", createdAt: new Date("2026-10-18T10:00:00Z") });
    expect(await overview.loadAgentBlock(U1)).toMatchObject({ state: "NONE", running: { id: active.id, status: "RUNNING" } });
    await makeRun({ createdAt: new Date("2026-10-01T10:00:00Z"), finishedAt: new Date("2026-10-01T10:05:00Z"), summary: "Dernier message." });
    expect(await overview.loadAgentBlock(U1)).toMatchObject({ state: "OK", excerpt: "Dernier message.", running: { id: active.id } });
  });

  it("ignore les analyses réussies sans synthèse exploitable", async () => {
    await makeRun({ createdAt: new Date("2026-10-10T10:00:00Z"), report: "{cassé" });
    expect(await overview.loadAgentBlock(U1)).toEqual({ state: "NONE", running: null });
  });
});
