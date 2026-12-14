import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Point d'accroche : la surveillance des pages enregistre un instantané du texte, sans toucher à son résultat. Réseau simulé. */

const { fetchFollow } = vi.hoisted(() => ({ fetchFollow: vi.fn() }));
vi.mock("../audit/fetch-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../audit/fetch-guard")>();
  return { ...actual, createGuardedFetcher: () => ({ fetchFollow }) };
});

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
let dir: string;
let db: typeof import("@/lib/db");
let sondes: typeof import("../operations/collectes-indexation");
let site: { id: string; domain: string };
let corps = "";
let statut = 200;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-page-probe-"));
  const url = toUrl(join(dir, "probe.db"));
  process.env.DATABASE_URL = url;
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url };
  for (const key of Object.keys(env)) if (key.startsWith("VITEST") || key === "NODE_OPTIONS") delete env[key];
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env, stdio: "pipe" });
  db = await import("@/lib/db");
  sondes = await import("../operations/collectes-indexation");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany();
  site = await db.prisma.site.create({ data: { name: "Sondes", domain: "sondes.example", scopeValue: "sondes.example" } });
  corps = "";
  statut = 200;
  fetchFollow.mockReset();
  fetchFollow.mockImplementation(async ({ url }: { url: string }) => {
    const robots = url.endsWith("/robots.txt");
    const body = Buffer.from(robots ? "User-agent: *\nAllow: /" : corps);
    return {
      finalUrl: url,
      response: {
        status: robots ? 200 : statut,
        headers: { "content-type": robots ? "text/plain" : "text/html" },
        body,
        bodyBytes: body.length,
        truncated: false,
      },
      chain: [],
      leftDomain: false,
    };
  });
});

const page = (texte: string) => `<html><head><title>Accueil</title></head><body><h1>Titre</h1><p>${texte}</p></body></html>`;

async function sonder() {
  // La page redevient « à vérifier » : on évite seulement l'attente réelle, le stockage et l'extraction restent réels.
  await db.prisma.seoPageWatch.updateMany({ data: { nextCheckAt: new Date(Date.now() - 1000) } });
  return sondes.probeTrackedPages(site, { urls: ["/accueil"] }, new AbortController().signal, { sleep: async () => {} });
}

describe("probeTrackedPages : instantanés", () => {
  it("BASE à la première sonde, rien si identique, CHANGEMENT si le texte change", async () => {
    corps = page("Bienvenue chez nous");
    const premiere = await sonder();
    expect(premiere.pages[0]).toMatchObject({ status: 200 });
    let lignes = await db.prisma.pageSnapshot.findMany({ where: { siteId: site.id, url: { contains: "/accueil" } }, orderBy: { takenAt: "asc" } });
    expect(lignes.map((l) => l.reason)).toEqual(["BASE"]);
    expect(lignes[0]).toMatchObject({ title: "Accueil", h1: "Titre", status: 200 });
    expect(lignes[0].url).toContain("/accueil");
    expect(lignes[0].text).toContain("Bienvenue chez nous");

    await sonder();
    expect(await db.prisma.pageSnapshot.count({ where: { url: { contains: "/accueil" } } })).toBe(1);

    corps = page("Bienvenue chez nous, nouvelle offre");
    await sonder();
    lignes = await db.prisma.pageSnapshot.findMany({ where: { siteId: site.id, url: { contains: "/accueil" } }, orderBy: { takenAt: "asc" } });
    expect(lignes.map((l) => l.reason)).toEqual(["BASE", "CHANGEMENT"]);
  });

  it("n'enregistre pas d'instantané pour une réponse non 2xx", async () => {
    corps = page("Erreur");
    statut = 500;
    const r = await sonder();
    expect(r.pages[0]).toMatchObject({ status: 500 });
    expect(await db.prisma.pageSnapshot.count()).toBe(0);
  });

  it("une panne de l'instantané ne perturbe pas la surveillance", async () => {
    corps = page("Texte");
    const snapshots = await import("./snapshots");
    const espion = vi.spyOn(db.prisma.pageSnapshot, "findFirst").mockRejectedValue(new Error("base indisponible"));
    try {
      const r = await sonder();
      expect(r.pages[0]).toMatchObject({ status: 200 });
      expect(r.reason).toBe("MEASUREMENTS_OBTAINED");
    } finally {
      espion.mockRestore();
    }
    expect(snapshots).toBeDefined();
    const suivi = await db.prisma.seoPageWatch.findFirst({ where: { siteId: site.id } });
    expect(suivi?.lastStatus).toBe(200);
  });
});
