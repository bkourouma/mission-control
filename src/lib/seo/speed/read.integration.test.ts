import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Lecture des mesures PageSpeed contre une VRAIE base SQLite temporaire (lignes créées à la main). */

let dir: string;
let db: typeof import("@/lib/db");
let read: typeof import("./read");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-speedread-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  read = await import("./read");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.pageSpeedMeasure.deleteMany();
  await db.prisma.site.deleteMany();
});

const HOME = "https://exemple.com/";
const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
type Row = {
  url?: string;
  device?: "MOBILE" | "DESKTOP";
  date: string;
  labScore?: number | null;
  labLcpMs?: number | null;
  cruxLcpMs?: number | null;
  cruxInpMs?: number | null;
  cruxCls?: number | null;
  cruxScope?: string | null;
  error?: string | null;
  recommendations?: string;
  fetchedAt?: Date;
};
const mk = (siteId: string, r: Row) =>
  db.prisma.pageSpeedMeasure.create({ data: { siteId, url: r.url ?? HOME, device: r.device ?? "MOBILE", ...r } as Parameters<typeof db.prisma.pageSpeedMeasure.create>[0]["data"] });

describe("getSpeedSummary", () => {
  it("site inconnu : null", async () => {
    expect(await read.getSpeedSummary("inconnu")).toBeNull();
  });

  it("dernière mesure par page et appareil (même en échec), accueil séparé, autres pages triées", async () => {
    const site = await mkSite();
    await mk(site.id, { date: "2026-10-01", labScore: 40 });
    await mk(site.id, { date: "2026-10-05", labScore: 95 });
    await mk(site.id, { device: "DESKTOP", date: "2026-10-05", labScore: 99 });
    await mk(site.id, { url: "https://exemple.com/z", date: "2026-10-05", labScore: 60 });
    await mk(site.id, { url: "https://exemple.com/a", date: "2026-10-03", labScore: 80 });
    await mk(site.id, { url: "https://exemple.com/a", date: "2026-10-06", error: "Mesure échouée." });
    const s = await read.getSpeedSummary(site.id);
    expect(s).not.toBeNull();
    expect(s!.overview.home.mobile?.lab?.score).toBe(95);
    expect(s!.overview.home.desktop?.lab?.score).toBe(99);
    expect(s!.overview.pages.map((p) => p.url)).toEqual(["https://exemple.com/a", "https://exemple.com/z"]);
    expect(s!.overview.pages[0].error).toBe("Mesure échouée.");
    expect(s!.overview.pages[0].recommendations).toEqual([]);
    expect(s!.running).toBe(false);
    expect(s!.keyState).toHaveProperty("configured");
    expect(s!.perPage[0]).toMatchObject({ url: HOME, isHome: true });
  });

  it("répartition, part de bonnes pages et moyenne par appareil ; date de dernière mesure", async () => {
    const site = await mkSite();
    const fetchedAt = new Date("2026-10-07T08:30:00.000Z");
    const older = new Date("2026-10-05T08:00:00.000Z");
    await mk(site.id, { date: "2026-10-05", labScore: 95, fetchedAt: older }); // bon (labo)
    await mk(site.id, { url: "https://exemple.com/b", date: "2026-10-05", cruxLcpMs: 5000, cruxScope: "URL", labScore: 99, fetchedAt: older }); // mauvais (CrUX)
    await mk(site.id, { url: "https://exemple.com/c", date: "2026-10-05", labScore: 70, fetchedAt }); // à améliorer
    await mk(site.id, { url: "https://exemple.com/d", date: "2026-10-05", error: "Échec.", fetchedAt: older }); // inconnu
    const s = (await read.getSpeedSummary(site.id))!;
    expect(s.devices.MOBILE.measuredPages).toBe(4);
    expect(s.devices.MOBILE.distribution).toEqual({ good: 1, needsImprovement: 1, poor: 1, unknown: 1 });
    expect(s.devices.MOBILE.goodShare).toBeCloseTo(1 / 3);
    expect(s.devices.MOBILE.averageLabScore).toBe(88);
    expect(s.devices.DESKTOP).toMatchObject({ measuredPages: 0, goodShare: null, averageLabScore: null });
    expect(s.lastMeasuredAt).toBe(fetchedAt.toISOString());
    const b = s.perPage.find((p) => p.url.endsWith("/b"))!;
    expect(b).toMatchObject({ rating: "poor", ratingSource: "crux", labRating: "good", cruxScope: "URL" });
    expect(s.perPage.find((p) => p.url === HOME)).toMatchObject({ rating: "good", ratingSource: "lab", cruxScope: null });
  });

  it("site jamais mesuré : synthèse vide", async () => {
    const site = await mkSite();
    const s = (await read.getSpeedSummary(site.id))!;
    expect(s.overview).toEqual({ home: { mobile: null, desktop: null }, pages: [] });
    expect(s.lastMeasuredAt).toBeNull();
    expect(s.devices.MOBILE.distribution).toEqual({ good: 0, needsImprovement: 0, poor: 0, unknown: 0 });
  });

  it("n'expose jamais la clé PageSpeed", async () => {
    const secret = "AIzaSy-SECRET-TEST-KEY-123";
    const previous = process.env.PAGESPEED_API_KEY;
    process.env.PAGESPEED_API_KEY = secret;
    try {
      const site = await mkSite();
      await mk(site.id, { date: "2026-10-05", labScore: 95 });
      const s = await read.getSpeedSummary(site.id);
      expect(s!.keyState.configured).toBe(true);
      expect(JSON.stringify(s)).not.toContain(secret);
      expect(JSON.stringify(await read.getHomeSpeedCompact(site.id))).not.toContain(secret);
    } finally {
      if (previous === undefined) delete process.env.PAGESPEED_API_KEY;
      else process.env.PAGESPEED_API_KEY = previous;
    }
  });
});

describe("getSpeedHistory", () => {
  it("points chronologiques par appareil, bornés par le nombre de jours", async () => {
    const site = await mkSite();
    await mk(site.id, { date: "2026-10-03", labScore: 70, cruxLcpMs: 3000 });
    await mk(site.id, { date: "2026-10-01", labScore: 60 });
    await mk(site.id, { date: "2026-06-01", labScore: 10 });
    await mk(site.id, { device: "DESKTOP", date: "2026-10-02", labScore: 90 });
    await mk(site.id, { url: "https://exemple.com/autre", date: "2026-10-02", labScore: 1 });
    const now = new Date("2026-10-10T00:00:00Z");
    const h = await read.getSpeedHistory(site.id, HOME, { now });
    expect(h.MOBILE?.map((p) => p.date)).toEqual(["2026-10-01", "2026-10-03"]);
    expect(h.MOBILE?.[1]).toMatchObject({ labScore: 70, cruxLcpMs: 3000, error: null });
    expect(h.DESKTOP?.map((p) => p.labScore)).toEqual([90]);
    const long = await read.getSpeedHistory(site.id, HOME, { now, days: 365 });
    expect(long.MOBILE?.map((p) => p.date)).toEqual(["2026-06-01", "2026-10-01", "2026-10-03"]);
    const one = await read.getSpeedHistory(site.id, HOME, { now, device: "DESKTOP" });
    expect(Object.keys(one)).toEqual(["DESKTOP"]);
  });

  it("URL sans correspondance exacte ou invalide : historique vide", async () => {
    const site = await mkSite();
    await mk(site.id, { date: "2026-10-03", labScore: 70 });
    const now = new Date("2026-10-10T00:00:00Z");
    expect(await read.getSpeedHistory(site.id, "https://exemple.com/inconnue", { now })).toEqual({ MOBILE: [], DESKTOP: [] });
    expect(await read.getSpeedHistory(site.id, "pas une url", { now })).toEqual({ MOBILE: [], DESKTOP: [] });
  });
});

describe("getSpeedDetail", () => {
  it("mesure du jour demandé, sinon la plus récente ; null si aucune", async () => {
    const site = await mkSite();
    const recs = JSON.stringify([{ id: "uses-text-compression", title: "Activez la compression", description: "d", estimatedGain: { ms: 300, bytes: null } }]);
    await mk(site.id, { date: "2026-10-01", labScore: 60, recommendations: recs });
    await mk(site.id, { date: "2026-10-05", labScore: 80 });
    expect((await read.getSpeedDetail(site.id, HOME, "MOBILE", "2026-10-01"))?.lab?.score).toBe(60);
    expect((await read.getSpeedDetail(site.id, HOME, "MOBILE", "2026-10-01"))?.recommendations[0].title).toBe("Activez la compression");
    expect((await read.getSpeedDetail(site.id, HOME, "MOBILE"))?.date).toBe("2026-10-05");
    expect((await read.getSpeedDetail(site.id, HOME, "MOBILE", "2026-09-01"))?.date).toBe("2026-10-05");
    expect(await read.getSpeedDetail(site.id, HOME, "DESKTOP")).toBeNull();
    expect(await read.getSpeedDetail(site.id, "pas une url", "MOBILE")).toBeNull();
  });
});

describe("getHomeSpeedCompact(Batch)", () => {
  it("accueil mobile de chaque site en une lecture ; jamais mesuré ou inconnu : null", async () => {
    const a = await mkSite("exemple.com");
    const b = await mkSite("autre.org");
    const vide = await mkSite("vide.net");
    await mk(a.id, { date: "2026-10-01", labScore: 50 });
    await mk(a.id, { date: "2026-10-05", cruxLcpMs: 2000, cruxInpMs: 250, cruxCls: 0.05, cruxScope: "ORIGINE", labScore: 88 });
    await mk(a.id, { device: "DESKTOP", date: "2026-10-06", labScore: 99 });
    await mk(a.id, { url: "https://exemple.com/page", date: "2026-10-06", labScore: 10 });
    await mk(b.id, { url: "https://autre.org/", date: "2026-10-04", labScore: 95 });
    const out = await read.getHomeSpeedCompactBatch([a.id, b.id, vide.id, "inconnu", a.id]);
    expect(Object.keys(out).sort()).toEqual([a.id, b.id, vide.id, "inconnu"].sort());
    expect(out[a.id]).toEqual({
      siteId: a.id,
      date: "2026-10-05",
      lcpMs: 2000,
      inpMs: 250,
      cls: 0.05,
      scope: "ORIGINE",
      labScore: 88,
      rating: "needs-improvement",
      ratingSource: "crux",
      error: null,
    });
    expect(out[b.id]).toMatchObject({ date: "2026-10-04", labScore: 95, rating: "good", ratingSource: "lab", scope: null });
    expect(out[vide.id]).toBeNull();
    expect(out.inconnu).toBeNull();
    expect(await read.getHomeSpeedCompact(vide.id)).toBeNull();
    expect((await read.getHomeSpeedCompact(a.id))?.date).toBe("2026-10-05");
    expect(await read.getHomeSpeedCompactBatch([])).toEqual({});
  });
});
