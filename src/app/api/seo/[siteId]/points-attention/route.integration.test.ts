import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { insightWindows } from "@/lib/seo/insights/windows";

/** Route des points d'attention sur une base SQLite réelle : site vide, site avec données, site inconnu. */

let t: TestDb;
type Handler = (req: Request, ctx: never) => Promise<Response>;
let get: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-points-attention-");
  get = (await import("./route")).GET as never;
}, 60_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  const p = t.db.prisma;
  await p.gscQueryDay.deleteMany();
  await p.gscPageDay.deleteMany();
  await p.gscDay.deleteMany();
  await p.siteAudit.deleteMany();
  await p.site.deleteMany();
});

const call = (siteId: string) => get(new Request("http://localhost/api/seo/x/points-attention"), { params: Promise.resolve({ siteId }) } as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

describe("GET /points-attention", () => {
  it("site vide : pas de plantage, seul le constat « sources non reliées »", async () => {
    const site = await seedSite(t);
    const res = await call(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { insights } = await json(res);
    expect(insights.map((i: { id: string }) => i.id)).toEqual(["sources-missing"]);
    expect(insights[0].severity).toBe("warning");
  });

  it("site avec données : marque en chute, page sans clic, audit", async () => {
    const site = await seedSite(t, { name: "ImmoTopia", gscProperty: "sc-domain:immotopia.cloud", ga4PropertyId: "1", umamiWebsiteId: "u1" });
    const w = insightWindows();
    const p = t.db.prisma;
    await p.gscQueryDay.createMany({
      data: [
        { siteId: site.id, date: w.previous.from, query: "immotopia connexion", clicks: 412, impressions: 900, positionSum: 900 },
        { siteId: site.id, date: w.current.from, query: "immotopia connexion", clicks: 41, impressions: 800, positionSum: 800 },
        { siteId: site.id, date: w.current.from, query: "syndic abidjan", clicks: 500, impressions: 900, positionSum: 900 },
      ],
    });
    await p.gscPageDay.create({ data: { siteId: site.id, date: w.current.from, page: "https://immotopia.cloud/en", clicks: 0, impressions: 32, positionSum: 48 } });
    await p.siteAudit.create({
      data: { siteId: site.id, trigger: "MANUAL", status: "SUCCESS", finishedAt: new Date(), healthScore: 100, optimizationScore: 58, warningCount: 237 },
    });
    const { insights } = await json(await call(site.id));
    const ids = insights.map((i: { id: string }) => i.id);
    expect(ids).toEqual(["brand-clicks-drop", "audit-optimization-gap", "top-no-click"]);
    expect(insights[0].title).toBe("Les recherches sur votre marque ont perdu 90 % de leurs clics (412 → 41)");
    expect(insights[2].title).toBe("La page /en apparaît en position 1,5 (32 impressions) sans aucun clic");
    expect(insights[1].title).toContain("237 avertissements");
  });

  it("site inconnu : 404", async () => {
    expect((await call("inconnu")).status).toBe(404);
  });
});
