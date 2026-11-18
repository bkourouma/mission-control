import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RecommendationStatus } from "./types";

/** Rattrapage du suivi des PR depuis la base (aucun réseau) contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let suivi: typeof import("./suivi-pr");
let store: typeof import("./store");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-suivipr-"));
  const url = "file:" + join(dir, "suivipr.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  suivi = await import("./suivi-pr");
  store = await import("./store");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-10-27T10:00:00.000Z");

async function mkRec(status: RecommendationStatus, claudeRunId: string | null, extra: { prUrl?: string | null; prNumber?: number | null; kind?: "CODE" | "EXTERNAL_MANUAL" } = {}) {
  const site = (await db.prisma.site.findFirst()) ?? (await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com" } }));
  const { recommendation } = await store.upsertRecommendation({ siteId: site.id, source: "AUDIT", key: `k${Math.random()}`, title: "Ajouter une page", kind: extra.kind ?? "CODE" }, NOW);
  await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { status, claudeRunId, prUrl: extra.prUrl ?? null, prNumber: extra.prNumber ?? null } });
  return recommendation.id;
}
const mkRun = (over: Record<string, unknown> = {}) => db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo: "bkourouma/abracodabra", title: "Issue", status: "SUCCESS", ...over } });
const row = (id: string) => db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } });

describe("followPullRequests", () => {
  it("base vide : rien à faire", async () => {
    expect(await suivi.followPullRequests()).toEqual({ checked: 0, updated: 0, errors: [] });
  });

  it("(1) run terminé avec PR : la recommandation passe à PR_OPEN avec son lien, rejouer ne change rien", async () => {
    const run = await mkRun({ prUrl: "https://github.com/bkourouma/abracodabra/pull/8" });
    const id = await mkRec("IN_PROGRESS", run.id);
    const first = await suivi.followPullRequests();
    expect(first).toMatchObject({ checked: 1, updated: 1, errors: [] });
    expect(await row(id)).toMatchObject({ status: "PR_OPEN", prNumber: 8, prState: "OPEN" });
    const second = await suivi.followPullRequests();
    expect(second.updated).toBe(0);
  });

  it("(1) run terminé sans PR : la recommandation est résolue (rien à modifier, pas un échec) ; run encore en cours : inchangée ; non CODE ignorée", async () => {
    const noPr = await mkRun();
    const running = await mkRun({ status: "RUNNING" });
    const a = await mkRec("IN_PROGRESS", noPr.id);
    const b = await mkRec("IN_PROGRESS", running.id);
    const c = await mkRec("IN_PROGRESS", noPr.id, { kind: "EXTERNAL_MANUAL" });
    const res = await suivi.followPullRequests();
    expect(res.errors).toEqual([]);
    expect((await row(a)).status).toBe("RESOLVED");
    expect((await row(b)).status).toBe("IN_PROGRESS");
    expect((await row(c)).status).toBe("IN_PROGRESS");
  });

  it("(2) lien de PR manquant complété depuis le run, sans changer le statut", async () => {
    const run = await mkRun({ prUrl: "https://github.com/bkourouma/abracodabra/pull/12" });
    const id = await mkRec("INTEGRATED", run.id);
    const res = await suivi.followPullRequests();
    expect(res.updated).toBe(1);
    expect(await row(id)).toMatchObject({ status: "INTEGRATED", prNumber: 12, prUrl: "https://github.com/bkourouma/abracodabra/pull/12" });
    expect((await suivi.followPullRequests()).updated).toBe(0);
  });

  it("(2) lien de PR manquant complété aussi pour une recommandation en cours de vérification (VERIFYING)", async () => {
    const run = await mkRun({ prUrl: "https://github.com/bkourouma/abracodabra/pull/14" });
    const id = await mkRec("VERIFYING", run.id);
    expect((await suivi.followPullRequests()).updated).toBe(1);
    expect(await row(id)).toMatchObject({ status: "VERIFYING", prNumber: 14, prUrl: "https://github.com/bkourouma/abracodabra/pull/14" });
  });

  it("(2) run sans adresse de PR exploitable : rien", async () => {
    const run = await mkRun({ prUrl: "pas-une-adresse" });
    const id = await mkRec("PR_OPEN", run.id);
    const res = await suivi.followPullRequests();
    expect(res).toMatchObject({ updated: 0, errors: [] });
    expect((await row(id)).prNumber).toBeNull();
  });

  describe("(3) fusion faite à la main", () => {
    it("une recommandation restée MERGED sans intention de l'autopilote passe à DONE ; rejouer ne change rien", async () => {
      const id = await mkRec("MERGED", null, { prUrl: "https://github.com/bkourouma/abracodabra/pull/9", prNumber: 9 });
      const first = await suivi.followPullRequests();
      expect(first).toMatchObject({ updated: 1, errors: [] });
      expect((await row(id)).status).toBe("DONE");
      expect((await suivi.followPullRequests()).updated).toBe(0);
    });

    it("fusion manuelle enregistrée (mergedBy USER) ou état sans fusion : DONE aussi", async () => {
      const a = await mkRec("MERGED", null);
      await db.prisma.autopilotRecState.create({ data: { recommendationId: a, mergedBy: "USER", mergedAt: NOW } });
      const b = await mkRec("MERGED", null);
      await db.prisma.autopilotRecState.create({ data: { recommendationId: b, approvedBy: "AUTOPILOT" } });
      expect((await suivi.followPullRequests()).updated).toBe(2);
      expect((await row(a)).status).toBe("DONE");
      expect((await row(b)).status).toBe("DONE");
    });

    it("une fusion de l'autopilote (intention posée) n'est jamais terminée ici : elle suit le déploiement", async () => {
      const id = await mkRec("MERGED", null);
      await db.prisma.autopilotRecState.create({ data: { recommendationId: id, mergedBy: "AUTOPILOT", mergedAt: NOW } });
      expect((await suivi.followPullRequests()).updated).toBe(0);
      expect((await row(id)).status).toBe("MERGED");
    });

    it("recommandation déjà en déploiement : inchangée", async () => {
      const manual = await mkRec("DEPLOYING", null);
      expect((await suivi.followPullRequests()).updated).toBe(0);
      expect((await row(manual)).status).toBe("DEPLOYING");
      expect(await suivi.settleManualMerge(manual)).toBe(false);
    });
  });
});
