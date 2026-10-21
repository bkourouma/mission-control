import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { locationCodeForCountry } from "@/lib/dataforseo";
import { ctrAt } from "@/lib/seo/rank-ctr";

/**
 * Page « Projets » contre une VRAIE base SQLite temporaire (migrations réelles) : dossiers, archivés, relevés,
 * et nombre de lectures indépendant du nombre de sites.
 */

let dir: string;
let dash: typeof import("@/lib/seo/dashboard");
let db: typeof import("@/lib/db");

const NOW = new Date("2026-10-20T12:00:00Z"); // dernier jour complet Pacifique : 2026-10-18
const LOCATION = locationCodeForCountry("ci") ?? 0;
/** Visibilité (%) = Σ CTR(position) ÷ nombre de mots-clés (poids égaux : aucun volume connu), 1 décimale. */
const visibilityOf = (positions: (number | null)[]) => Math.round((positions.reduce<number>((n, p) => n + ctrAt(p), 0) / positions.length) * 1000) / 10;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-dashboard-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  dash = await import("@/lib/seo/dashboard");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.gscDay.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.siteFolder.deleteMany();
});

const addSite = (name: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase().replace(/\W/g, "")}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", ...extra } });

async function addGsc(siteId: string, from: string, count: number, clicks: number) {
  const start = Date.parse(`${from}T00:00:00Z`);
  await db.prisma.gscDay.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      siteId,
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      device: "ALL",
      clicks,
      impressions: clicks * 10,
      ctr: 0.1,
      position: 5,
    })),
  });
}

/** Mot-clé rattaché au site (`seoSiteId`) avec un relevé par semaine (lundi AAAA-MM-JJ). */
async function addKeyword(siteId: string, query: string, positions: { week: string; pos: number | null }[], status: "TRACKED" | "PROPOSED" = "TRACKED") {
  const kw = await db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "x.com", query, status } });
  for (const p of positions) {
    await db.prisma.seoRankCheck.create({
      data: { siteId, keywordId: kw.id, device: "mobile", locationCode: LOCATION, languageCode: "fr", weekStart: p.week, position: p.pos, checkedAt: new Date(`${p.week}T08:00:00Z`) },
    });
  }
  return kw;
}

describe("loadProjectsDashboard", () => {
  it("base vide : aucun groupe, compteurs à zéro", async () => {
    const d = await dash.loadProjectsDashboard({ now: NOW });
    expect(d.groups).toEqual([]);
    expect(d).toMatchObject({ activeCount: 0, archivedCount: 0, trafficRange: { from: "2026-09-21", to: "2026-10-18" } });
  });

  it("dossiers par position, « Sans dossier » en dernier, dossiers vides omis, archivés exclus par défaut", async () => {
    const b = await db.prisma.siteFolder.create({ data: { name: "Bravo", position: 1 } });
    const a = await db.prisma.siteFolder.create({ data: { name: "Alpha", position: 0 } });
    await db.prisma.siteFolder.create({ data: { name: "Vide", position: 2 } });
    await addSite("Zèbre", { folderId: b.id });
    await addSite("Écho", { folderId: a.id });
    await addSite("Delta", { folderId: a.id });
    await addSite("Libre");
    await addSite("Ancien", { folderId: b.id, archivedAt: new Date("2026-01-01") });

    const d = await dash.loadProjectsDashboard({ now: NOW });
    expect(d.groups.map((g) => g.name)).toEqual(["Alpha", "Bravo", "Sans dossier"]);
    expect(d.groups[0].cards.map((c) => c.name)).toEqual(["Delta", "Écho"]);
    expect(d.groups[1].cards.map((c) => c.name)).toEqual(["Zèbre"]);
    expect(d).toMatchObject({ activeCount: 4, archivedCount: 1 });

    const all = await dash.loadProjectsDashboard({ now: NOW, includeArchived: true });
    expect(all.groups[1].cards.map((c) => [c.name, c.archived])).toEqual([["Ancien", true], ["Zèbre", false]]);
  });

  it("trafic : NO_PROPERTY, NO_DATA, puis clics 28 j comparés aux 28 j précédents (device ALL seulement)", async () => {
    const none = await addSite("Sans propriété");
    const empty = await addSite("Vide", { gscProperty: "sc-domain:vide.com" });
    const full = await addSite("Plein", { gscProperty: "sc-domain:plein.com" });
    await addGsc(none.id, "2026-09-21", 28, 3);
    await addGsc(full.id, "2026-09-21", 28, 10);
    await addGsc(full.id, "2026-08-24", 28, 5);
    await db.prisma.gscDay.create({ data: { siteId: full.id, date: "2026-10-18", device: "MOBILE", clicks: 500, impressions: 1, ctr: 0, position: 1 } });

    const d = await dash.loadProjectsDashboard({ now: NOW });
    const byName = new Map(d.groups.flatMap((g) => g.cards).map((c) => [c.name, c]));
    expect(byName.get("Sans propriété")?.traffic).toEqual({ state: "NO_PROPERTY" });
    expect(byName.get("Vide")?.traffic).toEqual({ state: "NO_DATA" });
    expect(byName.get("Vide")?.hasGsc).toBe(true);
    expect(byName.get("Plein")?.traffic).toMatchObject({ state: "OK", clicks: 280, previousClicks: 140, change: 1 });
    expect(empty.id).toBeTruthy();
  });

  it("visibilité : NO_KEYWORDS, NO_CHECK puis OK (mots-clés PROPOSED ignorés), site archivé et plusieurs sites", async () => {
    await addSite("Sans mot-clé");
    const attente = await addSite("En attente");
    const suivi = await addSite("Suivi");
    const propose = await addSite("Proposés");
    const ancien = await addSite("Ancien", { archivedAt: new Date("2026-01-01") });
    await addKeyword(attente.id, "premier", []);
    await addKeyword(suivi.id, "alpha", [{ week: "2026-10-05", pos: 4 }, { week: "2026-10-12", pos: 1 }]);
    await addKeyword(suivi.id, "beta", [{ week: "2026-10-12", pos: null }]);
    await addKeyword(suivi.id, "proposé", [{ week: "2026-10-12", pos: 1 }], "PROPOSED");
    await addKeyword(propose.id, "seulement proposé", [{ week: "2026-10-12", pos: 2 }], "PROPOSED");
    await addKeyword(ancien.id, "gamma", [{ week: "2026-10-12", pos: 3 }]);

    const d = await dash.loadProjectsDashboard({ now: NOW, includeArchived: true });
    const v = new Map(d.groups.flatMap((g) => g.cards).map((c) => [c.name, c.visibility]));
    expect(v.get("Sans mot-clé")).toEqual({ state: "NO_KEYWORDS" });
    expect(v.get("Proposés")).toEqual({ state: "NO_KEYWORDS" });
    expect(v.get("En attente")).toEqual({ state: "NO_CHECK", tracked: 1 });
    expect(v.get("Suivi")).toMatchObject({
      state: "OK",
      tracked: 2,
      checked: 2,
      top3: 1,
      top10: 1,
      visibility: visibilityOf([1, null]),
      lastCheckAt: "2026-10-12T00:00:00.000Z",
      averagePosition: 50.5,
    });
    expect(v.get("Ancien")).toMatchObject({ state: "OK", tracked: 1, visibility: visibilityOf([3]) });
    const sansArchive = await dash.loadProjectsDashboard({ now: NOW });
    expect(sansArchive.groups.flatMap((g) => g.cards).map((c) => c.name)).not.toContain("Ancien");
  });

  it("variation : visibilité de la dernière semaine moins celle de la semaine précédente", async () => {
    const site = await addSite("Variation");
    await addKeyword(site.id, "alpha", [{ week: "2026-10-05", pos: 4 }, { week: "2026-10-12", pos: 1 }]);
    const m = await dash.loadVisibilityBlocks([site.id], NOW);
    expect(m.get(site.id)).toMatchObject({ state: "OK", visibility: visibilityOf([1]), change: Math.round((visibilityOf([1]) - visibilityOf([4])) * 10) / 10 });
  });

  it("n'effectue qu'un nombre FIXE de lectures, quel que soit le nombre de sites (30 sites)", async () => {
    const readers = [db.prisma.site, db.prisma.siteFolder, db.prisma.gscDay, db.prisma.seoKeyword, db.prisma.seoRankCheck, db.prisma.seoKeywordMetric];
    const groupBy = db.prisma.seoRankCheck.groupBy.bind(db.prisma.seoRankCheck);
    const counts = async () => {
      const originals = readers.map((r) => r.findMany.bind(r));
      let calls = 0;
      readers.forEach((r, i) => {
        (r as { findMany: unknown }).findMany = (...args: unknown[]) => {
          calls++;
          return (originals[i] as (...a: unknown[]) => unknown)(...args);
        };
      });
      (db.prisma.seoRankCheck as { groupBy: unknown }).groupBy = (...args: unknown[]) => {
        calls++;
        return (groupBy as (...a: unknown[]) => unknown)(...args);
      };
      try {
        await dash.loadProjectsDashboard({ now: NOW, includeArchived: true });
      } finally {
        (db.prisma.seoRankCheck as { groupBy: unknown }).groupBy = groupBy;
        readers.forEach((r, i) => ((r as { findMany: unknown }).findMany = originals[i]));
      }
      return calls;
    };

    const small = await addSite("Un", { gscProperty: "sc-domain:un.com" });
    await addGsc(small.id, "2026-09-21", 5, 1);
    await addKeyword(small.id, "k0", [{ week: "2026-10-12", pos: 2 }]);
    const few = await counts();

    for (let i = 1; i < 30; i++) {
      const s = await addSite(`Site ${i}`, { gscProperty: `sc-domain:s${i}.com` });
      await addGsc(s.id, "2026-09-21", 5, 1);
      await addKeyword(s.id, `k${i}`, [{ week: "2026-10-12", pos: (i % 10) + 1 }]);
    }
    const many = await counts();
    expect(few).toBeLessThanOrEqual(8);
    expect(many).toBe(few);

    const d = await dash.loadProjectsDashboard({ now: NOW });
    expect(dash.countCards(d.groups)).toBe(30);
  });
});

describe("loadVisibilityBlocks", () => {
  it("un bloc par Site.id demandé ; identifiant inconnu et liste vide sans erreur", async () => {
    const a = await addSite("Alpha");
    const b = await addSite("Bravo");
    await addKeyword(a.id, "alpha", [{ week: "2026-10-12", pos: 3 }]);
    const m = await dash.loadVisibilityBlocks([a.id, b.id, "inconnu"], NOW);
    expect(m.get(a.id)).toMatchObject({ state: "OK", tracked: 1, top3: 1, device: "mobile" });
    expect(m.get(b.id)).toEqual({ state: "NO_KEYWORDS" });
    expect(m.get("inconnu")).toEqual({ state: "NO_KEYWORDS" });
    expect((await dash.loadVisibilityBlocks([], NOW)).size).toBe(0);
  });
});
