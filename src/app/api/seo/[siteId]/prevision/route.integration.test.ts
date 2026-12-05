import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { shiftDays, todayIso } from "@/lib/seo/period";

/** Route de prévision des clics sur une base SQLite réelle : aucune donnée, 20 semaines, site inconnu. */

let t: TestDb;
type Handler = (req: Request, ctx: never) => Promise<Response>;
let get: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-prevision-route-");
  get = (await import("./route")).GET as never;
}, 60_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  await t.db.prisma.gscDay.deleteMany();
  await t.db.prisma.site.deleteMany();
});

const call = (siteId: string) => get(new Request("http://localhost/api/seo/x/prevision"), { params: Promise.resolve({ siteId }) } as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

describe("GET /prevision", () => {
  it("site inconnu : 404 en français", async () => {
    const res = await call("inconnu");
    expect(res.status).toBe(404);
    expect((await json(res)).error).toMatch(/introuvable/);
  });

  it("site sans propriété ni données : no-source", async () => {
    const site = await seedSite(t);
    const res = await call(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await json(res)).toEqual({ state: "no-source" });
  });

  it("site avec propriété mais sans données : historique insuffisant", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    expect(await json(await call(site.id))).toEqual({ state: "insufficient", weeksOfHistory: 0 });
  });

  it("site avec 20 semaines : 12 points de prévision", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    const today = todayIso(new Date(), "America/Los_Angeles");
    const rows = Array.from({ length: 20 * 7 + 21 }, (_, i) => ({
      siteId: site.id,
      date: shiftDays(today, -(i + 2)),
      device: "ALL",
      clicks: 10 + (i % 5),
      impressions: 100,
      ctr: 0.1,
      position: 5,
    }));
    await t.db.prisma.gscDay.createMany({ data: rows });
    const body = await json(await call(site.id));
    expect(body.state).toBe("ok");
    expect(body.forecast).toHaveLength(12);
    expect(body.method).toBe("holt-amorti");
    expect(body.weeksOfHistory).toBeGreaterThanOrEqual(20);
    expect(body.history).toHaveLength(body.weeksOfHistory);
    for (const p of body.forecast) {
      expect(p.low).toBeLessThanOrEqual(p.value);
      expect(p.high).toBeGreaterThanOrEqual(p.value);
      expect(p.low).toBeGreaterThanOrEqual(0);
    }
    expect(typeof body.generatedAt).toBe("string");
  });
});
