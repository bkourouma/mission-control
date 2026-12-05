import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Sites dont les courbes de clic sont à recalculer, contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let due: typeof import("@/lib/seo/rank-ctr-due");

const NOW = new Date("2026-12-05T12:00:00Z");
const DAY_MS = 86_400_000;
const DEVICES = ["all", "desktop", "mobile"];
const POINTS = JSON.stringify(Array.from({ length: 20 }, () => 0.05));

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-ctr-due-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  due = await import("@/lib/seo/rank-ctr-due");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoCtrCurve.deleteMany();
  await db.prisma.site.deleteMany();
});

async function site(name: string, domain: string, archived = false) {
  return (await db.prisma.site.create({ data: { name, domain, scopeValue: domain, archivedAt: archived ? NOW : null } })).id;
}
async function curves(siteId: string, ageDays: number[]) {
  // une entrée par appareil ; ageDays[i] = âge de la courbe de l'appareil i
  for (const [i, device] of DEVICES.entries()) {
    await db.prisma.seoCtrCurve.create({ data: { siteId, device, points: POINTS, sampleImpressions: 0, computedAt: new Date(NOW.getTime() - ageDays[i] * DAY_MS) } });
  }
}

describe("listSitesDueForCtrRecompute / recomputeDueCtrCurves", () => {
  it("ne liste que les sites sans courbe ou avec une courbe de plus de 7 jours, hors archivés", async () => {
    const fresh = await site("Frais", "fresh.test");
    const old = await site("Ancien", "old.test");
    const none = await site("Sans", "none.test");
    const archived = await site("Archive", "archived.test", true);
    await curves(fresh, [2, 2, 2]);
    await curves(old, [2, 10, 2]);
    void archived;

    expect((await due.listSitesDueForCtrRecompute(NOW)).sort()).toEqual([old, none].sort());

    const r = await due.recomputeDueCtrCurves(NOW);
    expect(r).toMatchObject({ sites: 2, skipped: 0, failed: 0 });

    // le site à jour n'a pas été touché
    const freshRows = await db.prisma.seoCtrCurve.findMany({ where: { siteId: fresh } });
    expect(freshRows.every((c) => c.computedAt.getTime() === NOW.getTime() - 2 * DAY_MS)).toBe(true);
    // les deux dus ont désormais trois courbes toutes à NOW (sans donnée Search Console : courbe standard enregistrée quand même)
    for (const id of [old, none]) {
      const rows = await db.prisma.seoCtrCurve.findMany({ where: { siteId: id } });
      expect(rows).toHaveLength(3);
      expect(rows.every((c) => c.computedAt.getTime() === NOW.getTime())).toBe(true);
    }
    expect(await db.prisma.seoCtrCurve.count({ where: { siteId: archived } })).toBe(0);

    // « redémarrage » du worker juste après : plus rien à faire
    expect(await due.listSitesDueForCtrRecompute(NOW)).toEqual([]);
    expect(await due.recomputeDueCtrCurves(NOW)).toEqual({ sites: 0, calibrated: 0, skipped: 0, failed: 0 });
  });
});
