import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ctrAt, ctrFromCurve, standardCurvePoints } from "@/lib/seo/rank-ctr";
import type { DataBlock } from "../types";

/**
 * Cohérence écrans Positions / rapport / Concurrents : même jeu de données (base SQLite temporaire, migrations réelles) avec une
 * courbe de taux de clic CALIBRÉE différente de la standard => même visibilité et même trafic estimé partout.
 * Sur l'ancien code (courbe standard dans le rapport), la visibilité du rapport différait de celle de l'écran.
 */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/rank-queries");
let ranks: typeof import("./ranks");
let comp: typeof import("@/lib/seo/competitors-rank");

const NOW = new Date("2026-09-28T09:00:00Z");
const SITE = "coh";
// Courbe calibrée volontairement éloignée de la standard ET non proportionnelle (plafonnée à 5 % : courbe encore décroissante, comme l'exige l'enregistrement) :
// la part de voix, invariante par échelle, change aussi.
const CALIBRATED = standardCurvePoints().map((p) => Math.min(p, 0.05));
const VOLUMES: Record<string, number> = { k1: 1000, k2: 400, k3: 100 };
const POSITIONS: Record<string, number | null> = { k1: 1, k2: 14, k3: null };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-coh-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/rank-queries");
  ranks = await import("./ranks");
  comp = await import("@/lib/seo/competitors-rank");
  await db.prisma.site.create({ data: { id: SITE, name: SITE, domain: `${SITE}.com`, scopeValue: `${SITE}.com`, country: "ci", language: "fr" } });
  for (const k of Object.keys(VOLUMES)) {
    await db.prisma.seoKeyword.create({ data: { id: `${SITE}-${k}`, siteId: SITE, seoSiteId: SITE, siteDomain: `${SITE}.com`, query: k, status: "TRACKED" } });
    await db.prisma.seoKeywordMetric.create({ data: { query: k, locationCode: 2384, languageCode: "fr", volume: VOLUMES[k] } });
    for (const week of ["2026-09-14", "2026-09-21"]) {
      const position = POSITIONS[k];
      await db.prisma.seoRankCheck.create({
        data: { siteId: SITE, keywordId: `${SITE}-${k}`, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: week, position, url: position === null ? null : `https://${SITE}.com/${k}`, results: JSON.stringify([[1, "rival.com"]]) },
      });
    }
  }
  await db.prisma.siteCompetitor.create({ data: { siteId: SITE, domain: "rival.com" } });
  // computedAt = maintenant : récent pour l'horloge réelle (loadComparison) comme pour le NOW simulé (un calcul futur reste « récent »).
  // Les trois appareils doivent être enregistrés et récents, sinon la lecture recalcule (et retombe sur la courbe standard sans données).
  for (const device of ["all", "desktop", "mobile"]) {
    await db.prisma.seoCtrCurve.create({ data: { siteId: SITE, device, points: JSON.stringify(CALIBRATED), sampleImpressions: 5000, computedAt: new Date() } });
  }
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("cohérence écran Positions / rapport / Concurrents", () => {
  it("la courbe calibrée du test diffère bien de la standard", () => {
    expect(ctrFromCurve(CALIBRATED)(1)).not.toBeCloseTo(ctrAt(1), 3);
  });

  it("écran Concurrents (site) et part de voix du rapport utilisent la courbe calibrée", async () => {
    const ctr = ctrFromCurve(CALIBRATED);
    const ctx = await q.loadRankContext(SITE, {}, NOW);
    if (!ctx) throw new Error("contexte");
    const screen = await q.loadLandscapeView(ctx);
    const cmp = await (await import("@/lib/seo/competitors-data")).loadComparison(SITE, { device: "mobile", weeks: 2 });
    const site = cmp.rows.find((r) => r.isSite)?.current;
    expect(site?.visibilityPct).toBeCloseTo(screen.visibility.value as number, 1);
    expect(site?.estimatedTraffic).toBe(screen.estimatedTraffic.value);

    // Part de voix attendue : le concurrent est 1er partout, le site aux positions 1, 14, non classé ; poids = volumes.
    const own = 1000 * ctr(1) + 400 * ctr(14) + 100 * ctr(null);
    const rival = 1500 * ctr(1);
    const expected = Math.round((own / (own + rival)) * 1000) / 1000;
    const block = { id: "b2", source: "competitors", period: "report", type: "metric", measure: "share_of_voice", compare: false } as unknown as DataBlock;
    const resolve = (await import("./competitors")).resolveCompetitorsBlock;
    const report = await resolve(block, { siteId: SITE, period: { start: "2026-09-14", end: "2026-09-27" }, now: NOW });
    if (report.type !== "metric") throw new Error("type");
    expect(report.value).toBeCloseTo(expected, 2);
    const std = (x: number | null) => ctrAt(x);
    const stdOwn = 1000 * std(1) + 400 * std(14);
    expect(Math.abs(report.value! - stdOwn / (stdOwn + 1500 * std(1)))).toBeGreaterThan(0.01);
  });

  it("visibilité du rapport = visibilité de l'écran ; trafic estimé de l'écran et de Concurrents (site) égaux", async () => {
    const ctx = await q.loadRankContext(SITE, {}, NOW);
    if (!ctx) throw new Error("contexte");
    const screen = await q.loadLandscapeView(ctx);
    const screenVisibilityPct = screen.visibility.value;
    const screenTraffic = screen.estimatedTraffic.value;
    expect(screenVisibilityPct).not.toBeNull();
    expect(screenTraffic).not.toBeNull();

    const block = { id: "b1", source: "ranks", period: "report", type: "metric", measure: "visibility", compare: false } as unknown as DataBlock;
    const report = await ranks.resolveRanksBlock(block, { siteId: SITE, period: { start: "2026-09-14", end: "2026-09-27" }, now: NOW });
    if (report.type !== "metric") throw new Error("type");
    // Le rapport exprime la visibilité en fraction 0..1 (au dixième de point), l'écran en %.
    expect(report.value).toBeCloseTo((screenVisibilityPct as number) / 100, 3);

    // Concurrents, pour le site lui-même : mêmes relevés, même courbe calibrée.
    const ctr = ctrFromCurve(CALIBRATED);
    const checks = Object.keys(VOLUMES).map((k) => ({ keywordId: `${SITE}-${k}`, query: k, volume: VOLUMES[k], position: POSITIONS[k] })) as unknown as Parameters<typeof comp.computeDomainMetrics>[0];
    const m = comp.computeDomainMetrics(checks, comp.computeWeights(checks), (c) => (c as unknown as { position: number | null }).position, ctr);
    expect(m.visibilityPct).toBeCloseTo(screenVisibilityPct as number, 1);
    expect(m.estimatedTraffic).toBe(screenTraffic);
    // Garde-fou : la courbe standard donnerait un autre chiffre.
    const standard = comp.computeDomainMetrics(checks, comp.computeWeights(checks), (c) => (c as unknown as { position: number | null }).position);
    expect(standard.estimatedTraffic).not.toBe(screenTraffic);
  });
});
