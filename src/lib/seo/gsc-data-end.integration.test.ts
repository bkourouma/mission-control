import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dataEndNote, resolveDataPeriod } from "@/lib/seo/data-end";
import { GSC_LAG_DAYS, resolvePeriod, shiftDays } from "@/lib/seo/period";

/**
 * Fin de période ramenée au dernier jour importé, contre une VRAIE base SQLite temporaire (migrations réelles).
 * Aujourd'hui = 2026-12-05 ; fin théorique = aujourd'hui moins le retard de Google.
 */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-queries");

const TODAY = "2026-12-05";
const NOMINAL_END = shiftDays(TODAY, -GSC_LAG_DAYS);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gsc-end-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/gsc-queries");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function makeSite(id: string) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
}

type Day = { date: string; clicks: number; impressions: number; position?: number };
const addDays = (siteId: string, days: Day[]) =>
  db.prisma.gscDay.createMany({
    data: days.map((d) => ({ siteId, date: d.date, device: "ALL", clicks: d.clicks, impressions: d.impressions, ctr: d.impressions ? d.clicks / d.impressions : 0, position: d.position ?? 5 })),
  });

/** Un jour sur le dernier `count` jours finissant à `last` (clics = rang + 1, impressions = 10 × clics). */
function daysUpTo(last: string, count: number, skip: string[] = []): Day[] {
  const out: Day[] = [];
  for (let i = 0; i < count; i++) {
    const date = shiftDays(last, -i);
    if (skip.includes(date)) continue;
    const clicks = count - i;
    out.push({ date, clicks, impressions: clicks * 10 });
  }
  return out;
}

const resolve = (latest: string | null) => resolveDataPeriod({ key: "7d", compare: true, today: TODAY, lagDays: GSC_LAG_DAYS, latest });

describe("période ramenée au dernier jour importé", () => {
  it("données jusqu'à la veille de la fin théorique : la série s'arrête au dernier jour importé", async () => {
    await makeSite("late");
    const latest = shiftDays(NOMINAL_END, -1);
    const days = daysUpTo(latest, 40);
    await addDays("late", days);
    const bounds = await q.getGscBounds("late");
    expect(bounds.latest).toBe(latest);

    const { period, dataEnd } = resolve(bounds.latest);
    expect(dataEnd.capped).toBe(true);
    expect(period.current.to).toBe(latest);
    expect(period.days).toBe(7);
    // Période précédente adjacente et de même longueur.
    expect(period.previous).toEqual({ from: shiftDays(latest, -13), to: shiftDays(latest, -7) });

    const o = await q.getGscOverview("late", period);
    const pts = o.series.clicks.points;
    expect(pts).toHaveLength(7);
    expect(pts[pts.length - 1]!.date).toBe(latest);
    expect(pts.some((p) => p.date === NOMINAL_END)).toBe(false);
    expect(pts[pts.length - 1]!.value).toBeGreaterThan(0);
    expect(o.series.clicks.previous).toHaveLength(7);
    expect(o.series.clicks.previous!.every((p) => (p.value ?? 0) > 0)).toBe(true);

    const sum = (from: string, to: string, key: "clicks" | "impressions") => days.filter((d) => d.date >= from && d.date <= to).reduce((a, d) => a + d[key], 0);
    const cur = sum(period.current.from, period.current.to, "clicks");
    const prev = sum(period.previous!.from, period.previous!.to, "clicks");
    expect(o.totals.clicks.current).toBe(cur);
    expect(o.totals.clicks.previous).toBe(prev);
    expect(o.totals.clicks.change).toBeCloseTo((cur - prev) / prev);
    expect(o.totals.impressions.current).toBe(sum(period.current.from, period.current.to, "impressions"));

    const note = dataEndNote(dataEnd, "Google");
    expect(note).toContain("quelques jours de retard");
  });

  it("jour sans ligne au milieu de la période : point à 0, pas de trou", async () => {
    await makeSite("hole");
    const latest = shiftDays(NOMINAL_END, -1);
    const hole = shiftDays(latest, -3);
    await addDays("hole", daysUpTo(latest, 30, [hole]));
    const bounds = await q.getGscBounds("hole");
    const { period } = resolve(bounds.latest);
    const o = await q.getGscOverview("hole", period);
    const pts = o.series.clicks.points;
    expect(pts).toHaveLength(7);
    expect(pts.find((p) => p.date === hole)).toEqual({ date: hole, value: 0 });
    expect(o.series.impressions.points.find((p) => p.date === hole)?.value).toBe(0);
    expect(pts.map((p) => p.date)).toEqual(Array.from({ length: 7 }, (_, i) => shiftDays(latest, i - 6)));
  });

  it("non-régression : données jusqu'à la fin théorique, résultat identique à l'ancien calcul", async () => {
    await makeSite("fresh");
    await addDays("fresh", daysUpTo(NOMINAL_END, 30));
    const bounds = await q.getGscBounds("fresh");
    const { period, dataEnd } = resolve(bounds.latest);
    const legacy = resolvePeriod({ key: "7d", compare: true, today: TODAY, lagDays: GSC_LAG_DAYS });
    expect(dataEnd.capped).toBe(false);
    expect(dataEndNote(dataEnd)).toBeNull();
    expect(period).toEqual(legacy);
    const a = await q.getGscOverview("fresh", period);
    const b = await q.getGscOverview("fresh", legacy);
    expect(a).toEqual(b);
    expect(a.series.clicks.points[6]!.date).toBe(NOMINAL_END);
  });

  it("données anciennes (30 jours) : la série n'est pas vide et la phrase dit jusqu'à quand", async () => {
    await makeSite("old");
    const latest = shiftDays(TODAY, -30);
    await addDays("old", daysUpTo(latest, 40));
    const bounds = await q.getGscBounds("old");
    const { period, dataEnd } = resolve(bounds.latest);
    const o = await q.getGscOverview("old", period);
    expect(o.hasData).toBe(true);
    expect(period.current.to).toBe(latest);
    expect(o.series.clicks.points.some((p) => (p.value ?? 0) > 0)).toBe(true);
    expect(o.totals.clicks.current).toBeGreaterThan(0);
    expect(dataEndNote(dataEnd, "Google")).toContain("aucune donnée plus récente n'a été importée");
  });
});
