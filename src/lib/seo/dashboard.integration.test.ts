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
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.pageSpeedMeasure.deleteMany();
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.gscDay.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.siteFolder.deleteMany();
});

const addSite = (name: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase().replace(/\W/g, "")}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", ...extra } });

/** Mesure PageSpeed de l'accueil sur mobile (le domaine du site factice est `domain`). */
const addSpeed = (siteId: string, domain: string, r: { date: string; labScore?: number | null; error?: string | null; cruxLcpMs?: number | null; cruxScope?: string | null }) =>
  db.prisma.pageSpeedMeasure.create({ data: { siteId, url: `https://${domain}/`, device: "MOBILE", ...r } });

/** Audit réussi (santé du site). */
const addAudit = (siteId: string, finishedAt: string, healthScore: number | null) =>
  db.prisma.siteAudit.create({ data: { siteId, status: "SUCCESS", trigger: "MANUAL", finishedAt: new Date(finishedAt), healthScore } });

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
    const readers = [db.prisma.site, db.prisma.siteFolder, db.prisma.gscDay, db.prisma.seoKeyword, db.prisma.seoRankCheck, db.prisma.seoKeywordMetric, db.prisma.pageSpeedMeasure, db.prisma.siteAudit];
    const groupBy = db.prisma.seoRankCheck.groupBy.bind(db.prisma.seoRankCheck);
    const speedGroupBy = db.prisma.pageSpeedMeasure.groupBy.bind(db.prisma.pageSpeedMeasure);
    const alertGroupBy = db.prisma.seoAlert.groupBy.bind(db.prisma.seoAlert);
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
      (db.prisma.pageSpeedMeasure as { groupBy: unknown }).groupBy = (...args: unknown[]) => {
        calls++;
        return (speedGroupBy as (...a: unknown[]) => unknown)(...args);
      };
      (db.prisma.seoAlert as { groupBy: unknown }).groupBy = (...args: unknown[]) => {
        calls++;
        return (alertGroupBy as (...a: unknown[]) => unknown)(...args);
      };
      try {
        await dash.loadProjectsDashboard({ now: NOW, includeArchived: true });
      } finally {
        (db.prisma.seoRankCheck as { groupBy: unknown }).groupBy = groupBy;
        (db.prisma.pageSpeedMeasure as { groupBy: unknown }).groupBy = speedGroupBy;
        (db.prisma.seoAlert as { groupBy: unknown }).groupBy = alertGroupBy;
        readers.forEach((r, i) => ((r as { findMany: unknown }).findMany = originals[i]));
      }
      return calls;
    };

    const small = await addSite("Un", { gscProperty: "sc-domain:un.com", scopeValue: "small.com" });
    await addGsc(small.id, "2026-09-21", 5, 1);
    await addKeyword(small.id, "k0", [{ week: "2026-10-12", pos: 2 }]);
    await addSpeed(small.id, "small.com", { date: "2026-10-17", labScore: 80 });
    await addAudit(small.id, "2026-10-17T08:00:00Z", 80);
    const few = await counts();

    for (let i = 1; i < 30; i++) {
      const s = await addSite(`Site ${i}`, { gscProperty: `sc-domain:s${i}.com`, scopeValue: `s${i}.com` });
      await addGsc(s.id, "2026-09-21", 5, 1);
      await addKeyword(s.id, `k${i}`, [{ week: "2026-10-12", pos: (i % 10) + 1 }]);
      await addSpeed(s.id, `s${i}.com`, { date: "2026-10-17", labScore: 50 + i });
      await addAudit(s.id, "2026-10-17T08:00:00Z", 40 + i);
    }
    const many = await counts();
    expect(few).toBeLessThanOrEqual(16); // positions (8 au plus) + vitesse (3 : sites, regroupement, mesures) + santé (3 : réussis par requête à rang, en cours, échoués) + alertes ouvertes (1 : groupBy par site)
    expect(many).toBe(few);

    const d = await dash.loadProjectsDashboard({ now: NOW });
    expect(dash.countCards(d.groups)).toBe(30);
  });
});

describe("trafic des cartes : option alignTrafficToDataEnd (fin au dernier jour livré par Google)", () => {
  // NOW = 2026-10-20 12:00 UTC : fin théorique = 2026-10-18. 70 jours de 10 clics finissant à `lastDay` (aucun trou, comme l'import).
  const shift = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const seed = async (name: string, lastDay: string) => {
    const s = await addSite(name, { gscProperty: `sc-domain:${name.toLowerCase()}.com` });
    await addGsc(s.id, shift(lastDay, -69), 70, 10);
    return s;
  };
  const trafficOf = async (opts: { alignTrafficToDataEnd?: boolean }) =>
    new Map((await dash.loadProjectsDashboard({ now: NOW, ...opts })).groups.flatMap((g) => g.cards).map((c) => [c.name, c.traffic]));

  it("par défaut (écrans actuels) : comportement inchangé, un jour non livré donne une période partielle sans variation", async () => {
    await seed("Retard", "2026-10-17");
    const t = (await trafficOf({})).get("Retard");
    expect(t).toMatchObject({ state: "OK", clicks: 270, previousClicks: 280, change: null, isPartial: true, coverageDays: 27, startDate: "2026-09-21", endDate: "2026-10-18" });
  });

  it("option active, retard de 1 à 3 jours : 28 jours complets comparés aux 28 d'avant, aucune baisse fictive", async () => {
    for (const lag of [1, 2, 3]) await seed(`Retard${lag}`, shift("2026-10-18", -lag));
    const traffic = await trafficOf({ alignTrafficToDataEnd: true });
    for (const lag of [1, 2, 3]) {
      const end = shift("2026-10-18", -lag);
      expect(traffic.get(`Retard${lag}`)).toMatchObject({ state: "OK", clicks: 280, previousClicks: 280, change: 0, isPartial: false, previousCoverageDays: 28, startDate: shift(end, -27), endDate: end });
    }
  });

  it("option active : données à jour, arrêtées depuis 10 jours, absentes ou sans propriété = cartes IDENTIQUES au comportement par défaut", async () => {
    await seed("AJour", "2026-10-18");
    await seed("Arrete", "2026-10-08");
    await addSite("SansDonnee", { gscProperty: "sc-domain:sansdonnee.com" });
    await addSite("SansPropriete");
    const base = await trafficOf({});
    const aligned = await trafficOf({ alignTrafficToDataEnd: true });
    expect(aligned).toEqual(base);
    expect(base.get("AJour")).toMatchObject({ clicks: 280, change: 0 });
    // Collecte arrêtée : aucune variation calculée (pas de baisse conclue), la période reste la période théorique.
    expect(base.get("Arrete")).toMatchObject({ clicks: 180, change: null, isPartial: true, endDate: "2026-10-18" });
  });

  it("option active : une seule lecture de plus, quel que soit le nombre de sites", async () => {
    const groupBy = db.prisma.gscDay.groupBy.bind(db.prisma.gscDay);
    let calls = 0;
    (db.prisma.gscDay as { groupBy: unknown }).groupBy = (...args: unknown[]) => {
      calls++;
      return (groupBy as (...a: unknown[]) => unknown)(...args);
    };
    try {
      for (let i = 0; i < 12; i++) await seed(`S${i}`, shift("2026-10-18", -(i % 4)));
      await trafficOf({ alignTrafficToDataEnd: true });
      expect(calls).toBe(1);
      await trafficOf({});
      expect(calls).toBe(1);
    } finally {
      (db.prisma.gscDay as { groupBy: unknown }).groupBy = groupBy;
    }
  });
});

describe("santé des cartes", () => {
  it("NO_AUDIT sans audit, OK avec le dernier audit réussi et sa variation ; un échec n'efface pas le score", async () => {
    const none = await addSite("Aucun");
    const ok = await addSite("Mesure");
    await addAudit(ok.id, "2026-10-01T08:00:00Z", 60);
    await addAudit(ok.id, "2026-10-10T08:00:00Z", 75);
    await db.prisma.siteAudit.create({ data: { siteId: ok.id, status: "FAILED", trigger: "MANUAL", finishedAt: new Date("2026-10-15T08:00:00Z"), error: "Échec." } });
    const cards = (await dash.loadProjectsDashboard({ now: NOW })).groups.flatMap((g) => g.cards);
    expect(cards.find((c) => c.id === none.id)?.health).toEqual({ state: "NO_AUDIT" });
    expect(cards.find((c) => c.id === ok.id)?.health).toMatchObject({ state: "OK", score: 75, band: "bon", previousScore: 60, change: 15, running: false });
  });
});

describe("vitesse des cartes", () => {
  it("NO_DATA ou NO_KEY sans mesure, FAILED en échec, OK avec les indicateurs ; seule la dernière mesure de l'accueil sur mobile compte", async () => {
    const original = process.env.PAGESPEED_API_KEY;
    try {
      const none = await addSite("Aucune");
      const failed = await addSite("Echec");
      const ok = await addSite("Mesure");
      await addSpeed(failed.id, "echec.com", { date: "2026-10-10", labScore: 90 });
      await addSpeed(failed.id, "echec.com", { date: "2026-10-17", error: "Mesure impossible." });
      await addSpeed(ok.id, "mesure.com", { date: "2026-10-01", labScore: 40 });
      await addSpeed(ok.id, "mesure.com", { date: "2026-10-17", labScore: 87, cruxLcpMs: 2400, cruxScope: "ORIGINE" });
      await db.prisma.pageSpeedMeasure.create({ data: { siteId: ok.id, url: "https://mesure.com/", device: "DESKTOP", date: "2026-10-18", labScore: 10 } });
      await db.prisma.pageSpeedMeasure.create({ data: { siteId: ok.id, url: "https://mesure.com/autre", device: "MOBILE", date: "2026-10-18", labScore: 5 } });

      process.env.PAGESPEED_API_KEY = "cle-de-test";
      const withKey = (await dash.loadProjectsDashboard({ now: NOW })).groups.flatMap((g) => g.cards);
      const speedOf = (cards: typeof withKey, id: string) => cards.find((c) => c.id === id)?.speed;
      expect(speedOf(withKey, none.id)).toEqual({ state: "NO_DATA" });
      expect(speedOf(withKey, failed.id)).toEqual({ state: "FAILED", message: "Mesure impossible." });
      expect(speedOf(withKey, ok.id)).toMatchObject({ state: "OK", date: "2026-10-17", labScore: 87, lcpMs: 2400, scope: "ORIGINE" });

      delete process.env.PAGESPEED_API_KEY;
      const withoutKey = (await dash.loadProjectsDashboard({ now: NOW })).groups.flatMap((g) => g.cards);
      expect(speedOf(withoutKey, none.id)).toEqual({ state: "NO_KEY" });
      expect(speedOf(withoutKey, ok.id)).toMatchObject({ state: "OK" });
    } finally {
      if (original === undefined) delete process.env.PAGESPEED_API_KEY;
      else process.env.PAGESPEED_API_KEY = original;
    }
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
