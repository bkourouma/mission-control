import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur « Agent SEO » contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let collecte: typeof import("./agent");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-agent-"));
  const url = toUrl(join(dir, "agent.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  collecte = await import("./agent");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.site.deleteMany();
});

const UMAMI = "umami-site-1";
const NOW = new Date("2026-10-20T10:00:00.000Z");

const mkSite = (over: Partial<CollectSite> = {}): CollectSite => ({
  id: "site-1",
  name: "Exemple",
  domain: "exemple.com",
  umamiWebsiteId: UMAMI,
  hasWordPress: false,
  ...over,
});

const ctxOf = (site: CollectSite, since: Date | null = null): CollectContext => ({ site, now: NOW, since });

type Rec = { title: string; action: string; priority: string; details?: string; keywords?: string[]; page?: string | null; effort?: string | null };
const rec = (over: Partial<Rec> = {}): Rec => ({ title: "Ajouter une section Tarifs", action: "add", priority: "medium", details: "Écrire la section.", keywords: [], page: "https://exemple.com/tarifs", effort: "small", ...over });

const report = (pages: Rec[] = [], site: Rec[] = []) =>
  JSON.stringify({ summary: "Synthèse", pages: [{ url: "https://exemple.com/tarifs", diagnosis: "", keywords: [], recommendations: pages }], site: { diagnosis: "", recommendations: site } });

async function mkRun(over: { report?: string | null; status?: "SUCCESS" | "FAILED"; siteId?: string; finishedAt?: Date | null; createdAt?: Date } = {}) {
  return db.prisma.claudeRun.create({
    data: {
      kind: "SEO_AUDIT",
      siteId: over.siteId ?? UMAMI,
      siteDomain: "exemple.com",
      title: "Analyse",
      createdAt: over.createdAt ?? new Date("2026-10-19T07:00:00.000Z"),
      status: over.status ?? "SUCCESS",
      report: over.report === undefined ? report([rec()]) : over.report,
      finishedAt: over.finishedAt === undefined ? new Date("2026-10-19T08:00:00.000Z") : over.finishedAt,
    },
  });
}

describe("collecteAgent", () => {
  it("transforme chaque recommandation du dernier rapport en candidate, triée par priorité", async () => {
    const run = await mkRun({
      report: report(
        [
          rec({ title: "B moyenne", priority: "medium", effort: null, keywords: ["tarifs", "prix"] }),
          rec({ title: "A haute", priority: "high", effort: "large", action: "rewrite" }),
          rec({ title: "C basse", priority: "low", effort: "medium", action: "remove" }),
        ],
        [rec({ title: "Corriger le sitemap", action: "technical", priority: "high", page: null, effort: "small" })],
      ),
    });
    const res = await collecte.collecteAgent(ctxOf(mkSite()));
    expect(res.source).toBe("AGENT");
    expect(res.unchanged).toBe(false);
    expect(res.candidates.map((c) => c.title)).toEqual(["A haute", "Corriger le sitemap", "B moyenne", "C basse"]);
    const moyenne = res.candidates.find((c) => c.title === "B moyenne");
    expect(moyenne).toMatchObject({
      siteId: "site-1",
      source: "AGENT",
      sourceRef: run.id,
      priority: "MEDIUM",
      effort: "MEDIUM",
      kind: "CODE",
      pageUrl: "https://exemple.com/tarifs",
    });
    expect(moyenne?.detail).toContain("Écrire la section.");
    expect(moyenne?.detail).toContain("Mots-clés visés : tarifs, prix");
    expect(res.candidates.find((c) => c.title === "A haute")).toMatchObject({ priority: "HIGH", effort: "LARGE" });
    expect(res.candidates.find((c) => c.title === "C basse")).toMatchObject({ priority: "LOW", effort: "MEDIUM" });
    expect(res.candidates.find((c) => c.title === "Corriger le sitemap")).toMatchObject({ kind: "CODE", pageUrl: null, effort: "SMALL" });
  });

  it("ne renvoie rien sans rapport réussi ou pour un autre site", async () => {
    await mkRun({ siteId: "autre-site" });
    await mkRun({ status: "FAILED" });
    await mkRun({ report: null });
    expect((await collecte.collecteAgent(ctxOf(mkSite()))).candidates).toEqual([]);
    const sansUmami = await collecte.collecteAgent(ctxOf(mkSite({ umamiWebsiteId: null })));
    expect(sansUmami).toEqual({ source: "AGENT", unchanged: false, candidates: [] });
  });

  it("site sans Umami : le rapport enregistré au nom de Site.id est retrouvé", async () => {
    await mkRun({ siteId: "site-1" });
    const sansUmami = await collecte.collecteAgent(ctxOf(mkSite({ umamiWebsiteId: null })));
    expect(sansUmami.candidates).toHaveLength(1);
    expect(sansUmami.candidates[0]).toMatchObject({ siteId: "site-1", source: "AGENT" });
    // Avec Umami, c'est l'UUID Umami qui fait foi, pas Site.id.
    expect((await collecte.collecteAgent(ctxOf(mkSite()))).candidates).toEqual([]);
  });

  it("garde des clés stables d'un rapport à l'autre et dédoublonne les clés identiques d'un même rapport", async () => {
    await mkRun({ report: report([rec(), rec({ priority: "high" })]) });
    const a = await collecte.collecteAgent(ctxOf(mkSite()));
    expect(a.candidates).toHaveLength(1);
    expect(a.candidates[0].priority).toBe("HIGH");
    expect((await collecte.collecteAgent(ctxOf(mkSite()))).candidates.map((c) => c.key)).toEqual(a.candidates.map((c) => c.key));

    const second = await mkRun({ report: report([rec({ title: "AJOUTER une section Tarifs  ", page: "https://exemple.com/tarifs/" })]), finishedAt: new Date("2026-10-19T12:00:00.000Z"), createdAt: new Date("2026-10-19T11:00:00.000Z") });
    const b = await collecte.collecteAgent(ctxOf(mkSite()));
    expect(b.candidates[0].sourceRef).toBe(second.id);
    expect(b.candidates.map((c) => c.key)).toEqual(a.candidates.map((c) => c.key));
  });

  it("répond « inchangé » seulement si le rapport n'est pas plus récent que since", async () => {
    await mkRun({ finishedAt: new Date("2026-10-19T08:00:00.000Z") });
    const site = mkSite();
    expect((await collecte.collecteAgent(ctxOf(site, new Date("2026-10-19T09:00:00.000Z")))).unchanged).toBe(true);
    const unchanged = await collecte.collecteAgent(ctxOf(site, new Date("2026-10-19T09:00:00.000Z")));
    expect(unchanged.candidates).toEqual([]);
    const changed = await collecte.collecteAgent(ctxOf(site, new Date("2026-10-19T07:00:00.000Z")));
    expect(changed.unchanged).toBe(false);
    expect(changed.candidates).toHaveLength(1);
  });

  it("choisit un brouillon WordPress pour les contenus, jamais pour une recommandation technique", async () => {
    await mkRun({ report: report([rec({ title: "Contenu", action: "new_page" }), rec({ title: "Technique", action: "technical" })]) });
    const res = await collecte.collecteAgent(ctxOf(mkSite({ hasWordPress: true })));
    expect(res.candidates.find((c) => c.title === "Contenu")?.kind).toBe("WORDPRESS_DRAFT");
    expect(res.candidates.find((c) => c.title === "Technique")?.kind).toBe("CODE");
  });
});
