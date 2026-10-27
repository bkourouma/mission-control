import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/ingest/runs/:id contre une VRAIE base SQLite temporaire. Le suivi des recommandations (onClaudeRunFinished) est simulé :
 * on vérifie quand il est appelé et que son échec ne change ni la réponse ni l'enregistrement du rapport.
 */

const { onClaudeRunFinished } = vi.hoisted(() => ({ onClaudeRunFinished: vi.fn() }));
vi.mock("@/lib/seo/superviseur/executeurs/retour-run", () => ({ onClaudeRunFinished }));

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const INGEST_TOKEN = "jeton-de-test-ingestion";

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-ingest-run-"));
  const url = toUrl(join(dir, "ingest.db"));
  process.env.DATABASE_URL = url;
  process.env.INGEST_TOKEN = INGEST_TOKEN;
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
const ingest = (id: string, body: unknown, token: string | null = INGEST_TOKEN) =>
  route.POST(
    new NextRequest(`http://localhost/api/ingest/runs/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }),
    ctx(id),
  );
const mkRun = (status: "QUEUED" | "RUNNING" = "RUNNING") =>
  db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo: "demo/exemple", title: "Issue n°1", status } });
const statusOf = async (id: string) => (await db.prisma.claudeRun.findUniqueOrThrow({ where: { id } })).status;

describe("POST /api/ingest/runs/:id", () => {
  it("401 sans jeton ou avec un mauvais jeton, sans rien enregistrer", async () => {
    const run = await mkRun();
    expect((await ingest(run.id, { status: "SUCCESS" }, null)).status).toBe(401);
    expect((await ingest(run.id, { status: "SUCCESS" }, "mauvais")).status).toBe(401);
    expect(await statusOf(run.id)).toBe("RUNNING");
    expect(onClaudeRunFinished).not.toHaveBeenCalled();
  });

  it("404 : run inconnu", async () => {
    const res = await ingest("inconnu", {});
    expect(res.status).toBe(404);
    expect(onClaudeRunFinished).not.toHaveBeenCalled();
  });

  it.each(["QUEUED", "RUNNING"] as const)("battement de coeur {} sur un run %s : 200, le run est RUNNING, suivi non appelé", async (etat) => {
    const run = await mkRun(etat);
    const res = await ingest(run.id, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "RUNNING", stop: false });
    expect(onClaudeRunFinished).not.toHaveBeenCalled();
  });

  it.each(["SUCCESS", "FAILED", "STOPPED"] as const)("rapport final %s : 200 et suivi appelé une fois avec l'id du run", async (final) => {
    const run = await mkRun();
    const res = await ingest(run.id, { status: final });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: final, stop: false });
    expect(await statusOf(run.id)).toBe(final);
    expect(onClaudeRunFinished).toHaveBeenCalledTimes(1);
    expect(onClaudeRunFinished).toHaveBeenCalledWith(run.id);
  });

  describe("robustesse : le suivi des recommandations échoue", () => {
    it("la réponse reste 200 et le rapport est bien enregistré", async () => {
      onClaudeRunFinished.mockRejectedValue(new Error("boom"));
      const run = await mkRun();
      const res = await ingest(run.id, { status: "FAILED", error: "plantage" });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, status: "FAILED", stop: false });
      expect(onClaudeRunFinished).toHaveBeenCalledTimes(1);
      const saved = await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } });
      expect(saved.status).toBe("FAILED");
      expect(saved.error).toBe("plantage");
    });
  });
});
