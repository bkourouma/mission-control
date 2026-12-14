import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GithubIndisponible } from "../superviseur/github";
import type { LecturePr, PortLecturePr } from "../superviseur/pr-lecture";

/** Reconstitution contre une VRAIE base SQLite temporaire et un faux port GitHub : aucun réseau. */
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
let dir: string;
let db: typeof import("@/lib/db");
let r: typeof import("./reconstitution-pr");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reconst-"));
  writeFileSync(join(dir, "r.db"), "");
  const url = toUrl(join(dir, "r.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  r = await import("./reconstitution-pr");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoChartAnnotation.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const pr = (numero: number, jour: string, over: Partial<LecturePr> = {}): LecturePr => ({
  depot: "acme/exemple", numero, etat: "MERGED", titre: `Titre ${numero}`, url: `https://github.com/acme/exemple/pull/${numero}`, brancheTete: "claude/x", brancheBase: "main",
  headSha: "b".repeat(40), mergeCommitSha: "c".repeat(40), mergedAt: new Date(`${jour}T12:00:00Z`), mergedBy: null, fichiers: [], fichiersTronques: false, nombreFichiers: null, ...over,
});

function faussePort(prs: LecturePr[]) {
  const lire = vi.fn(async (_d: string, n: number) => {
    const p = prs.find((x) => x.numero === n);
    return p ? { ...p, fichiers: ["src/app/tarifs/page.tsx"] } : null;
  });
  const listerFusionnees = vi.fn(async () => prs);
  return { lire, listerFusionnees, port: { lire, listerFusionnees } as PortLecturePr };
}

async function mkSite(name: string, repo: string | null, extra: Record<string, unknown> = {}) {
  const site = await db.prisma.site.create({ data: { name, domain: `${name}.com`, scopeValue: `${name}.com`, ...extra } });
  if (repo) {
    const project = await db.prisma.project.create({ data: { name: `P ${name}` } });
    await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: repo, siteId: site.id, defaultBranch: "main" } });
  }
  return site;
}

const opts = (port: PortLecturePr, over: Partial<Parameters<typeof r.reconstituerAnnotationsDeploiement>[0]> = {}) => ({ depuis: new Date("2026-01-01T00:00:00Z"), maxParSite: 50, seche: false, port, ...over });

describe("reconstituerAnnotationsDeploiement", () => {
  it("crée les annotations manquantes, rattache la page, puis est idempotente", async () => {
    const site = await mkSite("exemple", "acme/exemple");
    await mkSite("sansdepot", null);
    await mkSite("archive", "acme/archive", { archivedAt: new Date() });
    await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f", title: "t", kind: "CODE", status: "MERGED", prNumber: 2, pageUrl: "https://exemple.com/tarifs" } });
    const { port, listerFusionnees } = faussePort([pr(2, "2026-12-01"), pr(1, "2026-11-01")]);

    const bilan = await r.reconstituerAnnotationsDeploiement(opts(port), db.prisma);
    expect(bilan).toMatchObject({ sites: 1, examinees: 2, creees: 2, dejaPresentes: 0, erreurs: [] });
    expect(listerFusionnees).toHaveBeenCalledWith("acme/exemple", expect.objectContaining({ brancheBase: "main", max: 50 }));
    const lignes = await db.prisma.seoChartAnnotation.findMany({ orderBy: { date: "asc" } });
    expect(lignes.map((l) => [l.date, l.type, l.source, l.ref])).toEqual([["2026-11-01", "deploy", "autopilot", "pr:acme/exemple#1"], ["2026-12-01", "deploy", "autopilot", "pr:acme/exemple#2"]]);
    expect(JSON.parse(lignes[1].detail ?? "{}")).toMatchObject({ pages: ["https://exemple.com/tarifs"], pagesProbables: ["/tarifs"], origine: "RECONSTITUTION" });

    const second = await r.reconstituerAnnotationsDeploiement(opts(port), db.prisma);
    expect(second).toMatchObject({ creees: 0, dejaPresentes: 2, erreurs: [] });
    expect(await db.prisma.seoChartAnnotation.count()).toBe(2);
  });

  it("en simulation, n'écrit rien et ne lit aucun fichier", async () => {
    await mkSite("exemple", "acme/exemple");
    const { port, lire } = faussePort([pr(1, "2026-11-01")]);
    const bilan = await r.reconstituerAnnotationsDeploiement(opts(port, { seche: true }), db.prisma);
    expect(bilan.creees).toBe(0);
    expect(bilan.aCreer).toEqual([expect.objectContaining({ numero: 1, date: "2026-11-01" })]);
    expect(lire).not.toHaveBeenCalled();
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
  });

  it("une erreur sur un site (ou jeton absent) n'arrête pas les autres et reste dans le bilan", async () => {
    await mkSite("a", "acme/a");
    await mkSite("b", "acme/b");
    const listerFusionnees = vi.fn(async (depot: string) => {
      if (depot === "acme/a") throw new GithubIndisponible("Aucun jeton GitHub (GITHUB_TOKEN) n'est configuré côté serveur.");
      return [pr(9, "2026-12-02", { depot })];
    });
    const port = { lire: vi.fn(async () => null), listerFusionnees } as PortLecturePr;
    const bilan = await r.reconstituerAnnotationsDeploiement(opts(port), db.prisma);
    expect(bilan.erreurs).toHaveLength(1);
    expect(bilan.erreurs[0]).toMatch(/a : GitHub indisponible ou jeton absent/);
    expect(bilan.creees).toBe(1);
  });

  it("limite à un site demandé", async () => {
    const a = await mkSite("a", "acme/a");
    await mkSite("b", "acme/b");
    const { port, listerFusionnees } = faussePort([]);
    const bilan = await r.reconstituerAnnotationsDeploiement(opts(port, { siteId: a.id }), db.prisma);
    expect(bilan.sites).toBe(1);
    expect(listerFusionnees).toHaveBeenCalledTimes(1);
  });
});
