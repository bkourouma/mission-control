import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EffectsBilan } from "@/lib/seo/operations/effets-bilan";

/** Route GET /api/seo/[siteId]/actions/effets contre une VRAIE base SQLite temporaire (aucun appel Internet). */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-effetsroute-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  route = await import("./route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoOutcome.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.site.deleteMany();
});

type Ctx = Parameters<typeof route.GET>[1];
const call = (siteId: string) =>
  route.GET(new NextRequest(`http://localhost/api/seo/${siteId}/actions/effets`), { params: Promise.resolve({ siteId }) } as unknown as Ctx);
const mkSite = (name: string) => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com` } });
const mkRec = (siteId: string, title: string, kind = "CODE") =>
  db.prisma.seoRecommendation.create({
    data: { siteId, source: "AUDIT", fingerprint: `${siteId}-${title}`, title, kind, pageUrl: "https://a.com/x", status: "DONE" },
  });
const day = new Date("2026-10-01T00:00:00Z");
const outcome = (recommendationId: string, siteId: string, horizonDays: number, state: string, assessment: unknown = null) =>
  db.prisma.seoOutcome.create({
    data: {
      recommendationId,
      siteId,
      horizonDays,
      state,
      baselineAt: day,
      appliedAt: horizonDays ? day : null,
      dueAt: horizonDays ? new Date(day.getTime() + horizonDays * 86_400_000) : null,
      measuredAt: assessment ? new Date("2026-11-05T00:00:00Z") : null,
      snapshot: "{}",
      assessment: assessment === null ? null : typeof assessment === "string" ? assessment : JSON.stringify(assessment),
    },
  });

describe("GET /api/seo/[siteId]/actions/effets", () => {
  it("site inconnu : 404", async () => {
    const res = await call("inconnu");
    expect(res.status).toBe(404);
  });

  it("site sans mesure : liste vide, jamais en cache", async () => {
    const site = await mkSite("Vide");
    const res = await call(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ actions: [], summary: [] });
  });

  it("référence seule (action non appliquée) : liste vide", async () => {
    const site = await mkSite("Ref");
    const rec = await mkRec(site.id, "Pas encore appliquée");
    await outcome(rec.id, site.id, 0, "BASELINE");
    expect(await (await call(site.id)).json()).toEqual({ actions: [], summary: [] });
  });

  it("baseline + mesures : verdict attendu, synthèse, isolation par site", async () => {
    const site = await mkSite("Mesure");
    const other = await mkSite("Autre");
    const rec = await mkRec(site.id, "Réécrire le titre");
    const otherRec = await mkRec(other.id, "Action d'un autre site");
    await outcome(rec.id, site.id, 0, "BASELINE");
    await outcome(rec.id, site.id, 7, "NO_OBSERVED_EFFECT", { state: "NO_OBSERVED_EFFECT", baseline: { clicks: 50 }, observed: { clicks: 51 }, clickChange: 0.02 });
    await outcome(rec.id, site.id, 28, "BENEFIT", {
      state: "BENEFIT",
      baseline: { clicks: 100, impressions: 1000, position: 9 },
      observed: { clicks: 140, impressions: 1300, position: 6 },
      clickChange: 0.4,
      controlClickChange: 0.05,
    });
    await outcome(rec.id, site.id, 56, "WAITING");
    await outcome(otherRec.id, other.id, 28, "BENEFIT", { state: "BENEFIT", clickChange: 0.9 });

    const body = (await (await call(site.id)).json()) as EffectsBilan;
    expect(body.actions).toHaveLength(1);
    const a = body.actions[0]!;
    expect(a).toMatchObject({ title: "Réécrire le titre", kind: "CODE", verdict: "POSITIVE", verdictLabel: "Effet positif probable", verdictHorizon: 28 });
    expect(a.horizons.map((h) => h.status)).toEqual(["MEASURED", "MEASURED", "WAITING"]);
    expect(a.horizons[1]).toMatchObject({ clicksBefore: 100, clicksAfter: 140, positionBefore: 9, positionAfter: 6, controlClickChange: 0.05 });
    expect(body.summary).toHaveLength(1);
    expect(body.summary[0]).toMatchObject({ kind: "CODE", actions: 1, positive: 1, medianClickChange: 0.4 });
  });

  it("assessment illisible : pas d'erreur, verdict « trop tôt »", async () => {
    const site = await mkSite("Casse");
    const rec = await mkRec(site.id, "Action");
    await outcome(rec.id, site.id, 28, "BENEFIT", "{cassé");
    const res = await call(site.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as EffectsBilan;
    expect(body.actions[0]!.verdict).toBe("TOO_EARLY");
    expect(body.actions[0]!.horizons[1]).toMatchObject({ status: "INSUFFICIENT", clickChange: null });
  });
});
