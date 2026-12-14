import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutopilotGithub } from "./ports";
import type { PullRequestLive, SiteBaselineSnapshot } from "./types";

vi.mock("./chemins-proteges", () => ({ findProtectedPathViolations: vi.fn(), matchesGlob: vi.fn() }));
vi.mock("./controle-en-ligne", () => ({ captureSiteSnapshot: vi.fn(), pathsToCheck: vi.fn(), siteOrigin: (domain: string) => `https://${domain}` }));

/** Étape de fusion contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma) et un faux port GitHub : aucun réseau. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let f: typeof import("./fusion");
let e: typeof import("./etat-reco");
let cp: typeof import("./chemins-proteges");
let ce: typeof import("./controle-en-ligne");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-fusion-annot-"));
  writeFileSync(join(dir, "fusion-annot.db"), "");
  const url = toUrl(join(dir, "fusion-annot.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  f = await import("./fusion");
  e = await import("./etat-reco");
  cp = await import("./chemins-proteges");
  ce = await import("./controle-en-ligne");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-10-31T15:30:00.000Z");
const SHA = "a".repeat(40);
const MERGE_SHA = "9".repeat(40);
const ENV = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "true", GITHUB_MERGE_TOKEN: "jeton-de-fusion-de-test" } as unknown as NodeJS.ProcessEnv;
const BASELINE: SiteBaselineSnapshot = {
  takenAt: NOW.toISOString(),
  pages: [{ url: "/", status: 200, title: "Accueil", h1: "Bienvenue", noindex: false, canonical: null, error: null }],
  sitemap: { status: 200, urlCount: 10 },
  robots: { status: 200, disallowAll: false },
};
const liveOk = (over: Partial<PullRequestLive> = {}): PullRequestLive => ({
  number: 7, state: "OPEN", draft: false, headSha: SHA, baseRef: "master", mergeable: true, checks: "SUCCESS", changesRequested: false,
  headRef: "claude/seo-7", headRepoFullName: "acme/exemple", files: ["src/app/tarifs/page.tsx", { path: "README.md" }], specialFiles: [], ...over,
});

function makePort(getPullRequest?: AutopilotGithub["getPullRequest"]) {
  const fns = {
    getPullRequest: vi.fn(getPullRequest ?? (async (_repo: string, n: number) => liveOk({ number: n }))),
    mergePullRequest: vi.fn(async (): Promise<Awaited<ReturnType<AutopilotGithub["mergePullRequest"]>>> => ({ merged: true, commitSha: MERGE_SHA, message: "ok" })),
    getMergeInfo: vi.fn(async (): Promise<Awaited<ReturnType<AutopilotGithub["getMergeInfo"]>>> => ({ merged: false, commitSha: null, mergedAt: null })),
    listWorkflowRuns: vi.fn(async () => []),
    getDefaultBranchHealth: vi.fn(async () => ({ healthy: true, detail: "ok" })),
    createRevertPullRequest: vi.fn(),
    closePullRequest: vi.fn(),
    createFilePullRequest: vi.fn(),
    getDefaultBranch: vi.fn(async () => "master"),
    findOpenPullRequestsByHeadPrefix: vi.fn(async () => []),
  };
  return { fns, port: fns as unknown as AutopilotGithub };
}

beforeEach(async () => {
  await db.prisma.seoChartAnnotation.deleteMany();
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.autopilotPolicy.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
  vi.mocked(cp.findProtectedPathViolations).mockReset().mockReturnValue([]);
  vi.mocked(ce.pathsToCheck).mockReset().mockImplementation((_domain, keyPages) => [...keyPages]);
  vi.mocked(ce.captureSiteSnapshot).mockReset().mockResolvedValue(BASELINE);
});

async function mkSiteReco(extra: Record<string, unknown> = {}, state: Record<string, unknown> = {}) {
  const site = await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com" } });
  const project = await db.prisma.project.create({ data: { name: "P" } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "acme/exemple", siteId: site.id } });
  const reco = await db.prisma.seoRecommendation.create({
    data: { siteId: site.id, source: "AUDIT", fingerprint: "fp-annot", title: "Corriger la page tarifs", kind: "CODE", status: "READY_TO_MERGE", prNumber: 7,
      prUrl: "https://github.com/acme/exemple/pull/7", prState: "OPEN", pageUrl: "https://exemple.com/tarifs", ...extra },
  });
  await e.patchRecState(reco.id, { verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA, ...state });
  return { site, reco };
}

const run = (deps: Parameters<typeof f.runAutoMerge>[1]) => f.runAutoMerge({ now: NOW }, { env: ENV, ...deps });

describe("annotation de la courbe à la fusion", () => {
  it("une fusion crée UNE annotation deploy, la réconciliation n'en crée pas une deuxième", async () => {
    const { site, reco } = await mkSiteReco();
    const { fns, port } = makePort();
    const out = await run({ github: port });
    expect(out.errors).toEqual([]);
    const lignes = await db.prisma.seoChartAnnotation.findMany({ where: { siteId: site.id } });
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ type: "deploy", date: "2026-10-31", source: "autopilot", ref: "pr:acme/exemple#7", url: "https://github.com/acme/exemple/pull/7" });
    expect(lignes[0].label).toBe("PR n°7 : Corriger la page tarifs");
    expect(JSON.parse(lignes[0].detail ?? "{}")).toMatchObject({ pr: 7, commit: MERGE_SHA, pages: ["https://exemple.com/tarifs"], pagesProbables: ["/tarifs"], origine: "FUSION" });

    // Seconde passe : fusion confirmée mais état incomplet (réponse perdue) -> la réconciliation rejoue finalizeMerge.
    await e.patchRecState(reco.id, { deployState: null });
    await db.prisma.seoRecommendation.update({ where: { id: reco.id }, data: { status: "READY_TO_MERGE" } });
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: NOW });
    await run({ github: port });
    expect(await db.prisma.seoChartAnnotation.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("une PR fusionnée à la main (détectée par la réconciliation) laisse une annotation, une seule", async () => {
    const { site, reco } = await mkSiteReco();
    const { fns, port } = makePort(async (_r, n) => liveOk({ number: n, state: "MERGED" }));
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date("2026-10-30T08:00:00.000Z") });
    const out = await run({ github: port });
    expect(out.errors).toEqual([]);
    expect(fns.mergePullRequest).not.toHaveBeenCalled();
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).status).toBe("DONE");
    const lignes = await db.prisma.seoChartAnnotation.findMany({ where: { siteId: site.id } });
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ type: "deploy", date: "2026-10-30", ref: "pr:acme/exemple#7" });
    expect(JSON.parse(lignes[0].detail ?? "{}")).toMatchObject({ commit: MERGE_SHA, origine: "FUSION" });
    // Rejouer l'annotation (second passage) ne crée rien de plus.
    const { annoterPrFusionnee } = await import("@/lib/seo/annotations/deploiement-pr");
    const bis = await annoterPrFusionnee({ siteId: site.id, depot: "acme/exemple", numero: 7, titre: "x", url: "https://github.com/acme/exemple/pull/7", mergedAt: NOW, commitSha: null, fichiers: [], pageUrl: null, origine: "RECONSTITUTION" });
    expect(bis.cree).toBe(false);
    expect(await db.prisma.seoChartAnnotation.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("une PR fusionnée qui ne change aucune page (rapport, documentation) ne marque pas la courbe", async () => {
    const { site, reco } = await mkSiteReco();
    const { fns, port } = makePort(async (_r, n) => liveOk({ number: n, state: "MERGED", files: ["docs/seo/rapports/2026-W44-etat-des-lieux.md", { path: "README.md" }] }));
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date("2026-10-30T08:00:00.000Z") });
    const out = await run({ github: port });
    expect(out.errors).toEqual([]);
    // La fusion est bien constatée ; seule l'annotation est omise.
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).status).toBe("DONE");
    expect(await db.prisma.seoChartAnnotation.count({ where: { siteId: site.id } })).toBe(0);
  });

  it("une liste de fichiers coupée ne permet pas d'écarter la PR : elle reste annotée", async () => {
    for (const coupure of [{ filesTruncated: true }, { changedFiles: 450 }]) {
      await db.prisma.seoChartAnnotation.deleteMany();
      await db.prisma.seoRecommendation.deleteMany();
      await db.prisma.projectRepo.deleteMany();
      await db.prisma.project.deleteMany();
      await db.prisma.site.deleteMany();
      const { site } = await mkSiteReco();
      const { fns, port } = makePort(async (_r, n) => liveOk({ number: n, state: "MERGED", files: ["docs/a.md"], ...coupure }));
      fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date("2026-10-30T08:00:00.000Z") });
      const out = await run({ github: port });
      expect(out.errors).toEqual([]);
      expect(await db.prisma.seoChartAnnotation.count({ where: { siteId: site.id } })).toBe(1);
    }
  });

  it("une page déplacée vers docs/ reste un changement de page (ancien chemin du renommage)", async () => {
    const { site } = await mkSiteReco();
    const { fns, port } = makePort(async (_r, n) => liveOk({ number: n, state: "MERGED", files: [{ path: "docs/archives/tarifs.md", previousPath: "src/app/tarifs/page.tsx" }] }));
    fns.getMergeInfo.mockResolvedValue({ merged: true, commitSha: MERGE_SHA, mergedAt: new Date("2026-10-30T08:00:00.000Z") });
    const out = await run({ github: port });
    expect(out.errors).toEqual([]);
    expect(await db.prisma.seoChartAnnotation.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("une panne de lecture GitHub ou de base ne fait pas échouer la fusion", async () => {
    const { site, reco } = await mkSiteReco();
    let appels = 0;
    // Le 1er appel (contrôles avant fusion) répond normalement ; le suivant (annotation) échoue.
    const { port } = makePort(async (_r, n) => {
      appels += 1;
      if (appels > 1) throw new Error("GitHub en panne ghp_" + "b".repeat(36));
      return liveOk({ number: n });
    });
    const out = await run({ github: port });
    expect(out.processed).toBe(1);
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).status).toBe("DEPLOYING");
    // Sans fichiers lisibles, l'annotation est tout de même écrite (repli sur []).
    expect(await db.prisma.seoChartAnnotation.count({ where: { siteId: site.id } })).toBe(1);
    expect(out.errors.join(" ")).not.toContain("ghp_" + "b".repeat(36));
  });
});
