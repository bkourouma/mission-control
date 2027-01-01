import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Route d'état de la collecte et de coût prévisionnel, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const call = (siteId: string) => route.GET(new Request("http://localhost/api/seo/x/mots-cles/collecte"), { params: Promise.resolve({ siteId }) } as never);

describe("GET /api/seo/[siteId]/mots-cles/collecte", () => {
  it("site inconnu : 404", async () => {
    expect((await call("inconnu")).status).toBe(404);
  });

  it("sans identifiants DataForSEO : état « non configuré » lisible, coût prévisionnel calculé", async () => {
    const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
    for (let i = 0; i < 100; i++) {
      await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: `mot ${i}`, status: "TRACKED" } });
    }
    const res = await call(site.id);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toMatchObject({ configured: false, state: "not_configured", expected: 200 });
    expect(body.status.spend).toMatchObject({ paused: false, capUsd: 50, configured: false });
    expect(body.status.message).toMatch(/DATAFORSEO_LOGIN/);
    // 100 mots-clés x 2 appareils x 4,33 x 0,0066 $ = 5,7156 $ de positions
    expect(body.estimate.positionsUsd).toBeCloseTo(5.7156, 3);
    expect(body.estimate.totalUsd).toBeGreaterThan(body.estimate.positionsUsd);
    expect(body.estimate.withinCap).toBe(true);
    expect(body.spend).toMatchObject({ capUsd: 50, spentUsd: 0, alertLevel: "ok", configured: false });
    expect(body.spend.collection.state).toBe("not_configured");
    expect(JSON.stringify(body)).not.toMatch(/mdp|password":/i);
    expect(body.estimate.perSite[0]).toMatchObject({ siteId: site.id, trackedKeywords: 100 });
  });
});
