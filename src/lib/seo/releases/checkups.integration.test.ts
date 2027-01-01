import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReleaseResult } from "./types";

/** Vraie base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let checkups: typeof import("./checkups");
let view: typeof import("./view");

const DAY = 86_400_000;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-releases-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  checkups = await import("./checkups");
  view = await import("./view");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoReleaseActivation.deleteMany();
  await p.seoChartAnnotation.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

let n = 0;
const uid = () => `x${++n}`;

async function mkSite(over: { archivedAt?: Date } = {}) {
  const domain = `${uid()}.test`;
  return db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...over } });
}

async function mkKeyword(siteId: string, query: string, over: { page?: string; status?: "TRACKED" | "PROPOSED"; locationCode?: number } = {}) {
  return db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "d.test", query, status: "TRACKED", ...over } });
}

let week = 0;
async function mkCheck(keywordId: string, siteId: string, at: Date, over: { device?: string; position?: number | null; url?: string | null; status?: string; locationCode?: number; languageCode?: string; depthRead?: number | null } = {}) {
  return db.prisma.seoRankCheck.create({
    data: { keywordId, siteId, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: `w${++week}`, checkedAt: at, position: 5, results: '[[1,"secret-results.test"]]', ...over },
  });
}

async function mkAnnotation(siteId: string, numero: number, mergedAt: Date, pages: string[], pagesProbables: string[] = [], depot = "Acme/Site") {
  return db.prisma.seoChartAnnotation.create({
    data: {
      siteId, date: mergedAt.toISOString().slice(0, 10), type: "deploy", source: "autopilot", label: `PR n°${numero} : Nouvelle page`,
      url: `https://github.com/${depot}/pull/${numero}`, ref: `pr:${depot}#${numero}`,
      detail: JSON.stringify({ pr: numero, depot, mergedAt: mergedAt.toISOString(), pages, pagesProbables }),
    },
  });
}

const activate = (at: Date) => db.prisma.seoReleaseActivation.create({ data: { id: "default", activatedAt: at } });

// Fuseau à heure d'été : la mise en ligne du 27 mars 2027 est suivie d'un changement d'heure à Paris.
process.env.TZ = "Europe/Paris";
const RELEASED = new Date("2027-03-27T23:30:00Z");
const at = (days: number) => new Date(RELEASED.getTime() + days * DAY);
const tick = (days: number) => checkups.runReleaseCheckupsTick(at(days));
const only = () => db.prisma.seoReleaseCheckup.findFirstOrThrow();

/** Deux mots-clés avec une référence desktop et mobile. */
async function setup() {
  await activate(at(-1));
  const site = await mkSite();
  const kws = [await mkKeyword(site.id, "a", { page: "/a" }), await mkKeyword(site.id, "b", { page: "/a" })];
  for (const k of kws) for (const device of ["desktop", "mobile"]) await mkCheck(k.id, site.id, at(-3), { device, position: 12 });
  await mkAnnotation(site.id, 1, RELEASED, ["/a"]);
  expect((await tick(0.01)).created).toBe(1);
  return { site, a: kws[0], b: kws[1] };
}

const checkAll = async (siteId: string, ids: string[], days: number) => {
  for (const id of ids) for (const device of ["desktop", "mobile"]) await mkCheck(id, siteId, at(days), { device, position: 3 });
};

describe("échéances J+7 et J+28", () => {
  it("évalue à J+7 puis J+28, en UTC malgré le changement d'heure, une seule fois", async () => {
    const { site, a, b } = await setup();
    const row = await only();
    expect(row.due7At.toISOString()).toBe("2027-04-03T23:30:00.000Z");
    expect(row.due28At.toISOString()).toBe("2027-04-24T23:30:00.000Z");
    await checkAll(site.id, [a.id, b.id], 6.99); // avant l'échéance : ne compte pas
    expect((await tick(6.999)).evaluated).toBe(0);
    await checkAll(site.id, [a.id, b.id], 7);
    const two = await Promise.all([tick(7), tick(7)]);
    expect(two[0].evaluated + two[1].evaluated).toBe(1);
    const done = await only();
    expect(done.status7).toBe("DONE");
    expect(done.status28).toBe("PENDING");
    expect((JSON.parse(done.result7!) as ReleaseResult).entries[0].after).toMatchObject({ checkedAt: at(7).toISOString(), position: 3 });
    await checkAll(site.id, [a.id, b.id], 29);
    expect((await tick(29)).evaluated).toBe(1);
    expect((await only()).status28).toBe("DONE");
    expect((await only()).result7).toBe(done.result7);

    const [v] = await view.loadReleaseCheckups(site.id);
    expect(v.rows).toHaveLength(4);
    expect(v.rows[0]).toMatchObject({ before: { position: 12 }, after: { 7: { position: 3 }, 28: { position: 3 } }, removed: false });
    expect(v.horizons[7].status).toBe("DONE");
    expect([...v.refreshableKeywordIds].sort()).toEqual([a.id, b.id].sort());
  });

  it("relevé partiel : attend, puis conclut DONE avec les paires disponibles ; autre lieu, langue ou ERREUR ignorés", async () => {
    const { site, a, b } = await setup();
    await checkAll(site.id, [a.id], 8);
    await mkCheck(b.id, site.id, at(8), { locationCode: 2250 });
    await mkCheck(b.id, site.id, at(8.1), { languageCode: "en" });
    await mkCheck(b.id, site.id, at(8.2), { status: "ERREUR" });
    expect((await tick(10)).evaluated).toBe(0);
    expect((await only()).status7).toBe("PENDING");
    expect((await tick(15)).evaluated).toBe(1);
    const row = await only();
    expect(row.status7).toBe("DONE");
    const entries = (JSON.parse(row.result7!) as ReleaseResult).entries;
    expect(entries.filter((e) => e.keywordId === b.id).map((e) => e.after)).toEqual([null, null]);
  });

  it("aucun relevé après le délai : INSUFFICIENT (un relevé trop tardif ne compte pas)", async () => {
    const { site, a } = await setup();
    await mkCheck(a.id, site.id, at(20));
    await tick(25);
    expect((await only()).status7).toBe("INSUFFICIENT");
  });

  it("aucune référence exploitable : INSUFFICIENT dès l'échéance", async () => {
    await activate(at(-1));
    const site = await mkSite();
    await mkKeyword(site.id, "a", { page: "/a" });
    await mkAnnotation(site.id, 1, RELEASED, ["/a"]);
    await tick(0.01);
    await tick(7);
    expect((await only()).status7).toBe("INSUFFICIENT");
    expect(await view.loadReleaseCheckups(site.id)).toHaveLength(1);
  });

  it("mot-clé supprimé ou plus suivi : marqué retiré, ne bloque pas l'attente", async () => {
    const { site, a, b } = await setup();
    await checkAll(site.id, [a.id], 7);
    await db.prisma.seoKeyword.delete({ where: { id: b.id } });
    expect(await tick(7.1)).toEqual({ created: 0, evaluated: 1, errors: 0 });
    const row = await only();
    expect(row.status7).toBe("DONE");
    expect((JSON.parse(row.result7!) as ReleaseResult).entries.filter((e) => e.removed)).toHaveLength(2);
    await db.prisma.seoKeyword.update({ where: { id: a.id }, data: { status: "REJECTED" } });
    const [v] = await view.loadReleaseCheckups(site.id);
    expect(v.refreshableKeywordIds).toEqual([]);
    expect(v.rows.every((r) => r.removed)).toBe(true);
    expect(v.rows.filter((r) => r.keywordId === b.id)).toHaveLength(2);
  });

  it("Search Console : fenêtres de N jours autour du jour de mise en ligne, pages concernées seulement", async () => {
    const { site, a, b } = await setup();
    const gsc = (date: string, page: string, clicks: number, impressions: number, positionSum: number) =>
      db.prisma.gscPageDay.create({ data: { siteId: site.id, date, page, clicks, impressions, positionSum } });
    await gsc("2027-03-19", "https://d.test/a", 100, 100, 100); // avant la fenêtre
    await gsc("2027-03-20", "https://d.test/a", 1, 10, 100);
    await gsc("2027-03-26", "https://www.d.test/A/", 2, 30, 60);
    await gsc("2027-03-27", "https://d.test/a", 50, 50, 50); // jour de mise en ligne, exclu
    await gsc("2027-03-28", "https://d.test/a", 5, 20, 40);
    await gsc("2027-03-28", "https://d.test/autre", 70, 70, 70);
    await gsc("2027-04-03", "https://d.test/autre", 0, 0, 0); // Search Console importé jusqu'au bout de la fenêtre
    await checkAll(site.id, [a.id, b.id], 7);
    await tick(7);
    const result = JSON.parse((await only()).result7!) as ReleaseResult;
    expect(result.gsc).toEqual({
      before: { from: "2027-03-20", to: "2027-03-26", daysWithData: 2, clicks: 3, impressions: 40, position: 4 },
      after: { from: "2027-03-28", to: "2027-04-03", daysWithData: 1, clicks: 5, impressions: 20, position: 2 },
    });
  });

  it("Search Console en retard : deux fenêtres de même durée, jusqu'au dernier jour importé", async () => {
    const { site, a, b } = await setup();
    for (const [date, clicks] of [["2027-03-25", 9], ["2027-03-26", 2], ["2027-03-28", 5]] as const) {
      await db.prisma.gscPageDay.create({ data: { siteId: site.id, date, page: "https://d.test/a", clicks, impressions: 10, positionSum: 30 } });
    }
    await checkAll(site.id, [a.id, b.id], 7);
    await tick(7);
    const result = JSON.parse((await only()).result7!) as ReleaseResult;
    expect(result.gsc?.before).toMatchObject({ from: "2027-03-26", to: "2027-03-26", clicks: 2 });
    expect(result.gsc?.after).toMatchObject({ from: "2027-03-28", to: "2027-03-28", clicks: 5 });
  });

  it("Search Console sans aucun jour postérieur à la mise en ligne : pas de comparaison", async () => {
    const { site, a, b } = await setup();
    await db.prisma.gscPageDay.create({ data: { siteId: site.id, date: "2027-03-26", page: "https://d.test/a", clicks: 2, impressions: 10, positionSum: 30 } });
    await checkAll(site.id, [a.id, b.id], 7);
    await tick(7);
    expect((JSON.parse((await only()).result7!) as ReleaseResult).gsc).toBeNull();
  });

  it("site archivé : plus évalué ; site supprimé : références emportées", async () => {
    const { site } = await setup();
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: at(1) } });
    expect((await tick(30)).evaluated).toBe(0);
    expect((await only()).status7).toBe("PENDING");
    await db.prisma.site.delete({ where: { id: site.id } });
    expect(await db.prisma.seoReleaseCheckup.count()).toBe(0);
    expect(await view.loadReleaseCheckups(site.id)).toEqual([]);
  });

  it("une ligne illisible est comptée en erreur sans arrêter le passage", async () => {
    await setup();
    await db.prisma.seoReleaseCheckup.updateMany({ data: { baseline: "{" } });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await tick(7)).toEqual({ created: 0, evaluated: 0, errors: 1 });
    spy.mockRestore();
  });
});

describe("pages de résultats tronquées : ni hausse ni baisse", () => {
  /** Page lue jusqu'au rang 18 sans le site : la position n'est pas mesurée. */
  const truncated = { position: null, depthRead: 18 } as const;
  const conclusion = async () => {
    const row = await only();
    const { releaseSummary } = await import("./reminders");
    return { row, text: releaseSummary(row.status7, row.baseline, row.result7) };
  };

  async function release(reference: Parameters<typeof mkCheck>[3]) {
    await activate(at(-1));
    const site = await mkSite();
    const kw = await mkKeyword(site.id, "a", { page: "/a" });
    for (const device of ["desktop", "mobile"]) await mkCheck(kw.id, site.id, at(-3), { device, ...reference });
    await mkAnnotation(site.id, 1, RELEASED, ["/a"]);
    expect((await tick(0.01)).created).toBe(1);
    return { site, kw };
  }

  it("référence tronquée : aucun point de référence, données insuffisantes", async () => {
    const { site, kw } = await release(truncated);
    await checkAll(site.id, [kw.id], 7);
    await tick(7);
    const { row, text } = await conclusion();
    expect((JSON.parse(row.baseline) as { entries: { point: unknown }[] }).entries.map((e) => e.point)).toEqual([null, null]);
    expect(row.status7).toBe("INSUFFICIENT");
    expect(text).toContain("Données insuffisantes");
    expect(text).not.toMatch(/hausse|baisse/);
  });

  it("point J+7 tronqué : attendu jusqu'au bout du délai, puis données insuffisantes", async () => {
    const { site, kw } = await release({ position: 12 });
    for (const device of ["desktop", "mobile"]) await mkCheck(kw.id, site.id, at(7), { device, ...truncated });
    expect((await tick(7.1)).evaluated).toBe(0);
    await tick(15.1);
    const { row, text } = await conclusion();
    expect(row.status7).toBe("INSUFFICIENT");
    expect((JSON.parse(row.result7!) as ReleaseResult).entries.map((e) => e.after)).toEqual([null, null]);
    expect(text).toContain("Données insuffisantes");
    expect(text).not.toMatch(/hausse|baisse/);
  });
});
