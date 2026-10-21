import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RankResult } from "@/lib/seo/rank-types";

/** Rétention de `results` contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let retention: typeof import("@/lib/seo/rank-retention");

// Mercredi 21 octobre 2026 : semaine courante 2026-10-19, précédente 2026-10-12 (gardée), seuil = 2026-10-12.
const NOW = new Date("2026-10-21T10:00:00Z");
const OLD_WEEK = "2026-10-05";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-retention-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  retention = await import("@/lib/seo/rank-retention");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const top100 = (): RankResult[] => Array.from({ length: 100 }, (_, i) => [i + 1, `site${i + 1}.com`, ...(i < 10 ? [`https://site${i + 1}.com/`] : [])] as RankResult);

async function addSite(id: string, competitors: string[] = []) {
  await db.prisma.site.create({
    data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, competitors: { create: competitors.map((domain) => ({ domain })) } },
  });
}

let kwCounter = 0;
async function addCheck(siteId: string, weekStart: string, results: string, extra: Record<string, unknown> = {}) {
  const kw = await db.prisma.seoKeyword.create({
    data: { siteId, seoSiteId: siteId, siteDomain: `${siteId}.com`, query: `mot ${++kwCounter}`, status: "TRACKED" },
  });
  return db.prisma.seoRankCheck.create({
    data: {
      siteId,
      keywordId: kw.id,
      device: "desktop",
      locationCode: 2384,
      languageCode: "fr",
      weekStart,
      position: 7,
      url: "https://s.com/p",
      features: '["local_pack"]',
      ownFeatures: '["local_pack"]',
      taskId: "task-1",
      results,
      ...extra,
    },
  });
}

const read = async (id: number) => db.prisma.seoRankCheck.findUniqueOrThrow({ where: { id } });

describe("pruneRankResults", () => {
  it("garde le top 100 des 2 dernières semaines, réduit les anciennes, sans toucher aux autres colonnes", async () => {
    await addSite("s1", ["concurrent.com"]);
    const full = JSON.stringify(top100());
    const current = await addCheck("s1", "2026-10-19", full);
    const previous = await addCheck("s1", "2026-10-12", full);
    const old = await addCheck("s1", OLD_WEEK, full);
    const veryOld = await addCheck("s1", "2026-01-05", full);
    const before = await read(old.id);

    const report = await retention.pruneRankResults({ now: NOW });
    expect(report).toEqual({ scanned: 2, updated: 2 });

    expect((await read(current.id)).results).toBe(full);
    expect((await read(previous.id)).results).toBe(full);
    const after = await read(old.id);
    expect(JSON.parse(after.results)).toHaveLength(20);
    expect(JSON.parse((await read(veryOld.id)).results)).toHaveLength(20);
    expect({ ...after, results: "" }).toEqual({ ...before, results: "" });
    expect(await db.prisma.seoRankCheck.count()).toBe(4);
  });

  it("featureHolders conservé tel quel après réduction (relevé ancien, relevé courant, relevé sans occupant)", async () => {
    await addSite("s1");
    const full = JSON.stringify(top100());
    const holders = JSON.stringify({ images: ["a.com", "youtube.com"], video: ["youtube.com"] });
    const old = await addCheck("s1", OLD_WEEK, full, { featureHolders: holders });
    const legacy = await addCheck("s1", OLD_WEEK, full); // relevé d'avant l'enregistrement des occupants : valeur par défaut
    const current = await addCheck("s1", "2026-10-19", full, { featureHolders: holders });
    expect((await read(legacy.id)).featureHolders).toBe("{}");

    const report = await retention.pruneRankResults({ now: NOW });
    expect(report.updated).toBe(2);
    expect(JSON.parse((await read(old.id)).results)).toHaveLength(20);
    expect((await read(old.id)).featureHolders).toBe(holders);
    expect((await read(legacy.id)).featureHolders).toBe("{}");
    expect((await read(current.id)).featureHolders).toBe(holders);
  });

  it("garde les concurrents et leurs sous-domaines au-delà du rang 20, par site", async () => {
    await addSite("s1", ["site50.com", "autre.org"]);
    await addSite("s2", []);
    const results = JSON.stringify([...top100(), [101, "blog.site50.com"], [102, "autre.org"]]);
    const a = await addCheck("s1", OLD_WEEK, results);
    const b = await addCheck("s2", OLD_WEEK, results);
    await retention.pruneRankResults({ now: NOW });
    const kept = (JSON.parse((await read(a.id)).results) as RankResult[]).slice(20);
    expect(kept.map((r) => r[1])).toEqual(["site50.com", "blog.site50.com", "autre.org"]);
    expect(JSON.parse((await read(b.id)).results)).toHaveLength(20);
  });

  it("idempotent : le second passage ne met rien à jour ; ligne courte jamais réécrite", async () => {
    await addSite("s1", ["site60.com"]);
    await addCheck("s1", OLD_WEEK, JSON.stringify(top100()));
    const short = await addCheck("s1", OLD_WEEK, JSON.stringify(top100().slice(0, 15)));
    expect((await retention.pruneRankResults({ now: NOW })).updated).toBe(1);
    const second = await retention.pruneRankResults({ now: NOW });
    expect(second.updated).toBe(0);
    expect((await read(short.id)).results).toBe(JSON.stringify(top100().slice(0, 15)));
  });

  it("plusieurs lots : tout est traité, pause entre les lots, maxBatches respecté", async () => {
    await addSite("s1");
    const full = JSON.stringify(top100());
    for (let i = 0; i < 7; i++) await addCheck("s1", OLD_WEEK, full);

    const partial = await retention.pruneRankResults({ now: NOW, batchSize: 3, maxBatches: 2 });
    expect(partial).toEqual({ scanned: 6, updated: 6 });
    const rest = await retention.pruneRankResults({ now: NOW, batchSize: 3 });
    expect(rest).toEqual({ scanned: 1, updated: 1 });
    const rows = await db.prisma.seoRankCheck.findMany({ select: { results: true } });
    expect(rows.every((r) => (JSON.parse(r.results) as unknown[]).length === 20)).toBe(true);
  });

  it("ligne encore longue à cause des concurrents : relue sans être réécrite, pas de boucle infinie", async () => {
    await addSite("s1", ["site30.com", "site31.com"]);
    await addCheck("s1", OLD_WEEK, JSON.stringify(top100()));
    await retention.pruneRankResults({ now: NOW, batchSize: 1 });
    const second = await retention.pruneRankResults({ now: NOW, batchSize: 1 });
    expect(second).toEqual({ scanned: 1, updated: 0 }); // 22 entrées > 20 mais déjà réduit : relue, rien à réécrire
  });

  it("JSON invalide ou non tableau : ligne ignorée, le reste est traité", async () => {
    await addSite("s1");
    const bad = await addCheck("s1", OLD_WEEK, "{pas du json");
    const obj = await addCheck("s1", OLD_WEEK, '{"a":1}');
    const good = await addCheck("s1", OLD_WEEK, JSON.stringify(top100()));
    const report = await retention.pruneRankResults({ now: NOW });
    expect(report.updated).toBe(1);
    expect((await read(bad.id)).results).toBe("{pas du json");
    expect((await read(obj.id)).results).toBe('{"a":1}');
    expect(JSON.parse((await read(good.id)).results)).toHaveLength(20);
  });
});
