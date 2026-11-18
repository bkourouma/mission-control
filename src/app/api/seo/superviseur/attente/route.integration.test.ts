import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";

/** GET /api/seo/superviseur/attente contre une VRAIE base SQLite temporaire (migrations réelles). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-superviseur-attente-"));
  const url = toUrl(join(dir, "attente.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function seed(opts: { linkRepo: boolean; prOpen: number; approved: number; kind?: string; manual?: boolean }) {
  const p = db.prisma;
  await p.autopilotEvent.deleteMany();
  await p.seoActionRun.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.claudeRun.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.site.deleteMany();
  const { saveGlobalPolicy } = await import("@/lib/seo/autopilote/politique");
  await saveGlobalPolicy({ authMode: "API" }, "USER");
  const site = await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } });
  if (opts.linkRepo) {
    const project = await p.project.create({ data: { name: "Alpha web" } });
    await p.projectRepo.create({ data: { projectId: project.id, fullName: "acme/alpha", siteId: site.id } });
  }
  const make = (status: string, n: number, kind = "CODE") =>
    Array.from({ length: n }, (_, i) => ({
      siteId: site.id,
      source: "AUDIT",
      fingerprint: `${status}-${kind}-${i}`,
      title: `Reco ${status} ${i}`,
      kind,
      status,
    }));
  await p.seoRecommendation.createMany({ data: [...make("PR_OPEN", opts.prOpen), ...make("APPROVED", opts.approved, opts.kind ?? "CODE")] });
  if (!opts.manual) {
    const ids = await p.seoRecommendation.findMany({ where: { status: "APPROVED" }, select: { id: true } });
    await p.autopilotRecState.createMany({ data: ids.map((r) => ({ recommendationId: r.id, approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH" })) });
  }
  return site;
}

const call = async () => {
  const res = await route.GET();
  return { res, body: (await res.json()) as AttenteDto };
};

describe("GET /api/seo/superviseur/attente", () => {
  beforeEach(() => undefined);

  it("plafond de PR ouvertes atteint : raison principale OPEN_PRS_CAP, file vide", async () => {
    await seed({ linkRepo: true, prOpen: 5, approved: 3 });
    const { res, body } = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(body.approvedWaiting).toBe(3);
    expect(body.main?.reason.code).toBe("OPEN_PRS_CAP");
    expect(body.main?.count).toBe(3);
    expect(body.main?.reason.label).toContain("5 sur 5");
    expect(Object.keys(body.byRecommendation)).toHaveLength(3);
    expect(body.queue).toEqual({ queued: 0, running: 0, oldestQueuedAt: null });
    expect(body.prOpen).toBe(5);
    expect(body.sites).toHaveLength(1);
    expect(body.sites[0]).toMatchObject({ siteName: "Alpha", approved: 3, openPrs: 5, maxOpenPrs: 5 });
  });

  it("type non CODE : pas bloqué par le plafond de PR, raison UNKNOWN", async () => {
    await seed({ linkRepo: true, prOpen: 5, approved: 2, kind: "WORDPRESS_DRAFT" });
    const { body } = await call();
    expect(body.approvedWaiting).toBe(2);
    expect(body.main?.reason.code).toBe("UNKNOWN");
  });

  it("approbation à la main : MANUAL_APPROVAL ; tâche EXTERNAL_MANUAL exclue du compte", async () => {
    await seed({ linkRepo: true, prOpen: 5, approved: 2, manual: true });
    await db.prisma.seoRecommendation.create({
      data: { siteId: (await db.prisma.site.findFirstOrThrow()).id, source: "AUDIT", fingerprint: "manuel-1", title: "À la main", kind: "EXTERNAL_MANUAL", status: "APPROVED" },
    });
    const { body } = await call();
    expect(body.approvedWaiting).toBe(2);
    expect(body.main?.reason.code).toBe("MANUAL_APPROVAL");
  });

  it("aucune approuvée : main null", async () => {
    await seed({ linkRepo: true, prOpen: 0, approved: 0 });
    const { body } = await call();
    expect(body).toMatchObject({ approvedWaiting: 0, main: null, reasons: [], sites: [] });
  });
});
