import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ReportDetailDto, ReportListItemDto } from "@/components/seo/autopilote/etat-des-lieux/types";

/**
 * GET /api/seo/[siteId]/autopilote/rapports et /rapports/[weekKey] contre une VRAIE base SQLite temporaire (migrations réelles) :
 * les gestionnaires exportés sont appelés directement, comme le fait Next.
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("./rapports/route");
let oneRoute: typeof import("./rapports/[weekKey]/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autopilote-etat-"));
  const url = toUrl(join(dir, "routes.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  listRoute = await import("./rapports/route");
  oneRoute = await import("./rapports/[weekKey]/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const base = (siteId: string) => `http://localhost/api/seo/${siteId}/autopilote/rapports`;
const list = async (siteId: string, query = "") => {
  const res = await listRoute.GET(new NextRequest(`${base(siteId)}${query}`), { params: Promise.resolve({ siteId }) } as never);
  return { res, body: (await res.json()) as { reports?: ReportListItemDto[]; error?: string } };
};
const one = async (siteId: string, weekKey: string) => {
  const res = await oneRoute.GET(new NextRequest(`${base(siteId)}/${weekKey}`), { params: Promise.resolve({ siteId, weekKey }) } as never);
  return { res, body: (await res.json()) as { report?: ReportDetailDto; error?: string } };
};

const MARKDOWN = "# État des lieux\n\nTexte MARKDOWN-UNIQUE du fichier.";
const data = (weekKey: string) =>
  JSON.stringify({
    siteId: "x",
    siteName: "Alpha",
    domain: "alpha.test",
    weekKey,
    generatedAt: "2026-10-26T06:00:00.000Z",
    health: { score: 77, previous: 70, errors: 1, warnings: 2 },
    search: { clicks28d: 10, clicksPrevious28d: 5, impressions28d: 100, averagePosition: 9 },
    positions: { tracked: 3, top3: 1, top10: 2, top100: 3, visibilityDelta: 0.5 },
    recommendations: { PROPOSED: 2 },
    actionsOfTheWeek: [],
    waitingForYou: [{ id: "r", title: "À relire", reason: "CI_FAILING", prUrl: "javascript:alert(1)" }],
    manualActions: [],
    spend: { aiUsd: 0.5, dataForSeoUsd: 0 },
  });

let alpha: string;
let beta: string;

beforeEach(async () => {
  await db.prisma.autopilotStatusReport.deleteMany();
  await db.prisma.site.deleteMany();
  alpha = (await db.prisma.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await db.prisma.site.create({ data: { name: "Bêta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  const mk = (siteId: string, weekKey: string, generatedAt: string, extra: Record<string, unknown> = {}) =>
    db.prisma.autopilotStatusReport.create({
      data: { siteId, weekKey, generatedAt: new Date(generatedAt), data: data(weekKey), markdown: MARKDOWN, fileName: `${generatedAt.slice(0, 10)}-etat-des-lieux.md`, ...extra },
    });
  await mk(alpha, "2026-W42", "2026-10-12T06:00:00.000Z", { publishState: "MERGED", publishPrUrl: "https://github.com/o/r/pull/1", publishedAt: new Date("2026-10-13T08:00:00.000Z") });
  await mk(alpha, "2026-W44", "2026-10-26T06:00:00.000Z", { publishState: "FAILED", publishError: "echec avec token ghp_abcdefghijklmnopqrstuvwxyz0123456789 dedans" });
  await mk(alpha, "2026-W43", "2026-10-19T06:00:00.000Z", { publishState: "PR_OPEN", publishPrUrl: "https://github.com/o/r/pull/2" });
  await mk(beta, "2026-W44", "2026-10-26T06:30:00.000Z", { publishState: "SKIPPED" });
});

describe("GET /rapports", () => {
  it("historique du site : plus récent d'abord, no-store, sans Markdown ni chiffres", async () => {
    const { res, body } = await list(alpha);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.reports!.map((r) => r.weekKey)).toEqual(["2026-W44", "2026-W43", "2026-W42"]);
    expect(Object.keys(body.reports![0]).sort()).toEqual(["fileName", "generatedAt", "publish", "weekKey"]);
    expect(JSON.stringify(body)).not.toContain("MARKDOWN-UNIQUE");
    expect(JSON.stringify(body)).not.toContain("health");
    expect(body.reports!.map((r) => r.publish.state)).toEqual(["FAILED", "PR_OPEN", "MERGED"]);
    expect(body.reports![1].publish.prUrl).toBe("https://github.com/o/r/pull/2");
  });

  it("ne mélange pas les sites", async () => {
    const { body } = await list(beta);
    expect(body.reports!.map((r) => r.publish.state)).toEqual(["SKIPPED"]);
  });

  it("site sans rapport : liste vide", async () => {
    const gamma = (await db.prisma.site.create({ data: { name: "Gamma", domain: "gamma.test", scopeValue: "gamma.test" } })).id;
    const { res, body } = await list(gamma);
    expect(res.status).toBe(200);
    expect(body.reports).toEqual([]);
  });

  it("limit borne la liste ; valeur invalide : 400", async () => {
    expect((await list(alpha, "?limit=2")).body.reports).toHaveLength(2);
    expect((await list(alpha, "?limit=0")).res.status).toBe(400);
    expect((await list(alpha, "?limit=abc")).res.status).toBe(400);
    expect((await list(alpha, "?limit=201")).res.status).toBe(400);
  });

  it("site inconnu : 404 JSON", async () => {
    const { res, body } = await list("inconnu");
    expect(res.status).toBe(404);
    expect(body.error).toBe("Site introuvable.");
  });

  it("message d'échec re-masqué", async () => {
    const { body } = await list(alpha);
    expect(body.reports![0].publish.error).toContain("echec");
    expect(JSON.stringify(body)).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });
});

describe("GET /rapports/[weekKey]", () => {
  it("un rapport complet : chiffres relus, versement, Markdown", async () => {
    const { res, body } = await one(alpha, "2026-W43");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const r = body.report!;
    expect(Object.keys(r).sort()).toEqual(["fileName", "generatedAt", "markdown", "publish", "report", "siteId", "weekKey"]);
    expect(r.siteId).toBe(alpha);
    expect(r.markdown).toBe(MARKDOWN);
    expect(r.publish).toMatchObject({ state: "PR_OPEN", prUrl: "https://github.com/o/r/pull/2" });
    expect(r.report.health).toEqual({ score: 77, previous: 70, errors: 1, warnings: 2 });
    expect(r.report.waiting[0]).toMatchObject({ title: "À relire", prUrl: null });
    expect(r.report.ga4).toBeNull();
  });

  it("échec de versement : message masqué", async () => {
    const { body } = await one(alpha, "2026-W44");
    expect(body.report!.publish.state).toBe("FAILED");
    expect(body.report!.publish.error).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("semaine inconnue, semaine mal formée ou semaine d'un autre site : 404", async () => {
    expect((await one(alpha, "2026-W01")).res.status).toBe(404);
    expect((await one(alpha, "n-importe-quoi")).res.status).toBe(404);
    expect((await one(beta, "2026-W43")).res.status).toBe(404);
  });

  it("site inconnu : 404 JSON", async () => {
    const { res, body } = await one("inconnu", "2026-W44");
    expect(res.status).toBe(404);
    expect(body.error).toBe("Site introuvable.");
  });

  it("JSON de données corrompu : 200 avec un rapport vide, jamais une 500", async () => {
    await db.prisma.autopilotStatusReport.update({ where: { siteId_weekKey: { siteId: alpha, weekKey: "2026-W43" } }, data: { data: "{cassé" } });
    const { res, body } = await one(alpha, "2026-W43");
    expect(res.status).toBe(200);
    expect(body.report!.report.health).toBeNull();
    expect(body.report!.markdown).toBe(MARKDOWN);
  });
});
