import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotGithub } from "./ports";
import { SITE_REPORTS_DIR, type PullRequestLive } from "./types";

/** Fusion des propositions de modification d'états des lieux contre une VRAIE base SQLite temporaire et un faux port GitHub. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let m: typeof import("./fusion-rapport");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-fusion-rapport-"));
  const url = toUrl(join(dir, "rapport.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  m = await import("./fusion-rapport");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.autopilotStatusReport.deleteMany();
  await p.autopilotEvent.deleteMany();
  await p.autopilotRecState.deleteMany();
  await p.autopilotSiteState.deleteMany();
  await p.autopilotSitePolicy.deleteMany();
  await p.autopilotPolicy.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.site.deleteMany();
});

const NOW = new Date("2026-10-31T10:00:00.000Z");
const FILE = "2026-10-31-etat-des-lieux.md";
const PR_URL = "https://github.com/acme/site/pull/7";
const ENV = { MC_SEO_AUTONOMY_ENABLED: "1", MC_SEO_AUTONOMY_MERGE_ENABLED: "1", GITHUB_MERGE_TOKEN: "jeton-de-test" } as unknown as NodeJS.ProcessEnv;
const ctx = { now: NOW };

async function setup(over: { publishState?: string; prUrl?: string | null; sitePolicy?: Record<string, unknown> } = {}) {
  const site = await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com" } });
  const project = await db.prisma.project.create({ data: { name: "P" } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "acme/site", siteId: site.id } });
  if (over.sitePolicy) await db.prisma.autopilotSitePolicy.create({ data: { siteId: site.id, ...over.sitePolicy } });
  const report = await db.prisma.autopilotStatusReport.create({
    data: {
      siteId: site.id,
      weekKey: "2026-W44",
      generatedAt: NOW,
      data: "{}",
      markdown: "# État des lieux",
      fileName: FILE,
      publishState: over.publishState ?? "PR_OPEN",
      publishPrUrl: over.prUrl === undefined ? PR_URL : over.prUrl,
    },
  });
  return { site, report };
}

const livePr = (over: Partial<PullRequestLive> = {}): PullRequestLive => ({
  number: 7,
  state: "OPEN",
  draft: false,
  headSha: "abc123",
  baseRef: "main",
  mergeable: true,
  checks: "SUCCESS",
  changesRequested: false,
  headRef: "claude/etat-des-lieux-2026-10-31",
  headRepoFullName: "acme/site",
  files: [`${SITE_REPORTS_DIR}/${FILE}`],
  specialFiles: [],
  ...over,
});

function fakeGithub(live: PullRequestLive | null, merge?: AutopilotGithub["mergePullRequest"]) {
  const getPullRequest = vi.fn<AutopilotGithub["getPullRequest"]>(async () => live);
  const mergePullRequest = vi.fn<AutopilotGithub["mergePullRequest"]>(merge ?? (async () => ({ merged: true, commitSha: "merge123", message: "ok" })));
  const getDefaultBranch = vi.fn<AutopilotGithub["getDefaultBranch"]>(async () => "main");
  return { github: { getPullRequest, mergePullRequest, getDefaultBranch } as unknown as AutopilotGithub, getPullRequest, mergePullRequest };
}

const reportOf = (siteId: string) => db.prisma.autopilotStatusReport.findFirstOrThrow({ where: { siteId } });
const warnings = () => db.prisma.autopilotEvent.findMany({ where: { severity: "WARNING" } });

describe("runStatusReportMerges", () => {
  it("fusionne (squash épinglé sur le commit de tête) et marque le rapport fusionné, sans consommer le plafond quotidien", async () => {
    const { site } = await setup();
    const g = fakeGithub(livePr());
    const out = await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(out.errors).toEqual([]);
    expect(out.processed).toBe(1);
    expect(g.mergePullRequest).toHaveBeenCalledWith("acme/site", 7, { sha: "abc123", method: "squash" });
    const report = await reportOf(site.id);
    expect(report.publishState).toBe("MERGED");
    expect(report.publishedAt).not.toBeNull();
    const events = await db.prisma.autopilotEvent.findMany({ where: { siteId: site.id } });
    expect(events.some((e) => e.type === "REPORT_PUBLISHED" && e.message.includes("fusionné automatiquement"))).toBe(true);
    // Le plafond « fusions automatiques par jour » compte les états de recommandations fusionnées par l'autopilote : aucun n'a été écrit.
    const { countMergesToday } = await import("./etat-reco");
    expect(await countMergesToday(site.id, NOW)).toBe(0);
    expect(await db.prisma.autopilotRecState.count()).toBe(0);
  });

  it("n'agit pas sur un rapport dont la PR n'est pas ouverte côté base, ni sans adresse de PR", async () => {
    await setup({ publishState: "NONE", prUrl: null });
    const g = fakeGithub(livePr());
    const out = await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(out.processed).toBe(0);
    expect(g.getPullRequest).not.toHaveBeenCalled();
  });

  it("fichier en plus : pas de fusion, un seul avertissement même après plusieurs passages", async () => {
    const { site } = await setup();
    const g = fakeGithub(livePr({ files: [`${SITE_REPORTS_DIR}/${FILE}`, "src/app/page.tsx"] }));
    for (let i = 0; i < 3; i++) await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(g.mergePullRequest).not.toHaveBeenCalled();
    expect((await reportOf(site.id)).publishState).toBe("PR_OPEN");
    const w = await warnings();
    expect(w).toHaveLength(1);
    expect(w[0].message).toContain("fichier attendu");
    expect(w[0].prUrl).toBe(PR_URL);
  });

  it("fichier renommé (ancien chemin), liste tronquée ou fichiers particuliers : pas de fusion", async () => {
    const { site } = await setup();
    const path = `${SITE_REPORTS_DIR}/${FILE}`;
    for (const live of [
      livePr({ files: [{ path, previousPath: "autre/ancien.md" }] }),
      livePr({ filesTruncated: true }),
      livePr({ changedFiles: 2 }),
      livePr({ specialFiles: [path] }),
      livePr({ removedFiles: [path] }),
      livePr({ files: [] }),
    ]) {
      const g = fakeGithub(live);
      await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
      expect(g.mergePullRequest).not.toHaveBeenCalled();
    }
    expect((await reportOf(site.id)).publishState).toBe("PR_OPEN");
  });

  it("chemin hors du motif docs/seo/rapports/AAAA-MM-JJ-etat-des-lieux.md ou fichier supprimé : problème signalé", () => {
    const expected = { repo: "acme/site", defaultBranch: "main" };
    const codes = (live: PullRequestLive, path: string) => m.reportMergeProblems(live, { ...expected, path }).map((x) => x.code);
    const good = `${SITE_REPORTS_DIR}/${FILE}`;
    expect(codes(livePr(), good)).toEqual([]);
    // Même fichier que celui attendu, mais hors du motif : refusé.
    expect(codes(livePr({ files: [`${SITE_REPORTS_DIR}/notes.md`] }), `${SITE_REPORTS_DIR}/notes.md`)).toContain("FILES_UNEXPECTED");
    expect(codes(livePr({ files: ["src/app/page.tsx"] }), "src/app/page.tsx")).toContain("FILES_UNEXPECTED");
    expect(codes(livePr({ removedFiles: [good] }), good)).toEqual(["FILE_REMOVED"]);
  });

  it("branche de tête incorrecte : pas de fusion, avertissement", async () => {
    await setup();
    const g = fakeGithub(livePr({ headRef: "claude/autre-chose" }));
    await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(g.mergePullRequest).not.toHaveBeenCalled();
    expect((await warnings())[0].message).toContain("etat-des-lieux");
  });

  it("fork ou mauvaise branche cible : pas de fusion", async () => {
    await setup();
    for (const live of [livePr({ headRepoFullName: "pirate/site" }), livePr({ baseRef: "dev" })]) {
      const g = fakeGithub(live);
      await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
      expect(g.mergePullRequest).not.toHaveBeenCalled();
    }
    expect((await warnings()).length).toBeGreaterThanOrEqual(1);
  });

  it("contrôles en échec : un seul avertissement, PR laissée ouverte ; contrôles en cours : silence ; aucun contrôle : fusion", async () => {
    const { site } = await setup();
    const failing = fakeGithub(livePr({ checks: "FAILURE" }));
    await m.runStatusReportMerges(ctx, { github: failing.github, env: ENV });
    await m.runStatusReportMerges({ now: new Date(NOW.getTime() + 600_000) }, { github: failing.github, env: ENV });
    expect(failing.mergePullRequest).not.toHaveBeenCalled();
    expect(await warnings()).toHaveLength(1);
    expect((await reportOf(site.id)).publishState).toBe("PR_OPEN");

    const pending = fakeGithub(livePr({ checks: "PENDING" }));
    await m.runStatusReportMerges(ctx, { github: pending.github, env: ENV });
    expect(pending.mergePullRequest).not.toHaveBeenCalled();
    expect(await warnings()).toHaveLength(1);

    const none = fakeGithub(livePr({ checks: "NONE" }));
    await m.runStatusReportMerges(ctx, { github: none.github, env: ENV });
    expect(none.mergePullRequest).toHaveBeenCalledTimes(1);
    expect((await reportOf(site.id)).publishState).toBe("MERGED");
  });

  it("un nouveau commit de tête en échec produit un nouvel avertissement", async () => {
    await setup();
    await m.runStatusReportMerges(ctx, { github: fakeGithub(livePr({ checks: "FAILURE", headSha: "aaa" })).github, env: ENV });
    await m.runStatusReportMerges(ctx, { github: fakeGithub(livePr({ checks: "FAILURE", headSha: "bbb" })).github, env: ENV });
    expect(await warnings()).toHaveLength(2);
  });

  it("PR fermée sans fusion : le rapport passe à « échec » avec le décompte des tentatives", async () => {
    const { site } = await setup();
    const g = fakeGithub(livePr({ state: "CLOSED" }));
    const out = await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(g.mergePullRequest).not.toHaveBeenCalled();
    expect(out.errors).toEqual([]);
    const report = await reportOf(site.id);
    expect(report.publishState).toBe("FAILED");
    expect(report.publishError).toMatch(/^Tentative 1\/3 : /);
    const w = await warnings();
    expect(w).toHaveLength(1);
    expect(w[0].message).toContain("Versement de l'état des lieux échoué");
  });

  it("PR déjà fusionnée à la main : le rapport passe à « fusionné » sans appel de fusion, même si les fusions automatiques sont coupées", async () => {
    const { site } = await setup();
    const g = fakeGithub(livePr({ state: "MERGED" }));
    await m.runStatusReportMerges(ctx, { github: g.github, env: { ...ENV, MC_SEO_AUTONOMY_MERGE_ENABLED: "0" } });
    expect(g.mergePullRequest).not.toHaveBeenCalled();
    expect((await reportOf(site.id)).publishState).toBe("MERGED");
  });

  it("interrupteur des fusions coupé, jeton absent, site suspendu : aucune fusion, aucun bruit", async () => {
    const { site } = await setup({ sitePolicy: { pausedAt: NOW, pauseReason: "Pause demandée" } });
    const g = fakeGithub(livePr());
    await m.runStatusReportMerges(ctx, { github: g.github, env: ENV }); // site suspendu
    await m.runStatusReportMerges(ctx, { github: g.github, env: { ...ENV, MC_SEO_AUTONOMY_MERGE_ENABLED: "0" } });
    await db.prisma.autopilotSitePolicy.deleteMany();
    await m.runStatusReportMerges(ctx, { github: g.github, env: { ...ENV, MC_SEO_AUTONOMY_MERGE_ENABLED: "0" } });
    await m.runStatusReportMerges(ctx, { github: g.github, env: { ...ENV, GITHUB_MERGE_TOKEN: "" } });
    await m.runStatusReportMerges(ctx, { github: g.github, env: { ...ENV, MC_SEO_AUTONOMY_ENABLED: "0" } });
    expect(g.mergePullRequest).not.toHaveBeenCalled();
    expect((await reportOf(site.id)).publishState).toBe("PR_OPEN");
    expect(await warnings()).toHaveLength(0);
  });

  it("fusion de l'autopilote en cours sur le site : la fusion du rapport attend, sans bruit", async () => {
    const { site } = await setup();
    const rec = await db.prisma.seoRecommendation.create({
      data: { siteId: site.id, source: "AUDIT", fingerprint: "f1", title: "Corriger", kind: "CODE", status: "DEPLOYING", prNumber: 3 },
    });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: rec.id, mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: "xyz" } });
    const g = fakeGithub(livePr());
    await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(g.mergePullRequest).not.toHaveBeenCalled();
    expect(await warnings()).toHaveLength(0);
    // Une fois la fusion en ligne et contrôlée, le rapport est fusionné.
    await db.prisma.seoRecommendation.update({ where: { id: rec.id }, data: { status: "DONE" } });
    await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(g.mergePullRequest).toHaveBeenCalledTimes(1);
  });

  it("le plafond quotidien atteint par des recommandations ne bloque pas le rapport", async () => {
    const { site } = await setup();
    for (let i = 0; i < 3; i++) {
      const rec = await db.prisma.seoRecommendation.create({
        data: { siteId: site.id, source: "AUDIT", fingerprint: `p${i}`, title: `Reco ${i}`, kind: "CODE", status: "DONE", prNumber: 10 + i },
      });
      await db.prisma.autopilotRecState.create({ data: { recommendationId: rec.id, mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: `c${i}` } });
    }
    const g = fakeGithub(livePr());
    await m.runStatusReportMerges(ctx, { github: g.github, env: ENV });
    expect(g.mergePullRequest).toHaveBeenCalledTimes(1);
    expect((await reportOf(site.id)).publishState).toBe("MERGED");
  });

  it("refus de GitHub : avertissement unique, PR laissée ouverte ; erreur réseau : consignée, jamais levée", async () => {
    const { site } = await setup();
    const refused = fakeGithub(livePr(), async () => ({ merged: false, commitSha: null, message: "protégée", reason: "REFUSED" }));
    await m.runStatusReportMerges(ctx, { github: refused.github, env: ENV });
    await m.runStatusReportMerges(ctx, { github: refused.github, env: ENV });
    expect(await warnings()).toHaveLength(1);

    const broken = fakeGithub(livePr(), async () => {
      throw new Error("réseau coupé");
    });
    const out = await m.runStatusReportMerges(ctx, { github: broken.github, env: ENV });
    expect(out.errors.join(" ")).toContain("incertain");
    expect((await reportOf(site.id)).publishState).toBe("PR_OPEN");

    const down = fakeGithub(null);
    const out2 = await m.runStatusReportMerges(ctx, { github: down.github, env: ENV });
    expect(out2.errors.join(" ")).toContain("introuvable");
  });

  it("lecture de GitHub en panne : l'erreur est consignée, la fonction ne lève pas", async () => {
    await setup();
    const github = { getPullRequest: vi.fn(async () => Promise.reject(new Error("GitHub indisponible"))) } as unknown as AutopilotGithub;
    const out = await m.runStatusReportMerges(ctx, { github, env: ENV });
    expect(out.errors.join(" ")).toContain("GitHub indisponible");
  });
});

describe("prNumberFromUrl", () => {
  it("lit le numéro, avec ou sans fragment", () => {
    expect(m.prNumberFromUrl("https://github.com/acme/site/pull/7")).toBe(7);
    expect(m.prNumberFromUrl("https://github.com/acme/site/pull/12#x")).toBe(12);
    expect(m.prNumberFromUrl("https://github.com/acme/site/issues/12")).toBeNull();
    expect(m.prNumberFromUrl(null)).toBeNull();
  });
});
