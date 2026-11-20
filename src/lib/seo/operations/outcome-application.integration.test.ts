import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Executor } from "../superviseur/executeurs/types";

let folder: string;
let db: typeof import("@/lib/db");
const start = new Date("2026-11-01T00:00:00Z");
const day = 86_400_000;
beforeAll(async () => {
  const parent = resolve(".next/implementation"); mkdirSync(parent, { recursive: true });
  folder = mkdtempSync(join(parent, "outcome-application-"));
  const file = join(folder, "test.db"); writeFileSync(file, "");
  process.env.DATABASE_URL = "file:" + file.replaceAll("\\", "/");
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("VITEST") || key === "NODE_OPTIONS") delete env[key];
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env, stdio: "pipe" });
  db = await import("@/lib/db");
}, 120_000);
afterAll(async () => { await db?.prisma.$disconnect(); if (folder) rmSync(folder, { recursive: true, force: true }); });

it("raccorde application, référence avant exécution, contrôle technique, horizons visibles et mesure J7 sans reconstruire la référence", async () => {
  const p = db.prisma;
  const { applyRecommendation } = await import("../superviseur/executeurs/appliquer");
  const { runPostDeployChecks } = await import("../autopilote/controle-en-ligne");
  const { runOutcomeMeasurements } = await import("./effets");
  const { loadOperations } = await import("./tableau");
  const site = await p.site.create({ data: { name: "Application isolée", domain: "outcome.example", scopeValue: "outcome.example" } });
  const project = await p.project.create({ data: { name: "Test sans GitHub" } });
  await p.projectRepo.create({ data: { projectId: project.id, fullName: "fixture/outcome", siteId: site.id, defaultBranch: "main" } });
  const rec = await p.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", sourceRef: "title-missing", fingerprint: "application-flow", title: "Titre absent", pageUrl: "https://outcome.example/", kind: "CODE" } });
  for (let i = 0; i < 28; i++) await p.gscPageDay.create({ data: { siteId: site.id, page: "https://outcome.example/", date: new Date(start.getTime() - (i + 3) * day).toISOString().slice(0, 10), clicks: 10, impressions: 100, positionSum: 500 } });
  let immutableSnapshot = "";
  const executor: Executor = {
    kind: "CODE", check: async () => {},
    run: async () => {
      const before = await p.seoOutcome.findUniqueOrThrow({ where: { recommendationId_horizonDays: { recommendationId: rec.id, horizonDays: 0 } } });
      expect(before.baselineAt).toEqual(start);
      expect(JSON.parse(before.snapshot).gsc).toHaveLength(28);
      immutableSnapshot = before.snapshot;
      return { type: "waiting", keepActionRunOpen: true, summary: "Interface externe simulée : CI et déploiement restent à contrôler." };
    },
  };
  const applied = await applyRecommendation(rec.id, { now: () => start, executors: { CODE: executor } });
  expect(applied.status).toBe("IN_PROGRESS");
  expect(await p.seoOutcome.count({ where: { recommendationId: rec.id } })).toBe(1);
  // Seule la frontière GitHub/déploiement est simulée. Application, contrôle HTTP,
  // transitions, persistance et moteur d'effets sont les vrais services.
  await p.seoRecommendation.update({ where: { id: rec.id }, data: { status: "DEPLOYING" } });
  await p.autopilotRecState.create({ data: { recommendationId: rec.id, mergedBy: "AUTOPILOT", mergedAt: start, mergeCommitSha: "a".repeat(40), deployState: "SUCCEEDED", deployFinishedAt: start, postDeployState: "PENDING" } });
  const checkedAt = new Date(start.getTime() + 120_000);
  const fetcher = (async (url: string | URL | Request) => {
    const path = new URL(String(url)).pathname;
    return new Response(path === "/robots.txt" ? "User-agent: *\nAllow: /" : path === "/sitemap.xml" ? '<urlset><url><loc>https://outcome.example/</loc></url></urlset>' : '<html><head><title>Gestion de l’établissement</title><link rel="canonical" href="https://outcome.example/"></head><body><h1>Gestion de l’établissement</h1></body></html>', { status: 200 });
  }) as typeof fetch;
  const check = await runPostDeployChecks({ now: checkedAt }, { fetch: fetcher, resolve: async () => ["8.8.8.8"] });
  expect(check.errors).toEqual([]); expect(check.processed).toBe(1);
  expect((await p.seoRecommendation.findUniqueOrThrow({ where: { id: rec.id } })).status).toBe("DONE");
  await runOutcomeMeasurements(checkedAt);
  const waiting = await p.seoOutcome.findMany({ where: { recommendationId: rec.id, horizonDays: { gt: 0 } }, orderBy: { horizonDays: "asc" } });
  expect(waiting.map((o) => o.horizonDays)).toEqual([7, 28, 56]);
  expect(waiting[0]).toMatchObject({ state: "WAITING", dueAt: new Date(checkedAt.getTime() + 10 * day) });
  expect((await loadOperations(site.id)).outcomes).toHaveLength(4);
  for (let i = 1; i <= 7; i++) await p.gscPageDay.create({ data: { siteId: site.id, page: "https://outcome.example/", date: new Date(checkedAt.getTime() + i * day).toISOString().slice(0, 10), clicks: 20, impressions: 100, positionSum: 300 } });
  await runOutcomeMeasurements(new Date(checkedAt.getTime() + 11 * day));
  const measured = await p.seoOutcome.findUniqueOrThrow({ where: { recommendationId_horizonDays: { recommendationId: rec.id, horizonDays: 7 } } });
  expect(measured.state).toBe("BENEFIT");
  expect(JSON.parse(measured.assessment!).causalAttribution).toBe(false);
  expect((await p.seoOutcome.findUniqueOrThrow({ where: { recommendationId_horizonDays: { recommendationId: rec.id, horizonDays: 0 } } })).snapshot).toBe(immutableSnapshot);
}, 30_000);
