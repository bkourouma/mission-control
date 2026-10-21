import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedLinks, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";

/** computeLinkRank contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let lr: typeof import("./linkrank");
let siteId: string;

beforeAll(async () => {
  t = await openTestDb("mc-linkrank-");
  lr = await import("./linkrank");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
});

const u = (i: number) => `https://exemple.com/p${i}`;

async function ranks(auditId: string): Promise<Map<string, number | null>> {
  const rows = await t.db.prisma.auditPage.findMany({ where: { auditId }, select: { url: true, linkRank: true } });
  return new Map(rows.map((r) => [r.url, r.linkRank]));
}

describe("computeLinkRank", () => {
  it("audit sans page : zéro, sans erreur", async () => {
    const a = await seedAudit(t, siteId);
    expect(await lr.computeLinkRank(a.id)).toMatchObject({ pages: 0, links: 0 });
  });

  it("audit sans lien : toutes les pages à 50", async () => {
    const a = await seedAudit(t, siteId);
    await seedPages(t, a.id, [{}, {}, {}]);
    const res = await lr.computeLinkRank(a.id);
    expect(res).toMatchObject({ pages: 3, links: 0 });
    for (const v of (await ranks(a.id)).values()) expect(v).toBe(50);
  });

  it("classe la page la plus liée en tête (100) et la moins liée en bas (0)", async () => {
    const a = await seedAudit(t, siteId);
    const ids = await seedPages(t, a.id, [{}, {}, {}, {}]);
    await seedLinks(t, a.id, ids, [
      { fromUrl: u(0), toPageUrl: u(1) },
      { fromUrl: u(2), toPageUrl: u(1) },
      { fromUrl: u(3), toPageUrl: u(1) },
      { fromUrl: u(1), toPageUrl: u(0) },
    ]);
    const res = await lr.computeLinkRank(a.id);
    expect(res).toMatchObject({ pages: 4, links: 4 });
    const r = await ranks(a.id);
    expect(r.get(u(1))).toBe(100);
    expect(r.get(u(2))).toBe(0);
    expect(r.get(u(3))).toBe(0);
    expect(r.get(u(0))!).toBeGreaterThan(0);
    expect(r.get(u(0))!).toBeLessThan(100);
  });

  it("ignore les liens nofollow, externes et sans cible explorée", async () => {
    const a = await seedAudit(t, siteId);
    const ids = await seedPages(t, a.id, [{}, {}, {}]);
    await seedLinks(t, a.id, ids, [
      { fromUrl: u(0), toPageUrl: u(1), nofollow: true },
      { fromUrl: u(2), toPageUrl: u(1), isInternal: false },
      { fromUrl: u(0), toUrl: "https://exemple.com/inconnue" },
    ]);
    const res = await lr.computeLinkRank(a.id);
    expect(res.links).toBe(0);
    for (const v of (await ranks(a.id)).values()) expect(v).toBe(50);
  });

  it("est idempotent : deux appels, mêmes valeurs", async () => {
    const a = await seedAudit(t, siteId);
    const ids = await seedPages(t, a.id, [{}, {}, {}, {}, {}]);
    await seedLinks(t, a.id, ids, [
      { fromUrl: u(0), toPageUrl: u(1) },
      { fromUrl: u(1), toPageUrl: u(2) },
      { fromUrl: u(2), toPageUrl: u(0) },
      { fromUrl: u(3), toPageUrl: u(2) },
      { fromUrl: u(4), toPageUrl: u(2) },
    ]);
    await lr.computeLinkRank(a.id);
    const first = await ranks(a.id);
    await lr.computeLinkRank(a.id);
    expect(await ranks(a.id)).toEqual(first);
  });

  it("n'écrit que linkRank et ne touche pas aux autres audits", async () => {
    const a = await seedAudit(t, siteId);
    const b = await seedAudit(t, siteId);
    const idsA = await seedPages(t, a.id, [{}, {}, {}]);
    await seedPages(t, b.id, [{ title: "Titre B" }, {}]);
    await seedLinks(t, a.id, idsA, [{ fromUrl: u(0), toPageUrl: u(1) }]);
    const before = await t.db.prisma.auditPage.findMany({ where: { auditId: a.id }, orderBy: { id: "asc" } });
    const beforeB = await t.db.prisma.auditPage.findMany({ where: { auditId: b.id }, orderBy: { id: "asc" } });
    await lr.computeLinkRank(a.id);
    const after = await t.db.prisma.auditPage.findMany({ where: { auditId: a.id }, orderBy: { id: "asc" } });
    after.forEach((row, i) => expect({ ...row, linkRank: null }).toEqual({ ...before[i], linkRank: null }));
    expect(after.every((row) => row.linkRank !== null)).toBe(true);
    expect(await t.db.prisma.auditPage.findMany({ where: { auditId: b.id }, orderBy: { id: "asc" } })).toEqual(beforeB);
  });

  it("isole les audits : le graphe de l'un n'influence pas l'autre", async () => {
    const a = await seedAudit(t, siteId);
    const b = await seedAudit(t, siteId);
    const idsA = await seedPages(t, a.id, [{}, {}, {}]);
    const idsB = await seedPages(t, b.id, [{}, {}, {}]);
    await seedLinks(t, a.id, idsA, [{ fromUrl: u(0), toPageUrl: u(1) }, { fromUrl: u(2), toPageUrl: u(1) }]);
    await seedLinks(t, b.id, idsB, [{ fromUrl: u(0), toPageUrl: u(2) }, { fromUrl: u(1), toPageUrl: u(2) }]);
    await lr.computeLinkRank(a.id);
    await lr.computeLinkRank(b.id);
    expect((await ranks(a.id)).get(u(1))).toBe(100);
    expect((await ranks(b.id)).get(u(2))).toBe(100);
    expect((await ranks(b.id)).get(u(1))).toBe(0);
  });
});

describe("calcul séparé de l'écriture", () => {
  it("computeLinkRankValues n'écrit rien et renvoie les mêmes scores que computeLinkRank écrit", async () => {
    const a = await seedAudit(t, siteId);
    const ids = await seedPages(t, a.id, [{}, {}, {}, {}]);
    await seedLinks(t, a.id, ids, [
      { fromUrl: u(0), toPageUrl: u(1) },
      { fromUrl: u(2), toPageUrl: u(1) },
      { fromUrl: u(3), toPageUrl: u(1) },
      { fromUrl: u(1), toPageUrl: u(0) },
    ]);
    const ranksBefore = await ranks(a.id);
    const values = await lr.computeLinkRankValues(a.id);
    expect(values).toMatchObject({ pages: 4, links: 4 });
    expect(await ranks(a.id)).toEqual(ranksBefore);
    const byId = new Map([...values.pageIds].map((id, k) => [id, values.scores[k]]));
    expect(byId.get(ids.get(u(1))!)).toBe(100);

    // Les opérations construites s'exécutent dans une transaction tableau.
    await t.db.prisma.$transaction(await lr.buildLinkRankOps(values));
    const written = await t.db.prisma.auditPage.findMany({ where: { auditId: a.id }, select: { id: true, linkRank: true } });
    for (const row of written) expect(row.linkRank).toBe(byId.get(row.id));
  });

  it("audit sans page : tableaux vides, aucune opération", async () => {
    const a = await seedAudit(t, siteId);
    const values = await lr.computeLinkRankValues(a.id);
    expect(values.pageIds).toHaveLength(0);
    expect(await lr.buildLinkRankOps(values)).toEqual([]);
  });

  it("plus de 5 000 pages : plusieurs instructions, tous les scores écrits", async () => {
    const a = await seedAudit(t, siteId);
    const n = 5200;
    await t.db.prisma.auditPage.createMany({ data: Array.from({ length: n }, (_, i) => ({ auditId: a.id, url: u(i) })) });
    const values = await lr.computeLinkRankValues(a.id);
    const ops = await lr.buildLinkRankOps(values);
    expect(ops).toHaveLength(2);
    await t.db.prisma.$transaction(ops);
    const rows = await t.db.prisma.auditPage.findMany({ where: { auditId: a.id }, select: { linkRank: true } });
    expect(rows).toHaveLength(n);
    expect(rows.every((r) => r.linkRank === 50)).toBe(true);
  });
});

describe("banc de volume (SEO_PERF=1)", () => {
  it.skipIf(process.env.SEO_PERF !== "1")(
    "computeLinkRank sur 10 000 pages et environ 1 M de liens en moins de 30 s",
    async () => {
      const a = await seedAudit(t, siteId);
      const n = 10_000;
      const p = t.db.prisma;
      for (let i = 0; i < n; i += 500) {
        await p.auditPage.createMany({
          data: Array.from({ length: Math.min(500, n - i) }, (_, k) => ({ auditId: a.id, url: u(i + k) })),
        });
      }
      const pageIds = (await p.auditPage.findMany({ where: { auditId: a.id }, select: { id: true }, orderBy: { id: "asc" } })).map((r) => r.id);
      let seed = 42;
      const rnd = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const perPage = 100;
      let buffer: { auditId: string; fromPageId: number; toUrl: string; toPageId: number; isInternal: boolean }[] = [];
      for (let i = 0; i < n; i++) {
        const targets = new Set<number>();
        while (targets.size < perPage) targets.add(Math.floor(Math.pow(rnd(), 2) * n));
        for (const j of targets) buffer.push({ auditId: a.id, fromPageId: pageIds[i], toUrl: u(j), toPageId: pageIds[j], isInternal: true });
        if (buffer.length >= 5000) {
          await p.auditLink.createMany({ data: buffer });
          buffer = [];
        }
      }
      if (buffer.length > 0) await p.auditLink.createMany({ data: buffer });
      const t0 = performance.now();
      const res = await lr.computeLinkRank(a.id);
      const ms = performance.now() - t0;
      console.info(`[banc linkrank] ${res.pages} pages, ${res.links} liens, ${res.iterations} itérations : ${Math.round(ms)} ms`);
      expect(res.pages).toBe(n);
      expect(ms).toBeLessThan(30_000);
    },
    600_000,
  );
});
