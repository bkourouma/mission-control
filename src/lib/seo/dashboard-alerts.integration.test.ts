import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Alertes ouvertes contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let alerts: typeof import("@/lib/seo/dashboard-alerts");
let db: typeof import("@/lib/db");
let siteA: string;
let siteB: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-dash-alerts-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  alerts = await import("@/lib/seo/dashboard-alerts");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let n = 0;
const make = (siteId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoAlert.create({ data: { siteId, kind: "traffic_drop", dedupKey: `k${++n}`, subject: "s", title: `Alerte ${n}`, ...over } as never });

beforeEach(async () => {
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.site.deleteMany();
  siteA = (await db.prisma.site.create({ data: { name: "A", domain: "a.test", scopeValue: "a.test" } as never })).id;
  siteB = (await db.prisma.site.create({ data: { name: "B", domain: "b.test", scopeValue: "b.test" } as never })).id;
});

describe("loadOpenAlertsBlock", () => {
  it("site sans alerte : bloc vide", async () => {
    expect(await alerts.loadOpenAlertsBlock(siteA)).toEqual({ count: 0, items: [] });
  });

  it("ne compte que les alertes OPEN du site, 5 plus récentes d'abord", async () => {
    for (let i = 1; i <= 7; i++) await make(siteA, { lastSeenAt: new Date(`2026-10-0${i}T10:00:00Z`) });
    await make(siteA, { status: "SEEN" });
    await make(siteA, { status: "RESOLVED" });
    await make(siteB, { title: "Autre site" });
    const block = await alerts.loadOpenAlertsBlock(siteA);
    expect(block.count).toBe(7);
    expect(block.items).toHaveLength(5);
    expect(block.items.map((i) => i.lastSeenAt.slice(0, 10))).toEqual(["2026-10-07", "2026-10-06", "2026-10-05", "2026-10-04", "2026-10-03"]);
    expect(block.items.some((i) => i.title === "Autre site")).toBe(false);
  });

  it("type et gravité inconnus : repli sûr sans exception", async () => {
    await make(siteA, { kind: "futur", severity: "grave" });
    const block = await alerts.loadOpenAlertsBlock(siteA);
    expect(block.items[0]).toMatchObject({ kind: "custom", severity: "warning" });
  });
});

describe("loadOpenAlertCounts", () => {
  it("compte par site, 0 par défaut, ids dédoublonnés", async () => {
    await make(siteA);
    await make(siteA);
    await make(siteA, { status: "SEEN" });
    await make(siteB, { status: "RESOLVED" });
    const map = await alerts.loadOpenAlertCounts([siteA, siteB, siteA, "absent"]);
    expect(map.size).toBe(3);
    expect(map.get(siteA)).toBe(2);
    expect(map.get(siteB)).toBe(0);
    expect(map.get("absent")).toBe(0);
  });
  it("liste vide : carte vide", async () => {
    expect((await alerts.loadOpenAlertCounts([])).size).toBe(0);
  });
});
