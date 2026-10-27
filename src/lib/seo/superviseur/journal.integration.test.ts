import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ACTION_LOG_MAX_CHARS, ERRORS_MAX_CHARS } from "./types";

/** Journaux du superviseur contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let j: typeof import("./journal");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-journal-"));
  const url = toUrl(join(dir, "journal.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  j = await import("./journal");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoSupervisorPass.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.site.deleteMany();
});

async function mkReco(): Promise<string> {
  const site = await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com" } });
  const reco = await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "fp-" + Math.random(), title: "Test" } });
  return reco.id;
}

describe("exécutions du journal", () => {
  it("cycle EN COURS puis RÉUSSIE avec coût et journal", async () => {
    const reco = await mkReco();
    const t0 = new Date("2026-10-27T10:00:00Z");
    const run = await j.startActionRun(reco, "WORDPRESS_DRAFT", t0);
    expect(run).toMatchObject({ recommendationId: reco, kind: "WORDPRESS_DRAFT", status: "RUNNING", log: "", finishedAt: null, costUsd: null });
    expect(run.startedAt).toEqual(t0);
    await j.appendActionLog(run.id, "étape 1");
    const done = await j.finishActionRun(run.id, { status: "SUCCEEDED", log: "terminé", costUsd: 0.25 }, new Date("2026-10-27T10:05:00Z"));
    expect(done.status).toBe("SUCCEEDED");
    expect(done.finishedAt).toEqual(new Date("2026-10-27T10:05:00Z"));
    expect(done.costUsd).toBe(0.25);
    expect(done.log).toContain("étape 1");
    expect(done.log).toContain("2026-10-27T10:05:00Z terminé");
  });

  it("gère les fins ÉCHOUÉE et ANNULÉE", async () => {
    const reco = await mkReco();
    const a = await j.startActionRun(reco, "CODE");
    const b = await j.startActionRun(reco, "CODE");
    expect((await j.finishActionRun(a.id, { status: "FAILED", log: "boum" })).status).toBe("FAILED");
    const c = await j.finishActionRun(b.id, { status: "CANCELLED", costUsd: null });
    expect(c.status).toBe("CANCELLED");
    expect(c.costUsd).toBeNull();
  });

  it("finishActionRun est idempotent : une exécution terminée n'est pas modifiée", async () => {
    const reco = await mkReco();
    const run = await j.startActionRun(reco, "CODE");
    const first = await j.finishActionRun(run.id, { status: "SUCCEEDED", log: "ok", costUsd: 1 }, new Date("2026-10-27T10:00:00Z"));
    const second = await j.finishActionRun(run.id, { status: "FAILED", log: "autre", costUsd: 9 }, new Date("2026-10-27T11:00:00Z"));
    expect(second).toEqual(first);
    expect((await j.listActionRuns(reco))[0]).toEqual(first);
  });

  it("refuse le statut EN COURS, un coût négatif ou non fini, et une exécution inconnue", async () => {
    const reco = await mkReco();
    const run = await j.startActionRun(reco, "CODE");
    await expect(j.finishActionRun(run.id, { status: "RUNNING" as unknown as "FAILED" })).rejects.toThrow(/statut/);
    await expect(j.finishActionRun(run.id, { status: "SUCCEEDED", costUsd: -1 })).rejects.toThrow(/coût/);
    await expect(j.finishActionRun(run.id, { status: "SUCCEEDED", costUsd: Number.NaN })).rejects.toThrow(/coût/);
    await expect(j.finishActionRun(run.id, { status: "SUCCEEDED", costUsd: Infinity })).rejects.toThrow(/coût/);
    await expect(j.finishActionRun("inconnue", { status: "SUCCEEDED" })).rejects.toThrow(/introuvable/);
    expect((await j.listActionRuns(reco))[0].status).toBe("RUNNING");
  });

  it("borne le journal : fin conservée, marque en tête, longueur plafonnée", async () => {
    const reco = await mkReco();
    const run = await j.startActionRun(reco, "CODE");
    const line = "x".repeat(990);
    for (let i = 0; i < 30; i++) await j.appendActionLog(run.id, `${i} ${line}`);
    await j.appendActionLog(run.id, "DERNIÈRE LIGNE");
    const [stored] = await j.listActionRuns(reco);
    expect(stored.log.length).toBeLessThanOrEqual(ACTION_LOG_MAX_CHARS);
    expect(stored.log.startsWith(j.LOG_TRUNCATED_MARK)).toBe(true);
    expect(stored.log.endsWith("DERNIÈRE LIGNE")).toBe(true);
    const done = await j.finishActionRun(run.id, { status: "FAILED", log: "y".repeat(ACTION_LOG_MAX_CHARS * 2) });
    expect(done.log.length).toBeLessThanOrEqual(ACTION_LOG_MAX_CHARS);
    expect(done.log.startsWith(j.LOG_TRUNCATED_MARK)).toBe(true);
  });

  it("masque les secrets avant stockage", async () => {
    const reco = await mkReco();
    const run = await j.startActionRun(reco, "CODE");
    const gh = "ghp_" + "a".repeat(36);
    await j.appendActionLog(run.id, `jeton ${gh}`);
    await j.appendActionLog(run.id, "clé sk-ant-" + "b".repeat(30));
    await j.appendActionLog(run.id, "Authorization: Bearer " + "c".repeat(30));
    await j.appendActionLog(run.id, "MOT_DE_PASSE=hunter2secret");
    await j.appendActionLog(run.id, "password=hunter3secret");
    const done = await j.finishActionRun(run.id, { status: "SUCCEEDED", log: "github_pat_" + "d".repeat(30) });
    for (const secret of [gh, "sk-ant-", "c".repeat(30), "hunter2secret", "hunter3secret", "github_pat_"]) expect(done.log).not.toContain(secret);
    expect(done.log).toContain("[masqué]");
    expect(done.log).toContain("MOT_DE_PASSE");
  });

  it("appendActionLog est sans effet après la fin", async () => {
    const reco = await mkReco();
    const run = await j.startActionRun(reco, "CODE");
    const done = await j.finishActionRun(run.id, { status: "SUCCEEDED", log: "fini" });
    await j.appendActionLog(run.id, "trop tard");
    const [stored] = await j.listActionRuns(reco);
    expect(stored.log).toBe(done.log);
    expect(stored.log).not.toContain("trop tard");
  });

  it("listActionRuns trie du plus récent au plus ancien", async () => {
    const reco = await mkReco();
    const old = await j.startActionRun(reco, "CODE", new Date("2026-10-01T00:00:00Z"));
    const recent = await j.startActionRun(reco, "CODE", new Date("2026-10-20T00:00:00Z"));
    const middle = await j.startActionRun(reco, "CODE", new Date("2026-10-10T00:00:00Z"));
    expect((await j.listActionRuns(reco)).map((r) => r.id)).toEqual([recent.id, middle.id, old.id]);
    expect(await j.listActionRuns("autre")).toEqual([]);
  });

  it("closeStaleActionRuns ferme la vieille exécution et épargne la récente", async () => {
    const reco = await mkReco();
    const now = new Date("2026-10-27T12:00:00Z");
    const vieille = await j.startActionRun(reco, "CODE", new Date("2026-10-27T10:00:00Z"));
    const recente = await j.startActionRun(reco, "CODE", new Date("2026-10-27T11:50:00Z"));
    const finie = await j.startActionRun(reco, "CODE", new Date("2026-10-27T08:00:00Z"));
    await j.finishActionRun(finie.id, { status: "SUCCEEDED" }, new Date("2026-10-27T08:10:00Z"));
    expect(await j.closeStaleActionRuns(3_600_000, now)).toBe(1);
    const runs = new Map((await j.listActionRuns(reco)).map((r) => [r.id, r]));
    expect(runs.get(vieille.id)).toMatchObject({ status: "FAILED", finishedAt: now });
    expect(runs.get(vieille.id)?.log).toContain("abandonnée : aucun signe de vie");
    expect(runs.get(recente.id)?.status).toBe("RUNNING");
    expect(runs.get(finie.id)?.status).toBe("SUCCEEDED");
    expect(await j.closeStaleActionRuns(3_600_000, now)).toBe(0);
  });

  it("supprimer la recommandation supprime ses exécutions", async () => {
    const reco = await mkReco();
    await j.startActionRun(reco, "CODE");
    await j.startActionRun(reco, "EXTERNAL_AUTO");
    expect(await db.prisma.seoActionRun.count()).toBe(2);
    await db.prisma.seoRecommendation.delete({ where: { id: reco } });
    expect(await db.prisma.seoActionRun.count()).toBe(0);
  });
});

describe("passages du superviseur", () => {
  it("démarre et termine un passage, erreurs une par ligne", async () => {
    const p = await j.startPass("MANUAL", new Date("2026-10-27T10:00:00Z"));
    expect(p).toMatchObject({ trigger: "MANUAL", finishedAt: null, sitesChecked: 0, errors: "" });
    const done = await j.finishPass(
      p.id,
      { sitesChecked: 3, newRecommendations: 5, updatedRecommendations: 2, errors: ["site A : délai dépassé", "site B : jeton ghp_" + "z".repeat(30)] },
      new Date("2026-10-27T10:01:00Z"),
    );
    expect(done).toMatchObject({ sitesChecked: 3, newRecommendations: 5, updatedRecommendations: 2, finishedAt: new Date("2026-10-27T10:01:00Z") });
    const lines = done.errors.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("site A : délai dépassé");
    expect(done.errors).not.toContain("ghp_");
  });

  it("borne les erreurs et refuse les entiers négatifs", async () => {
    const p = await j.startPass("AUTO");
    expect(p.trigger).toBe("AUTO");
    const many = Array.from({ length: 500 }, (_, i) => `erreur numéro ${i} ` + "e".repeat(50));
    const done = await j.finishPass(p.id, { sitesChecked: 1, newRecommendations: 0, updatedRecommendations: 0, errors: many });
    expect(done.errors.length).toBeLessThanOrEqual(ERRORS_MAX_CHARS);
    await expect(j.finishPass(p.id, { sitesChecked: -1, newRecommendations: 0, updatedRecommendations: 0, errors: [] })).rejects.toThrow(/entiers/);
    await expect(j.finishPass(p.id, { sitesChecked: 0, newRecommendations: 1.5, updatedRecommendations: 0, errors: [] })).rejects.toThrow(/entiers/);
    await expect(j.finishPass(p.id, { sitesChecked: 0, newRecommendations: 0, updatedRecommendations: -2, errors: [] })).rejects.toThrow(/entiers/);
  });

  it("listPasses (limite, ordre) et lastPass", async () => {
    expect(await j.lastPass()).toBeNull();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await j.startPass("AUTO", new Date(Date.UTC(2026, 9, 20 + i)))).id);
    const list = await j.listPasses(3);
    expect(list.map((p) => p.id)).toEqual([ids[4], ids[3], ids[2]]);
    expect(await j.listPasses()).toHaveLength(5);
    expect((await j.lastPass())?.id).toBe(ids[4]);
    for (let i = 0; i < 105; i++) await j.startPass("AUTO", new Date(Date.UTC(2026, 9, 1, 0, i)));
    expect(await j.listPasses(500)).toHaveLength(100);
  });
});
