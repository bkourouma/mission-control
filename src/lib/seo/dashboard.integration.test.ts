import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { visibility } from "@/lib/serp";

/**
 * Page « Projets » contre une VRAIE base SQLite temporaire (migrations réelles) : dossiers, archivés, relevés,
 * et nombre de lectures indépendant du nombre de sites.
 */

let dir: string;
let dash: typeof import("@/lib/seo/dashboard");
let db: typeof import("@/lib/db");

const NOW = new Date("2026-10-20T12:00:00Z"); // dernier jour complet Pacifique : 2026-10-18
const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";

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
  await db.prisma.serpCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.gscDay.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.siteFolder.deleteMany();
});

const addSite = (name: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase().replace(/\W/g, "")}.com`, scopeValue: `${name.toLowerCase()}.com`, ...extra } });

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

async function addKeyword(siteId: string, query: string, positions: { at: string; pos: number | null }[], status: "TRACKED" | "PROPOSED" = "TRACKED") {
  const kw = await db.prisma.seoKeyword.create({ data: { siteId, siteDomain: "x.com", query, status } });
  for (const p of positions) {
    await db.prisma.serpCheck.create({ data: { keywordId: kw.id, country: "ci", ownPosition: p.pos, results: "[]", checkedAt: new Date(p.at) } });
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

  it("visibilité : NO_UMAMI, NO_KEYWORDS, NO_CHECK puis OK (mots-clés non suivis ignorés)", async () => {
    await addSite("Sans umami");
    await addSite("Sans mot-clé", { umamiWebsiteId: U1 });
    const attente = await addSite("En attente", { umamiWebsiteId: U2 });
    await addSite("Suivi", { umamiWebsiteId: U3 });
    await addKeyword(U2, "premier", []);
    await addKeyword(U3, "alpha", [{ at: "2026-10-05T08:00:00Z", pos: 4 }, { at: "2026-10-12T08:00:00Z", pos: 1 }]);
    await addKeyword(U3, "beta", [{ at: "2026-10-12T08:00:00Z", pos: null }]);
    await addKeyword(U3, "proposé", [{ at: "2026-10-12T08:00:00Z", pos: 1 }], "PROPOSED");

    const d = await dash.loadProjectsDashboard({ now: NOW });
    const v = new Map(d.groups.flatMap((g) => g.cards).map((c) => [c.name, c.visibility]));
    expect(v.get("Sans umami")).toEqual({ state: "NO_UMAMI" });
    expect(v.get("Sans mot-clé")).toEqual({ state: "NO_KEYWORDS" });
    expect(v.get("En attente")).toEqual({ state: "NO_CHECK", tracked: 1 });
    expect(v.get("Suivi")).toMatchObject({ state: "OK", tracked: 2, checked: 2, top3: 1, top10: 1, visibility: visibility([1, null], 2), change: Math.round((visibility([1], 1) - visibility([4], 1)) * 10) / 10 });
    expect(attente.id).toBeTruthy();
  });

  it("n'effectue qu'un nombre FIXE de lectures, quel que soit le nombre de sites (30 sites)", async () => {
    const readers = [db.prisma.site, db.prisma.siteFolder, db.prisma.gscDay, db.prisma.seoKeyword, db.prisma.serpCheck];
    const counts = async () => {
      const originals = readers.map((r) => r.findMany.bind(r));
      let calls = 0;
      readers.forEach((r, i) => {
        (r as { findMany: unknown }).findMany = (...args: unknown[]) => {
          calls++;
          return (originals[i] as (...a: unknown[]) => unknown)(...args);
        };
      });
      try {
        await dash.loadProjectsDashboard({ now: NOW, includeArchived: true });
      } finally {
        readers.forEach((r, i) => ((r as { findMany: unknown }).findMany = originals[i]));
      }
      return calls;
    };

    const small = await addSite("Un", { gscProperty: "sc-domain:un.com", umamiWebsiteId: "00000000-0000-4000-8000-000000000000" });
    await addGsc(small.id, "2026-09-21", 5, 1);
    await addKeyword("00000000-0000-4000-8000-000000000000", "k0", [{ at: "2026-10-12T08:00:00Z", pos: 2 }]);
    const few = await counts();

    for (let i = 1; i < 30; i++) {
      const uid = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const s = await addSite(`Site ${i}`, { gscProperty: `sc-domain:s${i}.com`, umamiWebsiteId: uid });
      await addGsc(s.id, "2026-09-21", 5, 1);
      await addKeyword(uid, `k${i}`, [{ at: "2026-10-12T08:00:00Z", pos: (i % 10) + 1 }]);
    }
    const many = await counts();
    expect(few).toBeLessThanOrEqual(5);
    expect(many).toBe(few);

    const d = await dash.loadProjectsDashboard({ now: NOW });
    expect(dash.countCards(d.groups)).toBe(30);
  });
});

describe("loadVisibilityBlocks", () => {
  it("un bloc par UUID demandé ; UUID inconnu et liste vide sans erreur", async () => {
    await addKeyword(U1, "alpha", [{ at: "2026-10-12T08:00:00Z", pos: 3 }]);
    const m = await dash.loadVisibilityBlocks([U1, U2], NOW);
    expect(m.get(U1)).toMatchObject({ state: "OK", tracked: 1, top3: 1 });
    expect(m.get(U2)).toEqual({ state: "NO_KEYWORDS" });
    expect((await dash.loadVisibilityBlocks([], NOW)).size).toBe(0);
  });

  it("ignore les relevés postérieurs à `now`", async () => {
    await addKeyword(U1, "alpha", [{ at: "2026-11-01T08:00:00Z", pos: 1 }]);
    const m = await dash.loadVisibilityBlocks([U1], NOW);
    expect(m.get(U1)).toEqual({ state: "NO_CHECK", tracked: 1 });
  });
});
