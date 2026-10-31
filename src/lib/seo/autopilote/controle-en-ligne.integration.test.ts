import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SiteBaselineSnapshot } from "./types";

/**
 * Contrôle après mise en ligne contre une VRAIE base SQLite temporaire et un serveur HTTP local (aucun appel réseau réel).
 * Le domaine du site est « 127.0.0.1:<port> » et l'option `allowLocalSites` autorise ce serveur (http local).
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let c: typeof import("./controle-en-ligne");
let st: typeof import("./etat-reco");

let server: Server;
let domain = "";
let hits = 0;
let mode: "good" | "bad" | "preexisting" | "page404" = "good";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-controle-"));
  const url = toUrl(join(dir, "controle.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  c = await import("./controle-en-ligne");
  st = await import("./etat-reco");

  server = createServer((req, res) => {
    hits++;
    const u = req.url ?? "/";
    if (u === "/sitemap.xml") {
      res.end("<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>");
    } else if (u === "/robots.txt") {
      res.end("User-agent: *\nAllow: /\n");
    } else if (u === "/" || u === "/page") {
      if (mode === "page404" && u === "/page") {
        res.statusCode = 404;
        res.end("introuvable");
      } else if (mode === "bad") {
        res.statusCode = u === "/page" ? 500 : 200;
        res.end(u === "/page" ? "erreur" : "<html><head></head><body></body></html>");
      } else if (mode === "preexisting" && u === "/") {
        res.statusCode = 500;
        res.end("erreur déjà là avant");
      } else {
        res.end(`<html><head><title>Page ${u}</title></head><body><h1>Titre</h1></body></html>`);
      }
    } else {
      res.statusCode = 404;
      res.end("introuvable");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  domain = `127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  mode = "good";
  hits = 0;
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.site.deleteMany();
});

const FINISHED = new Date("2026-10-31T10:00:00.000Z");
const at = (seconds: number) => new Date(FINISHED.getTime() + seconds * 1000);
const OPTS = { allowLocalSites: true };

let n = 0;
async function seed(opts: { state?: Record<string, unknown>; siteDomain?: string; withBaseline?: boolean } = {}) {
  const site = await db.prisma.site.create({ data: { name: `s${++n}`, domain: opts.siteDomain ?? domain, scopeValue: `scope${n}` } });
  const project = await db.prisma.project.create({ data: { name: `P${n}` } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: `acme/site${n}`, siteId: site.id, defaultBranch: "main" } });
  const reco = await db.prisma.seoRecommendation.create({
    data: { siteId: site.id, source: "AUDIT", fingerprint: `f${n}`, title: `Reco ${n}`, status: "DEPLOYING", pageUrl: "/page", prUrl: "https://github.com/acme/site/pull/7" },
  });
  let baseline: SiteBaselineSnapshot | null = null;
  if (opts.withBaseline) baseline = await c.captureSiteSnapshot(`http://${domain}`, ["/", "/page"], { ...OPTS, retryDelayMs: 0, now: FINISHED });
  await st.patchRecState(reco.id, {
    mergedBy: "AUTOPILOT",
    mergedAt: new Date(FINISHED.getTime() - 120_000),
    mergeCommitSha: "abc",
    deployState: "SUCCEEDED",
    deployFinishedAt: FINISHED,
    postDeployState: "PENDING",
    baselineSnapshot: baseline,
    ...((opts.state ?? {}) as object),
  });
  return { site, reco };
}

const events = async (id: string, type?: string) => db.prisma.autopilotEvent.findMany({ where: { recommendationId: id, ...(type ? { type } : {}) } });
const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;

describe("runPostDeployChecks : réussite", () => {
  it("attend la pause de stabilisation, puis PASSED et DEPLOYING vers DONE, une seule fois", async () => {
    const { reco } = await seed({ withBaseline: true });
    hits = 0;
    const early = await c.runPostDeployChecks({ now: at(30) }, OPTS);
    expect(early.processed).toBe(0);
    expect(hits).toBe(0);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");

    const r = await c.runPostDeployChecks({ now: at(60) }, OPTS);
    expect(r).toMatchObject({ processed: 1, errors: [] });
    expect(await statusOf(reco.id)).toBe("DONE");
    const state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PASSED", postDeployAt: at(60), attentionReason: null });
    expect(state!.postDeployResult).toMatchObject({ ok: true, checkedAt: at(60).toISOString() });
    expect(state!.postDeployResult!.findings.every((f) => f.ok)).toBe(true);
    expect(await events(reco.id, "POSTCHECK_OK")).toHaveLength(1);

    // Rejeu : plus rien.
    hits = 0;
    const again = await c.runPostDeployChecks({ now: at(200) }, OPTS);
    expect(again.processed).toBe(0);
    expect(hits).toBe(0);
    expect(await events(reco.id, "POSTCHECK_OK")).toHaveLength(1);
  });

  it("sans référence : contrôle absolu", async () => {
    const { reco } = await seed();
    await c.runPostDeployChecks({ now: at(61) }, OPTS);
    expect(await statusOf(reco.id)).toBe("DONE");
  });

  it("un défaut déjà présent avant la fusion sur une autre page n'est pas imputé", async () => {
    mode = "preexisting";
    const { reco } = await seed({ withBaseline: true });
    await c.runPostDeployChecks({ now: at(61) }, OPTS);
    expect(await statusOf(reco.id)).toBe("DONE");
  });
});

describe("runPostDeployChecks : trois contrôles espacés", () => {
  it("premier échec non final ; réussite au 2e contrôle (après 2 minutes) : PASSED", async () => {
    const { reco } = await seed({ withBaseline: true });
    mode = "bad";
    await c.runPostDeployChecks({ now: at(60) }, OPTS);
    let state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PENDING", postDeployAt: at(60), attentionReason: null });
    expect(state!.postDeployResult!.ok).toBe(false);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect(await events(reco.id)).toHaveLength(0);

    // Avant 2 minutes : aucune requête.
    hits = 0;
    await c.runPostDeployChecks({ now: at(100) }, OPTS);
    await c.runPostDeployChecks({ now: at(179) }, OPTS);
    expect(hits).toBe(0);

    mode = "good";
    await c.runPostDeployChecks({ now: at(180) }, OPTS);
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PASSED" });
    expect(state!.postDeployResult!.ok).toBe(true);
    expect(await statusOf(reco.id)).toBe("DONE");
    expect(await events(reco.id, "POSTCHECK_FAILED")).toHaveLength(0);
  });

  it("deux échecs puis réussite au 3e contrôle (environ 5 minutes) : PASSED, aucun retour arrière", async () => {
    const { reco } = await seed({ withBaseline: true });
    mode = "bad";
    await c.runPostDeployChecks({ now: at(60) }, OPTS);
    await c.runPostDeployChecks({ now: at(180) }, OPTS);
    expect(await st.getRecState(reco.id)).toMatchObject({ postDeployState: "PENDING", postDeployAt: at(60) });
    hits = 0;
    await c.runPostDeployChecks({ now: at(359) }, OPTS);
    expect(hits).toBe(0);
    mode = "good";
    await c.runPostDeployChecks({ now: at(360) }, OPTS);
    expect(await st.getRecState(reco.id)).toMatchObject({ postDeployState: "PASSED", attentionReason: null });
    expect(await statusOf(reco.id)).toBe("DONE");
  });

  it("échec confirmé au 3e contrôle : FAILED, journal, attention, reste DEPLOYING pour le retour arrière", async () => {
    const { reco } = await seed({ withBaseline: true });
    mode = "bad";
    await c.runPostDeployChecks({ now: at(60) }, OPTS);
    await c.runPostDeployChecks({ now: at(180) }, OPTS);
    expect(await st.getRecState(reco.id)).toMatchObject({ postDeployState: "PENDING", attentionReason: null });
    expect(await events(reco.id)).toHaveLength(0);
    await c.runPostDeployChecks({ now: at(360) }, OPTS);
    const state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "FAILED", attentionReason: "POSTCHECK_FAILED" });
    const failing = state!.postDeployResult!.findings.filter((f) => !f.ok).map((f) => f.check);
    expect(failing).toEqual(expect.arrayContaining(["PAGE_STATUS", "PAGE_5XX", "PAGE_TITLE", "PAGE_H1"]));
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    const ev = await events(reco.id, "POSTCHECK_FAILED");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ severity: "WARNING", prUrl: "https://github.com/acme/site/pull/7" });
    expect(await events(reco.id, "ATTENTION_RAISED")).toHaveLength(1);

    // Rejeu : état final, rien de plus.
    hits = 0;
    await c.runPostDeployChecks({ now: at(900) }, OPTS);
    expect(hits).toBe(0);
    expect(await events(reco.id)).toHaveLength(2);
  });

  it("la page de la recommandation doit répondre 200 même si elle était déjà en 404 dans la référence", async () => {
    mode = "page404"; // la page n'existe pas avant la fusion : la référence la voit en 404
    const { reco } = await seed({ withBaseline: true });
    await c.runPostDeployChecks({ now: at(60) }, OPTS); // après la fusion elle est toujours en 404
    let state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PENDING" });
    expect(state!.postDeployResult!.findings.filter((f) => !f.ok).map((f) => `${f.check}${f.url.replace(/^.*?:\d+/, "")}`)).toEqual(["PAGE_STATUS/page"]);
    mode = "good"; // la page est créée par la mise en ligne
    await c.runPostDeployChecks({ now: at(180) }, OPTS);
    state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "PASSED" });
    expect(await statusOf(reco.id)).toBe("DONE");
  });

  it("une page de la recommandation en 404 de bout en bout finit en échec", async () => {
    mode = "page404";
    const { reco } = await seed({ withBaseline: true });
    for (const t of [60, 180, 360]) await c.runPostDeployChecks({ now: at(t) }, OPTS);
    expect(await st.getRecState(reco.id)).toMatchObject({ postDeployState: "FAILED" });
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
  });

  it("site entier injoignable : échec comme un autre, après les trois contrôles", async () => {
    // Port fermé : on ouvre puis ferme un serveur pour obtenir un port libre.
    const tmp = createServer();
    await new Promise<void>((resolve) => tmp.listen(0, "127.0.0.1", resolve));
    const dead = `127.0.0.1:${(tmp.address() as AddressInfo).port}`;
    await new Promise<void>((r) => tmp.close(() => r()));
    const { reco } = await seed({ siteDomain: dead });
    await c.runPostDeployChecks({ now: at(60) }, OPTS);
    await c.runPostDeployChecks({ now: at(180) }, OPTS);
    expect(await st.getRecState(reco.id)).toMatchObject({ postDeployState: "PENDING" });
    await c.runPostDeployChecks({ now: at(360) }, OPTS);
    const state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "FAILED", attentionReason: "POSTCHECK_FAILED" });
    expect(state!.postDeployResult!.findings[0]!.message).toContain("injoignable");
  });

  it("refuse un site privé sans l'option réservée aux tests (échec, jamais de requête)", async () => {
    const { reco } = await seed();
    hits = 0;
    for (const t of [60, 180, 360]) await c.runPostDeployChecks({ now: at(t) }, {});
    expect(hits).toBe(0);
    expect(await st.getRecState(reco.id)).toMatchObject({ postDeployState: "FAILED" });
  });

  it("un nom de domaine qui se résout vers une adresse privée est refusé (résolveur factice)", async () => {
    const { reco } = await seed({ siteDomain: "site-pirate.exemple.com" });
    let fetched = 0;
    const fetchImpl = (async () => {
      fetched++;
      return new Response("x");
    }) as typeof fetch;
    const deps = { fetch: fetchImpl, resolve: async () => ["10.0.0.7"] };
    for (const t of [60, 180, 360]) await c.runPostDeployChecks({ now: at(t) }, deps);
    expect(fetched).toBe(0);
    const state = await st.getRecState(reco.id);
    expect(state).toMatchObject({ postDeployState: "FAILED" });
    expect(state!.postDeployResult!.findings[0]!.message).toContain("injoignable");
  });
});

describe("runPostDeployChecks : sans workflow et fusions non surveillées", () => {
  it("NO_WORKFLOW : attend 10 minutes après la fusion, puis la pause", async () => {
    const mergedAt = FINISHED;
    const { reco } = await seed({ state: { deployState: "NO_WORKFLOW", deployFinishedAt: null, mergedAt } });
    hits = 0;
    await c.runPostDeployChecks({ now: new Date(mergedAt.getTime() + 10 * 60_000 + 30_000) }, OPTS);
    expect(hits).toBe(0);
    await c.runPostDeployChecks({ now: new Date(mergedAt.getTime() + 11 * 60_000) }, OPTS);
    expect(await statusOf(reco.id)).toBe("DONE");
  });

  it("déploiement pas encore réussi (WAITING, RUNNING, FAILED, TIMEOUT) : aucun contrôle", async () => {
    for (const deployState of ["WAITING", "RUNNING", "FAILED", "TIMEOUT"]) await seed({ state: { deployState } });
    hits = 0;
    const r = await c.runPostDeployChecks({ now: at(3600) }, OPTS);
    expect(r.processed).toBe(0);
    expect(hits).toBe(0);
  });

  it("une fusion à la main n'est jamais contrôlée", async () => {
    const { reco } = await seed({ state: { mergedBy: "USER" } });
    hits = 0;
    await c.runPostDeployChecks({ now: at(3600) }, OPTS);
    expect(hits).toBe(0);
    expect(await statusOf(reco.id)).toBe("DEPLOYING");
    expect((await st.getRecState(reco.id))!.postDeployState).toBe("PENDING");
  });
});
