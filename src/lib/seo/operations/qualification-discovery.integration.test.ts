import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let dir: string; let db: typeof import("@/lib/db"); let qualification: typeof import("./qualification");
const now = new Date("2026-11-20T12:00:00Z"); const sha = "a".repeat(40);
beforeAll(async () => {
  const parent = resolve(".next/implementation"); mkdirSync(parent, { recursive: true }); dir = mkdtempSync(join(parent, "discovery-"));
  const file = join(dir, "data.db"); writeFileSync(file, ""); process.env.DATABASE_URL = `file:${file.replace(/\\/g, "/")}`;
  const env = { ...process.env }; for (const key of Object.keys(env)) if (key.startsWith("VITEST") || key === "NODE_OPTIONS") delete env[key];
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env, stdio: "pipe" });
  db = await import("@/lib/db"); qualification = await import("./qualification");
}, 120_000);
afterAll(async () => { await db?.prisma.$disconnect(); if (dir) rmSync(dir, { recursive: true, force: true }); });

const file = (text: string) => ({ size: text.length, content: Buffer.from(text).toString("base64") });
const github: typeof fetch = async (url, init) => {
  expect(init?.method ?? "GET").toBe("GET"); // A qualification never triggers deployment or changes the remote repository.
  const u = new URL(String(url));
  if (u.pathname === "/user/repos") return Response.json([{ full_name: "owner/proved", homepage: "https://new.example.test", default_branch: "main" }]);
  if (u.pathname === "/repos/owner/proved") return Response.json({ default_branch: "main" });
  if (u.pathname === "/repos/owner/proved/commits/main") return Response.json({ sha });
  if (u.pathname === "/repos/owner/proved/contents/package.json") return Response.json(file(JSON.stringify({ scripts: { build: "next build", test: "vitest run" }, dependencies: { next: "16" } })));
  if (u.pathname === "/repos/owner/proved/actions/workflows") return Response.json({ workflows: [{ name: "CI", path: ".github/workflows/ci.yml" }, { name: "Deploy", path: ".github/workflows/deploy.yml" }] });
  if (u.pathname === "/repos/owner/proved/actions/runs") return Response.json({ workflow_runs: [{ id: 1, workflow_id: 1, head_sha: sha, conclusion: "success", name: "CI", path: ".github/workflows/ci.yml", updated_at: now.toISOString() }, { id: 2, workflow_id: 2, head_sha: sha, conclusion: "success", name: "Deploy", path: ".github/workflows/deploy.yml", updated_at: now.toISOString() }] });
  if (u.pathname === "/repos/owner/proved/actions/runs/1/jobs") return Response.json({ jobs: [{ name: "checks", conclusion: "success", steps: [{ name: "Run npm test", conclusion: "success" }] }] });
  if (u.pathname === "/repos/owner/proved/actions/runs/2/jobs") return Response.json({ jobs: [{ name: "deploy", conclusion: "success", steps: [{ name: "docker compose up", conclusion: "success" }] }] });
  if (u.pathname === "/repos/owner/proved/contents/.github/workflows/deploy.yml") return Response.json(file("name: Deploy\njobs:\n  deploy:\n    steps:\n      - run: docker compose up -d\n"));
  throw new Error(`Unexpected qualification request ${u.pathname}`);
};
const discoveryDeps = {
  publicPage: async () => ({ url: "https://new.example.test/", status: 200, headers: { "x-commit-sha": sha }, html: '<html lang="ar"><script src="/_next/static/main.js"></script></html>' }),
  analytics: async () => ({ gsc: [{ value: "sc-domain:new.example.test", permission: "siteOwner" }], ga4: [{ value: "123", uri: "https://new.example.test/", measurementId: "G-NEW123456" }], umami: [], limitations: [] }),
};

describe("new-site qualification and safe reconciliation", () => {
  it("discovers and links a new repository and properties, verifies the isolated chain and persists provenance idempotently", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Nouveau site", domain: "new.example.test", scopeValue: "new.example.test", language: "fr" } });
    const ready = await qualification.refreshSiteReadiness(site.id, { now, fetch: github, token: "not-logged", discoveryDeps });
    expect(JSON.parse(ready.blockers)).toEqual([]); expect(ready.chainSha).toBe(sha); expect(ready.headSha).toBe(sha);
    expect(ready.repository).toBe("owner/proved"); expect(JSON.parse(ready.languages)).toEqual(["ar", "fr"]);
    const connection = JSON.parse(ready.connections); expect(connection.gsc.configured).toBe(true); expect(connection.gsc.verified).toBe(false);
    expect(connection.discovery.reconciled).toEqual(["gscProperty", "ga4PropertyId", "project", "repository"]);
    expect(connection.discovery.observations.some((o: { kind: string; value: string; state: string }) => o.kind === "DEPLOYMENT" && o.value === "GITHUB_ACTIONS_CONTAINER" && o.state === "CONFIRMED")).toBe(true);
    expect(await p.projectRepo.count({ where: { siteId: site.id } })).toBe(1); expect(await p.project.count()).toBe(1);
    expect((await p.projectRepo.findUniqueOrThrow({ where: { fullName: "owner/proved" } })).defaultBranch).toBe("main");
    const { saveSiteCapability } = await import("./capacites");
    // The discovered association becomes eligible only after the existing exact-SHA chain passed.
    await saveSiteCapability(site.id, { capability: "CODE", enabled: true }, now);
    await qualification.refreshSiteReadiness(site.id, { now, fetch: github, token: "not-logged", discoveryDeps });
    expect(await p.project.count()).toBe(1); expect(await p.projectRepo.count()).toBe(1);
    await p.site.update({ where: { id: site.id }, data: { ga4PropertyId: "999" } });
    const contradicted = await qualification.refreshSiteReadiness(site.id, { now, fetch: github, token: "not-logged", discoveryDeps });
    expect((await p.site.findUniqueOrThrow({ where: { id: site.id } })).ga4PropertyId).toBe("999");
    expect(JSON.parse(contradicted.blockers).some((b: string) => b.includes("contredite"))).toBe(true);
  });
  it("does not qualify or create a project on declared names and unproved public version", async () => {
    const p = db.prisma; const site = await p.site.create({ data: { name: "Nouveau site", domain: "unproved.example.test", scopeValue: "unproved.example.test" } });
    const ready = await qualification.refreshSiteReadiness(site.id, { now, token: null, discoveryDeps: { publicPage: async () => ({ url: "https://unproved.example.test/", status: 200, headers: {}, html: "<html lang='en'>" }), analytics: async () => ({ gsc: [], ga4: [], umami: [], limitations: [] }) } });
    expect(ready.repository).toBeNull(); expect(JSON.parse(ready.blockers).length).toBeGreaterThan(0); expect(await p.project.count()).toBe(1);
    const { saveSiteCapability } = await import("./capacites");
    await expect(saveSiteCapability(site.id, { capability: "CODE", enabled: true })).rejects.toThrow("Qualification");
  });
});
