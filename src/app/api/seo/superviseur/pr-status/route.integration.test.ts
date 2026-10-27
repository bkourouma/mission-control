import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Route du suivi des PR : jeton, taille, validation, application contre une VRAIE base SQLite temporaire. */

const TOKEN = "jeton-agent-de-test";
let dir: string;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/seo/superviseur/store");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-prstatus-route-"));
  const url = "file:" + join(dir, "route.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  process.env.AGENT_TOKEN = TOKEN;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  store = await import("@/lib/seo/superviseur/store");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.site.deleteMany();
});

const REPO = "bkourouma/abracodabra";
const pr = (over: Record<string, unknown> = {}) => ({
  repo: REPO,
  number: 8,
  url: `https://github.com/${REPO}/pull/8`,
  title: "Ajouter une page",
  branch: "claude/issue-7",
  draft: false,
  state: "OPEN",
  ci: { state: "SUCCESS", pending: 0, failedChecks: [] },
  hasConflicts: false,
  reviews: { decision: "NONE" },
  runId: null,
  issueNumber: 7,
  status: "OPEN",
  ...over,
});
const post = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }, raw?: string) =>
  route.POST(new Request("http://dashboard.test/api/seo/superviseur/pr-status", { method: "POST", headers, body: raw ?? JSON.stringify(body) }));

async function seed() {
  const site = await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com" } });
  const run = await db.prisma.claudeRun.create({ data: { kind: "ISSUE", repo: REPO, title: "Issue", status: "SUCCESS", issueNumber: 7 } });
  const { recommendation } = await store.upsertRecommendation({ siteId: site.id, source: "AUDIT", key: "k", title: "Ajouter une page" });
  await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { status: "IN_PROGRESS", claudeRunId: run.id } });
  return recommendation.id;
}

describe("authentification", () => {
  it("401 sans jeton et avec un faux jeton, avant toute lecture du corps", async () => {
    const res = await post({ version: 1, pullRequests: [] }, {});
    expect(res.status).toBe(401);
    const bad = await post({ version: 1, pullRequests: [] }, { authorization: "Bearer faux" });
    expect(bad.status).toBe(401);
    // Corps illisible + pas de jeton : 401 et non 400.
    expect((await post(null, {}, "{pas du json")).status).toBe(401);
  });

  it("503 si AGENT_TOKEN n'est pas configuré", async () => {
    vi.resetModules();
    const saved = process.env.AGENT_TOKEN;
    delete process.env.AGENT_TOKEN;
    try {
      const fresh = await import("./route");
      const res = await fresh.POST(new Request("http://dashboard.test/x", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: "{}" }));
      expect(res.status).toBe(503);
    } finally {
      process.env.AGENT_TOKEN = saved;
      vi.resetModules();
    }
  });
});

describe("corps", () => {
  it("400 si version ≠ 1, si le JSON est illisible ou le corps invalide", async () => {
    expect((await post({ version: 2, pullRequests: [] })).status).toBe(400);
    expect((await post({ pullRequests: [] })).status).toBe(400);
    expect((await post(null, undefined, "{pas du json")).status).toBe(400);
    expect((await post({ version: 1, pullRequests: "x" })).status).toBe(400);
    expect((await post({ version: 1, pullRequests: [pr({ repo: "pas un depot" })] })).status).toBe(400);
    expect((await post({ version: 1, pullRequests: [pr({ status: "INCONNU" })] })).status).toBe(400);
    expect((await post({ version: 1, pullRequests: Array.from({ length: 501 }, () => pr()) })).status).toBe(400);
  });

  it("413 si le corps dépasse 2 Mo", async () => {
    const big = JSON.stringify({ version: 1, pullRequests: [], padding: "x".repeat(2 * 1024 * 1024 + 10) });
    const res = await post(null, { authorization: `Bearer ${TOKEN}` }, big);
    expect(res.status).toBe(413);
  });

  it("200 nominal : { ok, received, matched, updated, ignored }, champs inconnus ignorés", async () => {
    const id = await seed();
    const res = await post({ version: 1, generatedAt: "2026-10-27T10:00:00.000Z", source: "relay-pr-follow", inconnu: true, pullRequests: [{ ...pr(), futur: 1 }, pr({ number: 99, url: `https://github.com/${REPO}/pull/99`, issueNumber: 55 })] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, received: 2, matched: 1, updated: 1, ignored: 1 });
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status).toBe("PR_OPEN");
    // Rejouer : rien ne change.
    const again = await (await post({ version: 1, pullRequests: [pr(), pr({ number: 99, url: `https://github.com/${REPO}/pull/99`, issueNumber: 55 })] })).json();
    expect(again).toMatchObject({ updated: 0, matched: 1, ignored: 1 });
  });

  it("200 avec pullRequests vide, integrations absent ou présent", async () => {
    expect(await (await post({ version: 1, pullRequests: [] })).json()).toEqual({ ok: true, received: 0, matched: 0, updated: 0, ignored: 0 });
    const id = await seed();
    await post({ version: 1, pullRequests: [pr()] });
    const res = await post({ version: 1, pullRequests: [], integrations: [{ repo: REPO, branch: "integration/x", verdict: "READY_TO_MERGE", previewUrl: "https://preview.example.com", pullRequests: [8] }] });
    expect(res.status).toBe(200);
    expect((await res.json()).updated).toBe(1);
    expect(await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "READY_TO_MERGE", integrationState: "PREVIEW_READY" });
    expect((await post({ version: 1, pullRequests: [], integrations: Array.from({ length: 51 }, () => ({})) })).status).toBe(400);
  });

  it("une entrée d'intégration invalide est signalée sans faire échouer la réponse", async () => {
    const res = await post({ version: 1, pullRequests: [], integrations: [{ repo: REPO, branch: "b", verdict: "READY_TO_MERGE", previewUrl: "ftp://x", pullRequests: [8] }] });
    expect(res.status).toBe(200);
    expect((await res.json()).errors).toHaveLength(1);
  });
});
