import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/runs/:id/stop contre une VRAIE base SQLite temporaire. Le suivi des recommandations (onClaudeRunFinished) est simulé :
 * on vérifie que la réponse reste celle de requestStop, même quand le suivi échoue.
 */

const { onClaudeRunFinished } = vi.hoisted(() => ({ onClaudeRunFinished: vi.fn() }));
vi.mock("@/lib/seo/superviseur/executeurs/retour-run", () => ({ onClaudeRunFinished }));

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-stop-run-"));
  const url = toUrl(join(dir, "stop.db"));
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
  onClaudeRunFinished.mockReset();
  onClaudeRunFinished.mockResolvedValue(undefined);
  await db.prisma.claudeRun.deleteMany();
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const stop = (id: string) => route.POST(new NextRequest(`http://localhost/api/runs/${id}/stop`, { method: "POST" }), ctx(id));
const mkRun = (status: "QUEUED" | "RUNNING" | "SUCCESS") =>
  db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo: "demo/exemple", title: "Issue n°1", status } });

describe("POST /api/runs/:id/stop", () => {
  it("404 : run inconnu", async () => {
    expect((await stop("inconnu")).status).toBe(404);
  });

  it("409 : run déjà terminé", async () => {
    const run = await mkRun("SUCCESS");
    expect((await stop(run.id)).status).toBe(409);
  });

  it("run en attente : arrêt immédiat (STOPPED), suivi appelé avec l'id", async () => {
    const run = await mkRun("QUEUED");
    const res = await stop(run.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: run.id, status: "STOPPED", stopRequested: true });
    expect(onClaudeRunFinished).toHaveBeenCalledWith(run.id);
  });

  it("run en cours et récent : arrêt demandé au relais, statut RUNNING", async () => {
    const run = await mkRun("RUNNING");
    const res = await stop(run.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: run.id, status: "RUNNING", stopRequested: true });
    expect((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).stopRequested).toBe(true);
  });

  describe("robustesse : le suivi des recommandations échoue", () => {
    it("la réponse reste la même et l'arrêt est enregistré", async () => {
      onClaudeRunFinished.mockRejectedValue(new Error("boom"));
      const run = await mkRun("QUEUED");
      const res = await stop(run.id);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ id: run.id, status: "STOPPED", stopRequested: true });
      expect(onClaudeRunFinished).toHaveBeenCalledTimes(1);
      expect((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("STOPPED");
    });
  });
});
