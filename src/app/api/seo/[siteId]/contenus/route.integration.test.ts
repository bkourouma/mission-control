import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

// Passe-plats : on compte les lectures et les filtrages/tris par requête.
const spies = vi.hoisted(() => ({ load: vi.fn(), select: vi.fn() }));
vi.mock("@/lib/seo/content-inventory/queries", async (orig) => {
  const actual = await orig<typeof import("@/lib/seo/content-inventory/queries")>();
  return { ...actual, loadInventory: (...a: Parameters<typeof actual.loadInventory>) => (spies.load(), actual.loadInventory(...a)) };
});
vi.mock("@/lib/seo/content-inventory/list", async (orig) => {
  const actual = await orig<typeof import("@/lib/seo/content-inventory/list")>();
  return { ...actual, selectInventoryRows: (...a: Parameters<typeof actual.selectInventoryRows>) => (spies.select(), actual.selectInventoryRows(...a)) };
});

/** Route « Contenus » contre une VRAIE base SQLite temporaire. */

let t: TestDb;
type Handler = (req: NextRequest, ctx: never) => Promise<Response>;
let GET: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-contenus-route-");
  GET = (await import("./route")).GET as never;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  spies.load.mockClear();
  spies.select.mockClear();
  await resetAuditTables(t);
});

const call = (siteId: string, query = "") =>
  GET(new NextRequest(`http://localhost/api/seo/${siteId}/contenus${query}`), { params: Promise.resolve({ siteId }) } as never);

async function seed() {
  const site = await seedSite(t, { domain: "exemple.com", gscProperty: "sc-domain:exemple.com" });
  const audit = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date(), finishedAt: new Date() });
  await seedPages(t, audit.id, [
    { url: "https://exemple.com/a", title: "Alpha", wordCount: 300 },
    { url: "https://exemple.com/b", title: "Bêta", wordCount: 900 },
    { url: "https://exemple.com/c", title: "Gamma", wordCount: 100 },
  ]);
  const p = t.db.prisma;
  await p.gscDay.create({ data: { siteId: site.id, date: "2026-11-28", device: "ALL", clicks: 1, impressions: 1, ctr: 1, position: 1 } });
  await p.gscRow.create({
    data: { siteId: site.id, date: "2026-11-10", query: "alpha", page: "https://exemple.com/a", country: "civ", device: "DESKTOP", clicks: 12, impressions: 100, ctr: 0.12, position: 2 },
  });
  return site;
}

describe("GET /api/seo/[siteId]/contenus", () => {
  it("404 pour un site inconnu", async () => {
    const res = await call("inconnu");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Site introuvable.");
  });

  it("JSON paginé, trié, sans cache", async () => {
    const site = await seed();
    const res = await call(site.id, "?taille=2&tri=path:asc");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ total: 3, page: 1, pageCount: 2, pageSize: 2 });
    expect(body.sources).toMatchObject({ hasAudit: true, hasGsc: true, hasGa4: false });
    expect(body.rows.map((r: { path: string }) => r.path)).toEqual(["/a", "/b"]);
    expect(body.counts.performant).toBe(1);
    expect(body.counts["sans-trafic"]).toBe(2);
    const p2 = await (await call(site.id, "?taille=2&tri=path:asc&page=9")).json();
    expect(p2.page).toBe(2);
    expect(p2.rows.map((r: { path: string }) => r.path)).toEqual(["/c"]);
  });

  it("filtre par statut et par recherche accentuée", async () => {
    const site = await seed();
    const a = await (await call(site.id, "?statut=sans-trafic&tri=path:desc")).json();
    expect(a.total).toBe(2);
    expect(a.rows.map((r: { path: string }) => r.path)).toEqual(["/c", "/b"]);
    const b = await (await call(site.id, "?q=beta")).json();
    expect(b.rows.map((r: { path: string }) => r.path)).toEqual(["/b"]);
  });

  it("export CSV : toutes les lignes filtrées, BOM, pièce jointe", async () => {
    const site = await seed();
    const res = await call(site.id, "?format=csv&statut=sans-trafic&tri=path:asc&taille=1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="contenus-exemple-com-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes).split("\r\n").filter(Boolean);
    expect(lines).toHaveLength(3); // en-têtes + /b + /c malgré taille=1
    expect(lines[0].startsWith("\uFEFFAdresse;Statut")).toBe(true);
    expect(lines[1]).toContain("https://exemple.com/b");
  });

  it("un seul chargement et un seul filtrage/tri par requête (JSON comme CSV)", async () => {
    const site = await seed();
    await call(site.id, "?taille=2");
    expect([spies.load.mock.calls.length, spies.select.mock.calls.length]).toEqual([1, 1]);
    spies.load.mockClear();
    spies.select.mockClear();
    await call(site.id, "?format=csv");
    expect([spies.load.mock.calls.length, spies.select.mock.calls.length]).toEqual([1, 1]);
  });
});
