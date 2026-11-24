import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Routes « appliquer », « fait » et « journal » du superviseur SEO contre une VRAIE base SQLite temporaire, avec les exécuteurs réels
 * (CODE : demande déposée en base seulement, le relais n'existe pas ici ; manuel : marche à suivre ; aucun appel réseau, GitHub,
 * Claude, OpenRouter ni WordPress). Le 401 est celui du garde d'entrée, comme pour toutes les routes SEO.
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const INGEST_TOKEN = "jeton-de-test-ingestion";
vi.mock("@/lib/dataforseo/client", () => ({ tryCreateDataForSeoClient: () => null }));

let dir: string;
let db: typeof import("@/lib/db");
let appliquer: typeof import("./route");
let fait: typeof import("../fait/route");
let journalRoute: typeof import("../journal/route");
let ingest: typeof import("@/app/api/ingest/runs/[id]/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-superv-routes-"));
  writeFileSync(join(dir, "routes.db"), "");
  const url = toUrl(join(dir, "routes.db"));
  process.env.DATABASE_URL = url;
  process.env.INGEST_TOKEN = INGEST_TOKEN;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  appliquer = await import("./route");
  fait = await import("../fait/route");
  journalRoute = await import("../journal/route");
  ingest = await import("@/app/api/ingest/runs/[id]/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.seoAutopilot.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => vi.unstubAllEnvs());

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const post = (path: string) => new NextRequest(`http://localhost${path}`, { method: "POST" });
const apply = (id: string) => appliquer.POST(post(`/api/seo/superviseur/recommandations/${id}/appliquer`), ctx(id));
const markDone = (id: string) => fait.POST(post(`/api/seo/superviseur/recommandations/${id}/fait`), ctx(id));
const journal = (id: string) => journalRoute.GET(new NextRequest(`http://localhost/api/seo/superviseur/recommandations/${id}/journal`), ctx(id));

async function mkSite(umami: string | null = null) {
  return db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", gscProperty: "sc-domain:exemple.com", umamiWebsiteId: umami } });
}
const mkReco = (siteId: string, kind: string, extra: Record<string, unknown> = {}) =>
  db.prisma.seoRecommendation.create({
    data: { siteId, source: "AUDIT", fingerprint: "fp-" + Math.random(), title: "Soumettre le sitemap dans Search Console", detail: "Le sitemap n'est pas déclaré.", kind, ...extra },
  });
async function mkRepo(umami: string, extra: Record<string, unknown> = {}) {
  const project = await db.prisma.project.create({ data: { name: "Site Exemple" } });
  return db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "demo/exemple", siteId: umami, ...extra } });
}

describe("POST appliquer", () => {
  it("404 : recommandation inconnue", async () => {
    const res = await apply("inconnue");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ ok: false, code: "INTROUVABLE" });
  });

  it("200 : marche à suivre (action à faire soi-même) -> IN_PROGRESS avec un journal lisible ; un second clic -> 409", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, "EXTERNAL_MANUAL");
    const res = await apply(reco.id);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, status: "IN_PROGRESS" });
    expect(typeof body.actionRunId).toBe("string");
    expect(body.recommendation).toMatchObject({ id: reco.id, status: "IN_PROGRESS", site: { name: "Exemple" } });
    expect(typeof body.recommendation.createdAt).toBe("string");

    const second = await apply(reco.id);
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ ok: false, code: "DEJA_EN_COURS" });

    const j = await (await journal(reco.id)).json();
    expect(j.recommendation).toMatchObject({ id: reco.id, status: "IN_PROGRESS", kind: "EXTERNAL_MANUAL" });
    expect(j.runs).toHaveLength(1);
    expect(j.runs[0]).toMatchObject({ id: body.actionRunId, status: "SUCCEEDED", statusLabel: "Réussie" });
    expect(j.runs[0].log).toContain("search.google.com/search-console");
  });

  it("422 : modification du site sans dépôt relié -> message clair, recommandation en échec", async () => {
    const site = await mkSite("umami-1");
    const reco = await mkReco(site.id, "CODE");
    const res = await apply(reco.id);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, code: "PREREQUIS_MANQUANT" });
    expect(body.error).toContain("Reliez d'abord le dépôt GitHub du site");
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).status).toBe("FAILED");
  });

  it("422 : plafond de pull requests atteint -> la recommandation reste approuvée", async () => {
    const site = await mkSite("umami-1");
    await mkRepo("umami-1", { openPrs: 5, syncedAt: new Date() });
    const reco = await mkReco(site.id, "CODE");
    const res = await apply(reco.id);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ ok: false, code: "PLAFOND_ATTEINT" });
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).status).toBe("APPROVED");
    expect(await db.prisma.claudeRun.count()).toBe(0);
  });

  it("200 : modification du site -> run Claude en file relié, IN_PROGRESS ; puis la PR ouverte rapportée par le relais -> PR_OPEN", async () => {
    const site = await mkSite("umami-1");
    await mkRepo("umami-1");
    const reco = await mkReco(site.id, "CODE");
    const res = await apply(reco.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "IN_PROGRESS" });
    const row = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(row.claudeRunId).not.toBeNull();
    const run = await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: row.claudeRunId! } });
    expect(run).toMatchObject({ repo: "demo/exemple", status: "QUEUED" });
    expect(run.body).toContain("Garde-fous");

    // Le relais rapporte la fin du run avec la pull request (route d'ingestion, accroche du lot 3).
    const report = await ingest.POST(
      new NextRequest(`http://localhost/api/ingest/runs/${run.id}`, {
        method: "POST",
        headers: { authorization: `Bearer ${INGEST_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ status: "SUCCESS", branch: "claude/issue-7", prUrl: "https://github.com/demo/exemple/pull/42" }),
      }),
      { params: Promise.resolve({ id: run.id }) } as never,
    );
    expect(report.status).toBe(200);
    const after = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(after).toMatchObject({ status: "PR_OPEN", prUrl: "https://github.com/demo/exemple/pull/42", prNumber: 42, prState: "OPEN" });
    const [action] = await db.prisma.seoActionRun.findMany({ where: { recommendationId: reco.id } });
    expect(action.status).toBe("SUCCEEDED");
  });

  it("un run Claude en échec rapporté par le relais -> la recommandation passe en FAILED avec l'erreur", async () => {
    const site = await mkSite("umami-1");
    await mkRepo("umami-1");
    const reco = await mkReco(site.id, "CODE");
    await apply(reco.id);
    const { claudeRunId } = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    await ingest.POST(
      new NextRequest(`http://localhost/api/ingest/runs/${claudeRunId}`, {
        method: "POST",
        headers: { authorization: `Bearer ${INGEST_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ status: "FAILED", error: "build cassé" }),
      }),
      { params: Promise.resolve({ id: claudeRunId! }) } as never,
    );
    const after = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(after.status).toBe("FAILED");
    expect(after.lastError).toContain("build cassé");
  });

  it("200 : site sans identifiant Umami, dépôt relié sous l'identifiant du site -> run Claude en file (même clé que les mots-clés)", async () => {
    const site = await mkSite(null);
    await mkRepo(site.id);
    const reco = await mkReco(site.id, "CODE");
    const res = await apply(reco.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "IN_PROGRESS" });
    expect((await db.prisma.claudeRun.findFirstOrThrow()).repo).toBe("demo/exemple");
  });

  it("409 : statut qui ne permet plus d'appliquer (rejetée)", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, "EXTERNAL_MANUAL", { status: "DISMISSED" });
    const res = await apply(reco.id);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, code: "STATUT_REFUSE" });
  });
});

describe("POST fait", () => {
  it("200 : marche à suivre faite -> DONE ; 404 inconnue ; 409 pour une modification du site", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, "EXTERNAL_MANUAL");
    expect((await apply(reco.id)).status).toBe(200);
    const res = await markDone(reco.id);
    expect(res.status).toBe(200);
    const fait = await res.json();
    expect(fait).toMatchObject({ ok: true, status: "DONE", recommendation: { id: reco.id, status: "DONE", site: { name: "Exemple", domain: "exemple.com", archived: false } } });
    expect(typeof fait.recommendation.updatedAt).toBe("string");
    expect(fait.recommendation.decidedAt).not.toBeNull();
    expect(typeof fait.actionRunId).toBe("string");

    expect((await markDone("inconnue")).status).toBe(404);
    const code = await mkReco(site.id, "CODE", { status: "IN_PROGRESS" });
    const refused = await markDone(code.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: "TYPE_REFUSE" });
  });
});

describe("relevé de positions (EXTERNAL_AUTO) : absence du fournisseur", () => {
  it("refuse de conclure à une mesure obtenue sans DataForSEO configuré", async () => {
    const site = await mkSite();
    const reco = await mkReco(site.id, "EXTERNAL_AUTO", { source: "POSITIONS", title: "Relever à nouveau les positions des mots-clés suivis" });
    const res = await apply(reco.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "FAILED" });
    const j = await (await journal(reco.id)).json();
    expect(j.runs[0].log).toContain("DataForSEO");
    expect(j.runs[0].status).toBe("FAILED");

    const done = await markDone(reco.id);
    expect(done.status).toBe(409);
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).status).toBe("FAILED");
  });
});

describe("GET journal", () => {
  it("404 : recommandation inconnue ; 200 sans exécution : liste vide", async () => {
    expect((await journal("inconnue")).status).toBe(404);
    const site = await mkSite();
    const reco = await mkReco(site.id, "EXTERNAL_MANUAL");
    const res = await journal(reco.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, runs: [], recommendation: { statusLabel: "À examiner" } });
  });
});

describe("authentification : même garde d'entrée que les autres routes SEO", () => {
  it.each([
    ["POST", "appliquer"],
    ["POST", "fait"],
    ["GET", "journal"],
  ])("401 sans session sur %s /%s", async (method, suffix) => {
    vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
    vi.stubEnv("ENCRYPTION_KEY", "cle");
    const { proxy } = await import("@/proxy");
    const res = proxy(new NextRequest(`http://dashboard.test/api/seo/superviseur/recommandations/abc/${suffix}`, { method }));
    expect(res.status).toBe(401);
  });
});
