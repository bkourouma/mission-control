import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

let dir: string;
let db: typeof import("@/lib/db");
let ret: typeof import("./field-retention");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-field-ret-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ret = await import("./field-retention");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWebVitalDay.deleteMany();
  await db.prisma.seoBotVisitDay.deleteMany();
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Zorbix", domain: "site-a.test", scopeValue: "site-a.test" } })).id;
});

const NOW = new Date("2026-12-07T10:00:00Z");

describe("fieldRetentionCutoff", () => {
  it("13 mois en arrière, ramené à la fin du mois si le quantième n'existe pas", () => {
    expect(ret.fieldRetentionCutoff(NOW)).toBe("2025-11-07");
    expect(ret.fieldRetentionCutoff(new Date("2026-03-31T00:00:00Z"))).toBe("2025-02-28");
    expect(ret.fieldRetentionCutoff(new Date("2026-01-15T00:00:00Z"))).toBe("2024-12-15");
  });
});

describe("pruneSeoFieldData", () => {
  it("supprime les lignes de plus de 13 mois dans les deux tables, garde le reste, et le compte", async () => {
    const old = ["2025-11-06", "2025-01-01"];
    const kept = ["2025-11-07", "2026-12-07"];
    await db.prisma.seoWebVitalDay.createMany({ data: [...old, ...kept].map((day) => ({ siteId, day, path: "/", device: "mobile", metric: "LCP", p75: 1200 })) });
    await db.prisma.seoBotVisitDay.createMany({ data: [...old, ...kept, "2020-05-05"].map((day) => ({ siteId, day, bot: "GPTBot", path: "/", status: 200, hits: 1 })) });

    expect(await ret.pruneSeoFieldData(NOW)).toEqual({ webVitals: 2, botVisits: 3 });
    expect((await db.prisma.seoWebVitalDay.findMany({ select: { day: true }, orderBy: { day: "asc" } })).map((r) => r.day)).toEqual(kept);
    expect((await db.prisma.seoBotVisitDay.findMany({ select: { day: true }, orderBy: { day: "asc" } })).map((r) => r.day)).toEqual(kept);
    // Second passage : rien à faire.
    expect(await ret.pruneSeoFieldData(NOW)).toEqual({ webVitals: 0, botVisits: 0 });
  });

  it("supprime par lots : plus de lignes que la taille d'un lot", async () => {
    const n = ret.FIELD_PRUNE_BATCH + 250;
    await db.prisma.seoBotVisitDay.createMany({ data: Array.from({ length: n }, (_, i) => ({ siteId, day: "2024-01-01", bot: "GPTBot", path: `/p${i}`, status: 200, hits: 1 })) });
    await db.prisma.seoBotVisitDay.create({ data: { siteId, day: "2026-12-01", bot: "GPTBot", path: "/", status: 200, hits: 1 } });
    expect((await ret.pruneSeoFieldData(NOW)).botVisits).toBe(n);
    expect(await db.prisma.seoBotVisitDay.count()).toBe(1);
  }, 60_000);
});
