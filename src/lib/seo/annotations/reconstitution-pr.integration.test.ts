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

function faussePort(prs: LecturePr[], fichiersPar: Record<number, string[]> = {}) {
  const lire = vi.fn(async (_d: string, n: number) => {
    const p = prs.find((x) => x.numero === n);
    return p ? { ...p, fichiers: fichiersPar[n] ?? ["src/app/tarifs/page.tsx"] } : null;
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

  it("en simulation, n'écrit rien", async () => {
    await mkSite("exemple", "acme/exemple");
    const { port } = faussePort([pr(1, "2026-11-01")]);
    const bilan = await r.reconstituerAnnotationsDeploiement(opts(port, { seche: true }), db.prisma);
    expect(bilan.creees).toBe(0);
    expect(bilan.aCreer).toEqual([expect.objectContaining({ numero: 1, date: "2026-11-01" })]);
    expect(bilan.ecartees).toEqual([]);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);
  });

  it("écarte les PR sans effet sur les pages, à l'identique en simulation et en exécution", async () => {
    await mkSite("exemple", "acme/exemple");
    const prs = [
      pr(1, "2026-11-01"),
      pr(2, "2026-11-02", { brancheTete: "dependabot/npm_and_yarn/jsdom-29.1.1" }),
      pr(3, "2026-11-03"),
      pr(4, "2026-11-04"),
      pr(5, "2026-11-05", { brancheTete: "chore/deps" }),
      pr(6, "2026-11-06"),
      pr(7, "2026-11-07"),
      pr(8, "2026-11-08"),
      // Page déplacée vers docs/ (ancien chemin du renommage) et liste de fichiers coupée : dans les deux cas la PR reste annotée.
      pr(9, "2026-11-09", { anciensChemins: ["src/app/tarifs/page.tsx"] }),
      pr(10, "2026-11-10", { fichiersTronques: true }),
      pr(11, "2026-11-11"),
    ];
    const fichiers = {
      3: ["docs/seo/rapports/2026-W45-etat-des-lieux.md"],
      4: ["docs/note.md", "src/app/tarifs/page.tsx"],
      5: ["package.json", "package-lock.json"],
      6: [".github/workflows/ci.yml", "README.md"],
      7: ["content/blog/article.md"],
      8: [],
      9: ["docs/archives/tarifs.md"],
      10: ["docs/a.md"],
      11: ["docs/index.html"],
    };
    const attendues = [1, 4, 7, 8, 9, 10, 11];
    const ecartees = [
      { numero: 2, raison: "dependances" },
      { numero: 3, raison: "documentation" },
      { numero: 5, raison: "dependances" },
      { numero: 6, raison: "hors_site" },
    ];

    const simulation = faussePort(prs, fichiers);
    const sec = await r.reconstituerAnnotationsDeploiement(opts(simulation.port, { seche: true }), db.prisma);
    expect(sec.aCreer.map((a) => a.numero)).toEqual(attendues);
    expect(sec.ecartees.map((e) => ({ numero: e.numero, raison: e.raison }))).toEqual(ecartees);
    expect(sec).toMatchObject({ examinees: 11, creees: 0, erreurs: [] });
    // La PR Dependabot est écartée sans lecture de ses fichiers.
    expect(simulation.lire.mock.calls.map((c) => c[1])).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(0);

    const execution = faussePort(prs, fichiers);
    const reel = await r.reconstituerAnnotationsDeploiement(opts(execution.port), db.prisma);
    expect(reel.aCreer.map((a) => a.numero)).toEqual(attendues);
    expect(reel.ecartees.map((e) => ({ numero: e.numero, raison: e.raison }))).toEqual(ecartees);
    expect(reel.creees).toBe(7);
    const refs = (await db.prisma.seoChartAnnotation.findMany({ orderBy: { date: "asc" } })).map((l) => l.ref);
    expect(refs).toEqual(attendues.map((n) => `pr:acme/exemple#${n}`));

    // Relancée : rien de plus, les PR écartées le restent.
    const second = await r.reconstituerAnnotationsDeploiement(opts(faussePort(prs, fichiers).port), db.prisma);
    expect(second).toMatchObject({ creees: 0, dejaPresentes: 7 });
    expect(second.ecartees).toHaveLength(4);
    expect(await db.prisma.seoChartAnnotation.count()).toBe(7);
  });

  it("GitHub injoignable en cours de site : une seule erreur, les autres sites continuent", async () => {
    await mkSite("a", "acme/a");
    await mkSite("b", "acme/b");
    const listerFusionnees = vi.fn(async (depot: string) => [pr(1, "2026-12-01", { depot }), pr(2, "2026-12-02", { depot }), pr(3, "2026-12-03", { depot })]);
    const lire = vi.fn(async (depot: string, n: number) => {
      if (depot === "acme/a" && n >= 2) throw new GithubIndisponible("GitHub a répondu HTTP 403 (pull request illisible).");
      return pr(n, "2026-12-01", { depot, fichiers: ["src/app/page.tsx"] });
    });
    const bilan = await r.reconstituerAnnotationsDeploiement(opts({ lire, listerFusionnees } as PortLecturePr, { seche: true }), db.prisma);
    expect(bilan.erreurs).toHaveLength(1);
    expect(bilan.erreurs[0]).toMatch(/^a : GitHub indisponible ou jeton absent/);
    // Le site « a » s'arrête à la PR n°2 (la n°3 n'est pas tentée) ; le site « b » est traité en entier.
    expect(lire.mock.calls.filter((c) => c[0] === "acme/a").map((c) => c[1])).toEqual([1, 2]);
    expect(bilan.aCreer.map((a) => `${a.depot}#${a.numero}`)).toEqual(["acme/a#1", "acme/b#1", "acme/b#2", "acme/b#3"]);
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
