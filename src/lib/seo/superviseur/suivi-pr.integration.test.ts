import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GithubIndisponible } from "./github";
import type { LectureFusion } from "./pr-lecture";
import type { RecommendationStatus } from "./types";

/** Rattrapage du suivi des PR depuis la base (aucun réseau) contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let suivi: typeof import("./suivi-pr");
let store: typeof import("./store");
let tokenAvant: string | undefined;

beforeAll(async () => {
  // Aucun réseau : sans lecteur injecté, le lecteur par défaut ne doit jamais s'activer.
  tokenAvant = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_TOKEN;
  dir = mkdtempSync(join(tmpdir(), "mc-suivipr-"));
  const url = "file:" + join(dir, "suivipr.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  suivi = await import("./suivi-pr");
  store = await import("./store");
}, 120_000);

afterAll(async () => {
  if (tokenAvant !== undefined) process.env.GITHUB_TOKEN = tokenAvant;
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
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

/** Relie un dépôt au site des recommandations de test (nécessaire pour lire GitHub). */
async function lierDepot(repo = "acme/exemple") {
  const site = await db.prisma.site.findFirstOrThrow();
  const project = await db.prisma.project.create({ data: { name: "P" } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: repo, siteId: site.id } });
}
const fusionGh = (over: Partial<LectureFusion> = {}): LectureFusion => ({ depot: "acme/exemple", numero: 9, etat: "MERGED", mergedAt: new Date("2026-10-26T09:00:00.000Z"), mergedBy: "octocat", mergeCommitSha: "d".repeat(40), ...over });
const etatDe = (id: string) => db.prisma.autopilotRecState.findUnique({ where: { recommendationId: id } });

describe("auteur de la fusion (lecture GitHub injectée)", () => {
  it("settleManualMerge : lit l'auteur AVANT de passer à DONE, puis l'écrit", async () => {
    const id = await mkRec("MERGED", null, { prNumber: 9 });
    await lierDepot();
    let statutPendantLecture: string | null = null;
    const lireFusion = vi.fn(async () => {
      statutPendantLecture = (await row(id)).status;
      return fusionGh();
    });
    expect(await suivi.settleManualMerge(id, NOW, { lireFusion })).toBe(true);
    expect(lireFusion).toHaveBeenCalledWith("acme/exemple", 9);
    expect(statutPendantLecture).toBe("MERGED");
    expect((await row(id)).status).toBe("DONE");
    expect(await etatDe(id)).toMatchObject({ mergedBy: "USER", mergedByLogin: "octocat", mergeCommitSha: "d".repeat(40) });
  });

  it("settleManualMerge : une fusion de l'autopilote n'est pas lue et reste MERGED", async () => {
    const id = await mkRec("MERGED", null, { prNumber: 9 });
    await lierDepot();
    await db.prisma.autopilotRecState.create({ data: { recommendationId: id, mergedBy: "AUTOPILOT", mergedAt: NOW } });
    const lireFusion = vi.fn(async () => fusionGh());
    expect(await suivi.settleManualMerge(id, NOW, { lireFusion })).toBe(false);
    expect(lireFusion).not.toHaveBeenCalled();
    expect((await row(id)).status).toBe("MERGED");
  });

  it("settleManualMerge : lecteur null ou absent (sans jeton) = aucun appel, comportement d'avant", async () => {
    const a = await mkRec("MERGED", null, { prNumber: 9 });
    const b = await mkRec("MERGED", null, { prNumber: 10 });
    await lierDepot();
    expect(await suivi.settleManualMerge(a, NOW, { lireFusion: null })).toBe(true);
    expect(await suivi.settleManualMerge(b, NOW)).toBe(true);
    expect((await row(a)).status).toBe("DONE");
    expect((await row(b)).status).toBe("DONE");
    expect(await etatDe(a)).toBeNull();
    expect(await etatDe(b)).toBeNull();
  });

  it("settleManualMerge : GitHub injoignable ou lecteur en erreur ne bloque jamais le passage à DONE", async () => {
    const a = await mkRec("MERGED", null, { prNumber: 9 });
    const b = await mkRec("MERGED", null, { prNumber: 10 });
    await lierDepot();
    expect(await suivi.settleManualMerge(a, NOW, { lireFusion: async () => { throw new GithubIndisponible("coupé"); } })).toBe(true);
    expect(await suivi.settleManualMerge(b, NOW, { lireFusion: async () => { throw new Error("bogue"); } })).toBe(true);
    expect((await row(a)).status).toBe("DONE");
    expect((await row(b)).status).toBe("DONE");
  });

  it("followPullRequests (3) : la fusion manuelle est lue une seule fois, le rattrapage ne la relit pas", async () => {
    const id = await mkRec("MERGED", null, { prNumber: 9 });
    await db.prisma.seoRecommendation.update({ where: { id }, data: { prState: "MERGED" } });
    await lierDepot();
    const lireFusion = vi.fn(async () => fusionGh());
    const res = await suivi.followPullRequests({ lireFusion });
    expect(res).toMatchObject({ updated: 1, errors: [] });
    expect(lireFusion).toHaveBeenCalledTimes(1);
    expect((await row(id)).status).toBe("DONE");
    expect((await etatDe(id))?.mergedByLogin).toBe("octocat");
    await suivi.followPullRequests({ lireFusion });
    expect(lireFusion).toHaveBeenCalledTimes(1);
  });

  describe("(4) rattrapage de l'auteur des fusions déjà terminées", () => {
    const mkTerminee = async (prNumber: number, extra: { prState?: string | null; status?: RecommendationStatus } = {}) => {
      const id = await mkRec(extra.status ?? "DONE", null, { prNumber });
      await db.prisma.seoRecommendation.update({ where: { id }, data: { prState: extra.prState === undefined ? "MERGED" : extra.prState } });
      return id;
    };

    it("lit et écrit l'auteur d'une recommandation DONE dont la PR est fusionnée sans auteur ; idempotent", async () => {
      const id = await mkTerminee(9);
      await lierDepot();
      const lireFusion = vi.fn(async () => fusionGh());
      const res = await suivi.followPullRequests({ lireFusion });
      expect(res).toMatchObject({ checked: 1, updated: 1, errors: [] });
      expect(await etatDe(id)).toMatchObject({ mergedBy: "USER", mergedByLogin: "octocat" });
      expect((await suivi.followPullRequests({ lireFusion })).updated).toBe(0);
      expect(lireFusion).toHaveBeenCalledTimes(1);
    });

    it("ignore PR non fusionnées, autres statuts, non CODE et fusions déjà renseignées", async () => {
      await mkTerminee(9, { prState: "OPEN" });
      await mkTerminee(10, { status: "DEPLOYING" });
      const deja = await mkTerminee(11);
      await db.prisma.autopilotRecState.create({ data: { recommendationId: deja, mergedBy: "AUTOPILOT", mergedAt: NOW } });
      const autre = await mkRec("DONE", null, { prNumber: 12, kind: "EXTERNAL_MANUAL" });
      await db.prisma.seoRecommendation.update({ where: { id: autre }, data: { prState: "MERGED" } });
      await lierDepot();
      const lireFusion = vi.fn(async () => fusionGh());
      const res = await suivi.followPullRequests({ lireFusion });
      expect(lireFusion).not.toHaveBeenCalled();
      expect(res).toMatchObject({ checked: 0, updated: 0 });
    });

    it("lit au plus RATTRAPAGE_AUTEUR_MAX recommandations par passage, le reste au passage suivant", async () => {
      const total = suivi.RATTRAPAGE_AUTEUR_MAX + 2;
      for (let i = 0; i < total; i += 1) await mkTerminee(100 + i);
      await lierDepot();
      const lireFusion = vi.fn(async (_d: string, numero: number) => fusionGh({ numero }));
      const premier = await suivi.followPullRequests({ lireFusion });
      expect(lireFusion).toHaveBeenCalledTimes(suivi.RATTRAPAGE_AUTEUR_MAX);
      expect(premier.updated).toBe(suivi.RATTRAPAGE_AUTEUR_MAX);
      await suivi.followPullRequests({ lireFusion });
      expect(lireFusion).toHaveBeenCalledTimes(total);
    });

    it("sans lecteur (null ou pas de jeton) : aucune lecture, aucun changement", async () => {
      const id = await mkTerminee(9);
      await lierDepot();
      expect(await suivi.followPullRequests({ lireFusion: null })).toEqual({ checked: 0, updated: 0, errors: [] });
      expect(await suivi.followPullRequests()).toEqual({ checked: 0, updated: 0, errors: [] });
      expect(await etatDe(id)).toBeNull();
    });

    it("GitHub injoignable : aucune erreur remontée, rien d'écrit", async () => {
      const id = await mkTerminee(9);
      await lierDepot();
      const res = await suivi.followPullRequests({ lireFusion: async () => { throw new GithubIndisponible("coupé"); } });
      expect(res).toMatchObject({ updated: 0, errors: [] });
      expect(await etatDe(id)).toBeNull();
    });

    it("GitHub injoignable : une seule tentative par passage (sortie de la boucle au premier échec)", async () => {
      for (let i = 0; i < 5; i += 1) await mkTerminee(200 + i);
      await lierDepot();
      const lireFusion = vi.fn(async () => {
        throw new GithubIndisponible("coupé");
      });
      const res = await suivi.followPullRequests({ lireFusion });
      expect(lireFusion).toHaveBeenCalledTimes(1);
      expect(res).toMatchObject({ updated: 0, errors: [] });
    });

    it("une erreur inattendue sur une recommandation est signalée sans arrêter les autres", async () => {
      const a = await mkTerminee(9);
      const b = await mkTerminee(10);
      await lierDepot();
      const lireFusion = vi.fn(async (_d: string, numero: number) => {
        if (numero === 9) throw new Error("bogue");
        return fusionGh({ numero });
      });
      const res = await suivi.followPullRequests({ lireFusion });
      expect(res.errors).toHaveLength(1);
      expect(res.updated).toBe(1);
      expect(await etatDe(a)).toBeNull();
      expect(await etatDe(b)).toMatchObject({ mergedBy: "USER" });
    });
  });
});
