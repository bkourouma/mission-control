import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { ctrAt } from "@/lib/seo/rank-ctr";

/** Lectures « opportunités » Search Console contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-opportunities-queries");
let agg: typeof import("@/lib/seo/gsc-aggregates");
let declineWindows: typeof import("@/lib/seo/gsc-opportunities").declineWindows;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-opp-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/gsc-opportunities-queries");
  agg = await import("@/lib/seo/gsc-aggregates");
  declineWindows = (await import("@/lib/seo/gsc-opportunities")).declineWindows; // après DATABASE_URL : le module tire @/lib/db
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function makeSite(id: string, scope: "DOMAIN" | "SUBFOLDER" = "DOMAIN", scopeValue = `${id}.com`) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scope, scopeValue } });
}

interface R {
  date: string;
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}
const addRows = (siteId: string, rows: R[]) =>
  db.prisma.gscRow.createMany({
    data: rows.map((r) => ({ siteId, country: "civ", device: "DESKTOP", ctr: r.impressions ? r.clicks / r.impressions : 0, ...r })),
  });

const RANGE = { from: "2026-11-01", to: "2026-11-28" };

describe("À portée de main", () => {
  const rows = (s: string): R[] => [
    { date: "2026-11-05", query: "riz", page: `https://${s}.com/a`, clicks: 2, impressions: 200, position: 6 },
    { date: "2026-11-06", query: "riz", page: `https://${s}.com/b`, clicks: 0, impressions: 50, position: 6 },
    { date: "2026-11-05", query: "marque", page: `https://${s}.com/`, clicks: 50, impressions: 300, position: 5 },
    { date: "2026-11-05", query: "top", page: `https://${s}.com/`, clicks: 300, impressions: 1000, position: 2 },
    { date: "2026-11-05", query: "loin", page: `https://${s}.com/`, clicks: 0, impressions: 500, position: 30 },
    { date: "2026-11-05", query: "bord4", page: `https://${s}.com/`, clicks: 1, impressions: 50, position: 4 },
    { date: "2026-11-05", query: "bord20", page: `https://${s}.com/`, clicks: 0, impressions: 49, position: 20 }, // 49 < 50 : exclu
    { date: "2026-11-05", query: "bord20b", page: `https://${s}.com/`, clicks: 0, impressions: 50, position: 20 },
    { date: "2026-10-01", query: "hors", page: `https://${s}.com/`, clicks: 0, impressions: 900, position: 8 }, // hors période
  ];

  it("sans agrégats (GscRow) : positions 4-20, seuil, page principale, courbe standard", async () => {
    await makeSite("st1");
    await addRows("st1", rows("st1"));
    const out = await q.getStrikingDistance("st1", RANGE);
    expect(out.curveSource).toBe("standard");
    expect(out.rows.map((r) => r.query)).toEqual(["riz", "bord20b", "bord4", "marque"]); // marque : déjà au-dessus de l'attendu, gain 0
    const riz = out.rows.find((r) => r.query === "riz");
    expect(riz).toMatchObject({ clicks: 2, impressions: 250, page: "https://st1.com/a" });
    expect(riz?.position).toBeCloseTo(6);
    expect(riz?.gain).toBeCloseTo(250 * ctrAt(3) - 2);
  });

  it("avec agrégats : mêmes résultats ; courbe du site ; queryFilter hors marque ; limit", async () => {
    await agg.rebuildGscAggregates("st1");
    expect(await db.prisma.gscQueryDay.count({ where: { siteId: "st1" } })).toBeGreaterThan(0);
    const curve = Array.from({ length: 20 }, () => 0.5);
    await db.prisma.seoCtrCurve.create({ data: { siteId: "st1", device: "all", points: JSON.stringify(curve) } });
    const out = await q.getStrikingDistance("st1", RANGE);
    expect(out.curveSource).toBe("site");
    expect(out.rows.map((r) => r.query)).toEqual(["riz", "marque", "bord20b", "bord4"]);
    expect(out.rows.find((r) => r.query === "riz")?.expectedClicks).toBeCloseTo(125);
    const filtered = await q.getStrikingDistance("st1", RANGE, { queryFilter: Prisma.sql`"query" <> 'marque'` });
    expect(filtered.rows.map((r) => r.query)).toEqual(["riz", "bord20b", "bord4"]);
    const limited = await q.getStrikingDistance("st1", RANGE, { limit: 1 });
    expect(limited.rows.map((r) => r.query)).toEqual(["marque"]); // la plus vue d'abord
  });

  it("courbe invalide : repli standard", async () => {
    await makeSite("st2");
    await db.prisma.seoCtrCurve.create({ data: { siteId: "st2", device: "all", points: "[1,2]" } });
    expect(await q.loadCtrCurve("st2")).toBeNull();
    expect(await q.loadCtrCurve("absent")).toBeNull();
    expect((await q.getStrikingDistance("st2", RANGE)).rows).toEqual([]);
  });

  it("portée restreinte : seules les pages du dossier comptent", async () => {
    await makeSite("st3", "SUBFOLDER", "st3.com/blog");
    await addRows("st3", [
      { date: "2026-11-05", query: "riz", page: "https://st3.com/blog/a", clicks: 1, impressions: 100, position: 7 },
      { date: "2026-11-05", query: "riz", page: "https://st3.com/boutique", clicks: 0, impressions: 900, position: 7 },
      { date: "2026-11-05", query: "dehors", page: "https://st3.com/boutique", clicks: 0, impressions: 900, position: 7 },
    ]);
    await agg.rebuildGscAggregates("st3");
    const out = await q.getStrikingDistance("st3", RANGE);
    expect(out.rows.map((r) => [r.query, r.impressions, r.page])).toEqual([["riz", 100, "https://st3.com/blog/a"]]);
    const open = await q.getStrikingDistance("st3", RANGE, { scopeRule: null });
    expect(open.rows.map((r) => r.query)).toContain("dehors");
  });
});

describe("Cannibalisation", () => {
  it("clics, position, filtre de requêtes et portée", async () => {
    await makeSite("ca1");
    const p = (path: string) => `https://ca1.com${path}`;
    await addRows("ca1", [
      { date: "2026-11-05", query: "chaussures", page: p("/a"), clicks: 3, impressions: 100, position: 5 },
      { date: "2026-11-06", query: "chaussures", page: p("/a"), clicks: 0, impressions: 20, position: 5 },
      { date: "2026-11-05", query: "chaussures", page: p("/b"), clicks: 7, impressions: 80, position: 8 },
      { date: "2026-11-05", query: "marque", page: p("/a"), clicks: 5, impressions: 200, position: 1 },
      { date: "2026-11-05", query: "marque", page: p("/b"), clicks: 5, impressions: 200, position: 2 },
      { date: "2026-11-05", query: "seule", page: p("/a"), clicks: 5, impressions: 900, position: 2 },
      { date: "2026-10-05", query: "ancienne", page: p("/a"), clicks: 5, impressions: 200, position: 2 },
      { date: "2026-10-05", query: "ancienne", page: p("/b"), clicks: 5, impressions: 200, position: 2 },
    ]);
    const all = await q.getCannibalization("ca1", RANGE);
    expect(all.map((r) => r.query)).toEqual(["marque", "chaussures"]);
    const ch = all.find((r) => r.query === "chaussures");
    expect(ch).toMatchObject({ impressions: 200, clicks: 10, preferredPage: p("/b"), preferredReason: "clicks" });
    expect(ch?.pages.map((x) => [x.page, x.clicks, x.impressions])).toEqual([
      [p("/a"), 3, 120],
      [p("/b"), 7, 80],
    ]);
    const marque = all.find((r) => r.query === "marque");
    expect(marque?.preferredPage).toBe(p("/a")); // clics égaux : la mieux placée
    expect(marque?.preferredReason).toBe("position");
    const filtered = await q.getCannibalization("ca1", RANGE, { queryFilter: Prisma.sql`"query" <> 'marque'` });
    expect(filtered.map((r) => r.query)).toEqual(["chaussures"]);

    await makeSite("ca2", "SUBFOLDER", "ca2.com/blog");
    await addRows("ca2", [
      { date: "2026-11-05", query: "x", page: "https://ca2.com/blog/a", clicks: 1, impressions: 60, position: 3 },
      { date: "2026-11-05", query: "x", page: "https://ca2.com/blog/b", clicks: 2, impressions: 60, position: 3 },
      { date: "2026-11-05", query: "x", page: "https://ca2.com/ailleurs", clicks: 2, impressions: 60, position: 3 },
      { date: "2026-11-05", query: "y", page: "https://ca2.com/blog/a", clicks: 1, impressions: 300, position: 3 },
      { date: "2026-11-05", query: "y", page: "https://ca2.com/ailleurs", clicks: 2, impressions: 300, position: 3 },
    ]);
    const scoped = await q.getCannibalization("ca2", RANGE);
    expect(scoped.map((r) => r.query)).toEqual(["x"]);
    expect(scoped[0].pages).toHaveLength(2);
    expect((await q.getCannibalization("ca2", RANGE, { scopeRule: null })).map((r) => r.query)).toEqual(["y", "x"]);
  });
});

describe("Contenus en déclin", () => {
  // Dernier jour 2026-12-01 : courant 2026-09-03..12-01, précédent 2026-06-05..09-02, année précédente 2025-09-04..12-02.
  const LATEST = "2026-12-01";
  const rows = (s: string): R[] => {
    const p1 = `https://${s}.com/p1`;
    const p2 = `https://${s}.com/p2`;
    return [
      { date: "2026-07-01", query: "q1", page: p1, clicks: 40, impressions: 400, position: 5 },
      { date: "2026-07-02", query: "q2", page: p1, clicks: 20, impressions: 200, position: 5 },
      { date: "2026-10-01", query: "q1", page: p1, clicks: 10, impressions: 300, position: 6 },
      { date: "2026-10-02", query: "q2", page: p1, clicks: 5, impressions: 100, position: 6 },
      { date: "2026-11-20", query: "q3", page: p1, clicks: 5, impressions: 100, position: 4 },
      { date: "2025-10-01", query: "q1", page: p1, clicks: 100, impressions: 1000, position: 3 },
      { date: "2026-07-01", query: "q1", page: p2, clicks: 50, impressions: 500, position: 3 },
      { date: "2026-10-01", query: "q1", page: p2, clicks: 48, impressions: 500, position: 3 },
    ];
  };
  const seed = async (id: string, earliest: string, scope: "DOMAIN" | "SUBFOLDER" = "DOMAIN") => {
    await makeSite(id, scope, scope === "DOMAIN" ? `${id}.com` : `${id}.com/zone`);
    await addRows(id, rows(id));
    await db.prisma.gscDay.createMany({
      data: [earliest, LATEST].map((date) => ({ siteId: id, date, device: "ALL", clicks: 1, impressions: 1, ctr: 1, position: 1 })),
    });
  };

  async function check(id: string, withYear: boolean) {
    const out = await q.getDecliningPages(id);
    expect(out.windows).toEqual(declineWindows(LATEST, withYear ? "2025-01-01" : "2026-06-05"));
    expect(out.rows.map((r) => r.page)).toEqual([`https://${id}.com/p1`]); // p2 stable
    const [r] = out.rows;
    expect(r).toMatchObject({ clicks: 20, previousClicks: 60, delta: -40, clicks28: 5, impressions28: 100, yearAgoClicks: withYear ? 100 : null });
    expect(r.change).toBeCloseTo(-2 / 3);
    expect(r.yearAgoChange).toBeCloseTo(withYear ? -0.8 : 0);
    if (!withYear) expect(r.yearAgoChange).toBeNull();
    expect(r.position).toBeCloseTo((300 * 6 + 100 * 6 + 100 * 4) / 500);
    expect(r.position28).toBeCloseTo(4);
    expect(r.previousPosition).toBeCloseTo(5);
    expect(r.losses.map((l) => [l.query, l.delta])).toEqual([
      ["q1", -30],
      ["q2", -15],
    ]); // q3 a gagné : absent
    expect(r.losses[0]).toMatchObject({ clicks: 10, previousClicks: 40 });
  }

  it("avec un an d'historique, sans agrégats (GscRow)", async () => {
    await seed("de1", "2025-01-01");
    await check("de1", true);
  });

  it("avec un an d'historique, avec agrégats", async () => {
    await agg.rebuildGscAggregates("de1");
    expect(await db.prisma.gscPageDay.count({ where: { siteId: "de1" } })).toBeGreaterThan(0);
    await check("de1", true);
  });

  it("sans un an d'historique : année précédente inconnue (null)", async () => {
    await seed("de2", "2026-06-05");
    await check("de2", false);
  });

  it("aucune donnée : fenêtres nulles", async () => {
    await makeSite("de3");
    expect(await q.getDecliningPages("de3")).toEqual({ windows: null, rows: [] });
  });

  it("limit, perPage et paquets de pages", async () => {
    const w = declineWindows(LATEST, "2025-01-01");
    const stats = await q.getPageWindowStats("de1", w, { limit: 1 });
    expect(stats).toHaveLength(1);
    expect(stats[0].page).toBe("https://de1.com/p1"); // 2 100 impressions au total contre 1 000
  });

  it("pertes de requêtes : perPage et liste vide", async () => {
    const w = declineWindows(LATEST, "2025-01-01");
    const one = await q.getQueryLosses("de1", w, ["https://de1.com/p1"], 1);
    expect(one.get("https://de1.com/p1")?.map((l) => l.query)).toEqual(["q1"]);
    expect((await q.getQueryLosses("de1", w, [])).size).toBe(0);
  });

  it("portée restreinte : seules les pages du dossier", async () => {
    await makeSite("de4", "SUBFOLDER", "de4.com/zone");
    await addRows("de4", [
      { date: "2026-10-01", query: "a", page: "https://de4.com/zone/x", clicks: 3, impressions: 30, position: 5 },
      { date: "2026-10-01", query: "a", page: "https://de4.com/ailleurs", clicks: 3, impressions: 30, position: 5 },
    ]);
    const w = declineWindows(LATEST, null);
    expect((await q.getPageWindowStats("de4", w)).map((s) => s.page)).toEqual(["https://de4.com/zone/x"]);
    expect((await q.getPageWindowStats("de4", w, { scopeRule: null })).map((s) => s.page).sort()).toEqual(["https://de4.com/ailleurs", "https://de4.com/zone/x"]);
  });
});
