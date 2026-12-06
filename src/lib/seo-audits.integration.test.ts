import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGscClient, type GscTransport } from "@/lib/gsc";
import type { SeoDossier } from "@/lib/seo";

/**
 * Agent SEO contre une VRAIE base SQLite temporaire (migrations réelles) : faux Google, faux site web.
 * Préparation du dossier (sans sortir du site), dépôt dans la file, prise par le relais, rapport validé, dépôt du code d'un site.
 */

let dir: string;
let audits: typeof import("@/lib/seo-audits");
let runs: typeof import("@/lib/claude-runs");
let db: typeof import("@/lib/db");

const SITE = { id: "site-1", name: "Exemple", domain: "exemple.com" };
const OTHER = { id: "site-2", name: "Autre", domain: "autre.com" };
/** Période de 30 j : 11 sept. → 10 oct. 2026 ; précédente : 12 août → 10 sept. */
const NOW = Date.UTC(2026, 9, 12, 12);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-seo-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  // Ces tests ne portent pas sur l'authentification : l'abonnement est déclaré prêt pour qu'ils restent valables après la date de bascule.
  process.env.MC_CLAUDE_SUBSCRIPTION_READY = "1";
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  runs = await import("@/lib/claude-runs");
  audits = await import("@/lib/seo-audits");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

/** Faux Google : un mot-clé en baisse, un en hausse, un nouveau, un perdu ; chaque domaine a sa propriété. */
function fakeGoogle(empty = false) {
  const transport: GscTransport = async (_method, url, body) => {
    if (url.endsWith("/sites")) return { siteEntry: [{ siteUrl: "sc-domain:exemple.com", permissionLevel: "siteOwner" }, { siteUrl: "sc-domain:autre.com", permissionLevel: "siteOwner" }] };
    const host = decodeURIComponent(url).includes("autre.com") ? "autre.com" : "exemple.com";
    const b = body as { startDate: string; endDate: string; dimensions?: string[] };
    // La période précédente finit la veille du début de la période courante : on la reconnaît à sa date de fin plus ancienne.
    const previous = b.endDate < "2026-09-20";
    const dims = b.dimensions?.join(",") ?? "";
    const r = (keys: string[], position: number, impressions: number, clicks = 1) => ({ keys, position, impressions, clicks, ctr: clicks / impressions });
    if (empty && dims) return { rows: [] };
    if (!dims) return { rows: [previous ? r([], 9, 500, 10) : r([], 8, 700, 20)] };
    if (dims === "query") return { rows: previous ? [r(["audit seo"], 4, 100), r(["agence web"], 15, 50), r(["ancien"], 6, 40)] : [r(["audit seo"], 11, 120), r(["agence web"], 6, 60), r(["nouveau mot"], 14, 30)] };
    if (dims === "page") return { rows: previous ? [r([`https://${host}/audit`], 5, 140)] : [r([`https://${host}/audit`], 9, 150), r([`https://${host}/agence`], 6, 60)] };
    if (dims === "query,page")
      return {
        rows: previous
          ? [r(["audit seo", `https://${host}/audit`], 4, 100), r(["ancien", `https://${host}/vieux`], 6, 40)]
          : [r(["audit seo", `https://${host}/audit`], 11, 120), r(["agence web", `https://${host}/agence`], 6, 60), r(["nouveau mot", "https://ailleurs.com/x"], 14, 30)],
      };
    return {};
  };
  return createGscClient({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: "k" }, transport);
}

/** Faux site : pages HTML, une redirection interne, une redirection vers l'extérieur, robots.txt, sitemap. */
function fakeWeb() {
  const seen: string[] = [];
  const page = (title: string, h1: string) => `<html lang="fr"><head><title>${title}</title><meta name="description" content="Desc ${title}"></head><body><main><h1>${h1}</h1><p>Texte de ${title}.</p></main></body></html>`;
  const res = (body: string, status = 200, headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" }) => new Response(body, { status, headers });
  const fetchImpl = async (url: string) => {
    seen.push(url);
    const { pathname } = new URL(url);
    if (pathname === "/audit") return res(page("Audit", "Audit SEO"));
    if (pathname === "/agence") return res("", 301, { location: "/agence-web" });
    if (pathname === "/agence-web") return res(page("Agence", "Agence web"));
    if (pathname === "/vieux") return res("", 302, { location: "https://pirate.example/vol" });
    if (pathname === "/") return res(page("Accueil", "Bienvenue"));
    if (pathname === "/robots.txt") return res("User-agent: *\nSitemap: https://exemple.com/plan.xml", 200, { "content-type": "text/plain" });
    if (pathname === "/plan.xml") return res("<urlset><url><loc>https://exemple.com/audit</loc></url><url><loc>https://exemple.com/agence-web</loc></url></urlset>", 200, { "content-type": "application/xml" });
    return res("introuvable", 404);
  };
  return { seen, fetchImpl: fetchImpl as unknown as typeof fetch };
}

const assistantText = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const REPORT = {
  summary: "La page Audit perd 7 places.",
  pages: [{ url: "https://exemple.com/audit", diagnosis: "Le mot-clé manque dans le H1.", keywords: [{ query: "audit seo", trend: "down", position: 11, previousPosition: 4 }], recommendations: [{ title: "Réécrire le H1", action: "rewrite", priority: "high", details: "H1 : « Audit SEO complet »", keywords: ["audit seo"] }] }],
  site: { diagnosis: "Peu de pages.", recommendations: [] },
  competitors: [],
};

describe("préparation et dépôt d'une analyse", () => {
  let auditId: string;

  it("lit Search Console, ne lit que des pages du site (redirections comprises), dépose l'analyse en attente", async () => {
    const web = fakeWeb();
    const run = await audits.createAudit(fakeGoogle(), SITE, "30d", web.fetchImpl, NOW);
    auditId = run.id;
    expect(run).toMatchObject({ kind: "SEO_AUDIT", status: "QUEUED", siteId: "site-1", siteDomain: "exemple.com", projectId: null, repo: null, title: "Analyse SEO · exemple.com" });
    expect(web.seen.some((u) => u.includes("pirate.example") || u.includes("ailleurs.com"))).toBe(false);

    const stored = await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } });
    const dossier = JSON.parse(stored.dossier ?? "") as SeoDossier;
    expect(dossier.site).toEqual({ name: "Exemple", domain: "exemple.com", property: "sc-domain:exemple.com" });
    expect(dossier.movers.down.map((m) => m.query)).toEqual(["audit seo"]);
    expect(dossier.movers.up.map((m) => m.query)).toEqual(["agence web"]);
    expect(dossier.movers.lost.map((m) => m.query)).toEqual(["ancien"]);
    expect(dossier.movers.new.map((m) => m.query)).toEqual(["nouveau mot"]);

    const byUrl = Object.fromEntries(dossier.pages.map((p) => [p.url, p]));
    expect(byUrl["https://exemple.com/audit"]).toMatchObject({ facts: { title: "Audit", h1: ["Audit SEO"] }, fetchError: null, totals: { position: 9 }, prev: { position: 5 } });
    expect(byUrl["https://exemple.com/audit"].reasons[0]).toBe("en baisse : « audit seo »");
    expect(byUrl["https://exemple.com/agence"]).toMatchObject({ facts: { finalUrl: "https://exemple.com/agence-web", h1: ["Agence web"] } });
    expect(byUrl["https://exemple.com/vieux"]).toMatchObject({ facts: null, fetchError: expect.stringMatching(/hors du site refusée/) });
    expect(dossier.pages.some((p) => p.url.includes("ailleurs.com"))).toBe(false);
    expect(dossier.sitemap).toMatchObject({ url: "https://exemple.com/plan.xml", count: 2 });
    expect(dossier.robots.text).toContain("Sitemap:");
    // Aucun mot-clé suivi ni relevé : le dossier le dit, sans appel à Google (le relevé est hebdomadaire et asynchrone).
    expect(dossier.targets).toMatchObject({ trackedTotal: 0, maxTracked: 500, tracked: [], serp: [], serpError: expect.stringMatching(/DataForSEO|relevé/) });
    expect(run.body).toContain("mots-clés suivis : 0/500");
  });

  it("une seule analyse à la fois par site ; un autre site peut en lancer une", async () => {
    await expect(audits.createAudit(fakeGoogle(), SITE, "30d", fakeWeb().fetchImpl, NOW)).rejects.toMatchObject({ status: 409 });
    const other = await audits.createAudit(fakeGoogle(), OTHER, "30d", fakeWeb().fetchImpl, NOW);
    await runs.requestStop(other.id);
  });

  it("site sans mot-clé dans Search Console : analyse quand même, sur l'accueil et les pages du sitemap", async () => {
    const web = fakeWeb();
    const run = await audits.createAudit(fakeGoogle(true), { ...SITE, id: "vide" }, "30d", web.fetchImpl, NOW);
    expect(run.body).toMatch(/^Sans Search Console \(aucun mot-clé/);
    const dossier = JSON.parse((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).dossier ?? "") as SeoDossier;
    expect(dossier.searchConsole).toEqual({ available: false, reason: expect.stringMatching(/aucun mot-clé/) });
    expect(dossier.pages.map((p) => [p.url, p.reasons[0]])).toEqual([
      ["https://exemple.com/", "page d'accueil"],
      ["https://exemple.com/audit", "page du sitemap"],
      ["https://exemple.com/agence-web", "page du sitemap"],
    ]);
    expect(dossier.pages[1].facts?.h1).toEqual(["Audit SEO"]);
    expect(dossier.keywords).toEqual([]);
    const { buildSeoPrompt } = await import("@/lib/seo");
    expect(buildSeoPrompt(dossier)).toContain("Search Console n'a PAS de données pour ce site");
    await runs.requestStop(run.id);
  });

  it("la période demandée (range) est transmise : le dossier couvre 7 puis 90 jours, avec la période d'avant de même durée", async () => {
    const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
    for (const [range, n] of [["7d", 7], ["90d", 90]] as const) {
      const run = await audits.createAudit(null, { ...SITE, id: `periode-${range}` }, range, fakeWeb().fetchImpl, NOW);
      const dossier = JSON.parse((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).dossier ?? "") as SeoDossier;
      expect(days(dossier.period.start, dossier.period.end), range).toBe(n);
      expect(days(dossier.previousPeriod.start, dossier.previousPeriod.end), range).toBe(n);
      await runs.requestStop(run.id);
    }
  });

  it("Search Console non configuré : prépare une analyse à partir du site et du sitemap", async () => {
    const web = fakeWeb();
    const run = await audits.createAudit(null, { ...SITE, id: "sans-gsc" }, "30d", web.fetchImpl, NOW);
    expect(run.body).toMatch(/^Sans Search Console \(Aucun accès Search Console configuré/);
    const dossier = JSON.parse((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).dossier ?? "") as SeoDossier;
    expect(dossier.searchConsole).toEqual({ available: false, reason: "Aucun accès Search Console configuré (GSC_CREDENTIALS absent)" });
    expect(dossier.site.property).toBe("");
    expect(dossier.pages.map((p) => p.url)).toEqual([
      "https://exemple.com/",
      "https://exemple.com/audit",
      "https://exemple.com/agence-web",
    ]);
    expect(dossier.keywords).toEqual([]);
    expect(web.seen.every((url) => new URL(url).hostname === "exemple.com")).toBe(true);
    await runs.requestStop(run.id);
  });

  it("site inconnu de Search Console : analyse sans Search Console, sans jamais lire hors du site ; site sans domaine : refus", async () => {
    const web = fakeWeb();
    const run = await audits.createAudit(fakeGoogle(), { id: "x", name: "X", domain: "inconnu.com" }, "30d", web.fetchImpl, NOW);
    const dossier = JSON.parse((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).dossier ?? "") as SeoDossier;
    expect(dossier.searchConsole?.reason).toMatch(/ne connaît pas « inconnu.com »/);
    expect(dossier.pages.map((p) => p.url)).toEqual(["https://inconnu.com/"]); // le sitemap annoncé est sur un autre domaine : ignoré
    expect(web.seen.every((u) => new URL(u).hostname === "inconnu.com")).toBe(true);
    await runs.requestStop(run.id);
    await expect(audits.createAudit(fakeGoogle(), { id: "y", name: "Y", domain: "" }, "30d", fakeWeb().fetchImpl, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it("le relais reçoit la consigne et les fichiers ; le rapport validé est enregistré, sa synthèse devient le message final", async () => {
    const claimed = await runs.claimNextRun();
    expect(claimed).toMatchObject({ id: auditId, kind: "SEO_AUDIT", siteDomain: "exemple.com" });
    if (claimed?.kind !== "SEO_AUDIT") throw new Error("analyse attendue");
    expect(claimed.prompt).toContain("exemple.com");
    expect(Object.keys(claimed.files)).toEqual(expect.arrayContaining(["dossier.json", "pages/01.md"]));

    await runs.recordReport(auditId, {
      events: [{ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: `/home/node/mc-claude/work/seo-${auditId}/dossier.json` } }] } }, assistantText("J'analyse.")],
    });
    const end = await runs.recordReport(auditId, { events: [{ type: "result", subtype: "success", is_error: false, result: JSON.stringify(REPORT), total_cost_usd: 0.5, num_turns: 12 }], status: "SUCCESS", report: REPORT });
    expect(end.status).toBe("SUCCESS");

    const detail = await runs.getRun(auditId);
    expect(detail.run).toMatchObject({ status: "SUCCESS", summary: "La page Audit perd 7 places.", costUsd: 0.5 });
    expect(detail.report?.pages[0].recommendations[0]).toMatchObject({ title: "Réécrire le H1", action: "rewrite", priority: "high" });
    expect(detail.events.find((e) => e.tool === "Read")?.title).toBe("Read dossier.json");
    expect((await audits.listAudits("site-1")).map((r) => r.id)).toContain(auditId);
    expect(await audits.listAudits("personne")).toEqual([]);
  });

  it("rapport illisible, ou succès sans rapport : échec expliqué", async () => {
    const bad = await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "site-9", siteDomain: "neuf.com", title: "A", dossier: "{}", status: "RUNNING" } });
    const r1 = await runs.recordReport(bad.id, { events: [], status: "SUCCESS", report: { pages: [] } });
    expect(r1.status).toBe("FAILED");
    expect((await runs.getRun(bad.id)).run.error).toMatch(/Rapport de Claude illisible/);

    const none = await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "site-9", siteDomain: "neuf.com", title: "B", dossier: "{}", status: "RUNNING" } });
    expect((await runs.recordReport(none.id, { events: [], status: "SUCCESS" })).status).toBe("FAILED");
    expect((await runs.getRun(none.id)).run.error).toMatch(/pas rendu de rapport/);
  });

  it("dossier illisible au moment de la prise : échec, le relais reçoit la demande suivante", async () => {
    const broken = await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "site-8", siteDomain: "casse.com", title: "C", dossier: "pas du json" } });
    expect(await runs.claimNextRun()).toBeNull();
    expect((await runs.getRun(broken.id)).run).toMatchObject({ status: "FAILED", error: "Dossier de l'analyse illisible." });
  });
});

describe("dépôt du code d'un site", () => {
  it("relie, change et délie ; un dépôt ne sert qu'un site", async () => {
    const p = await db.prisma.project.create({ data: { name: "Sites", repos: { create: [{ fullName: "bkourouma/site-a" }, { fullName: "bkourouma/site-b" }] } } });
    const [a, b] = await db.prisma.projectRepo.findMany({ where: { projectId: p.id }, orderBy: { fullName: "asc" } });

    expect((await audits.getSiteRepo("site-1")).linked).toBeNull();
    expect((await audits.setSiteRepo("site-1", a.id)).linked).toEqual({ id: a.id, fullName: "bkourouma/site-a", projectId: p.id, projectName: "Sites" });
    expect((await audits.setSiteRepo("site-1", b.id)).linked?.fullName).toBe("bkourouma/site-b");
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: a.id } })).siteId).toBeNull();

    await expect(audits.setSiteRepo("site-2", b.id)).rejects.toMatchObject({ status: 409 });
    await expect(audits.setSiteRepo("site-2", "inconnu")).rejects.toMatchObject({ status: 404 });
    expect((await audits.setSiteRepo("site-1", null)).linked).toBeNull();
    expect((await audits.getSiteRepo("site-1")).options.map((o) => o.fullName)).toEqual(["bkourouma/site-a", "bkourouma/site-b"]);
  });
});

describe("dépôt du code d'un site sans Umami (clé = identifiant du Site)", () => {
  const UMAMI = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const mk = (domain: string, extra: { umamiWebsiteId?: string; archivedAt?: Date } = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });

  it("relie et délie un site sans Umami par son identifiant ; ProjectRepo.siteId porte l'identifiant du Site", async () => {
    const site = await mk("sans-umami.test");
    const p = await db.prisma.project.create({ data: { name: "Sans Umami", repos: { create: [{ fullName: "bkourouma/sans-umami" }] } } });
    const repo = await db.prisma.projectRepo.findFirstOrThrow({ where: { projectId: p.id } });

    expect((await audits.getSiteRepo(site.id)).linked).toBeNull();
    expect((await audits.setSiteRepo(site.id, repo.id)).linked?.fullName).toBe("bkourouma/sans-umami");
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBe(site.id);
    expect((await audits.getSiteRepo(site.id)).linked?.id).toBe(repo.id);
    expect((await audits.setSiteRepo(site.id, null)).linked).toBeNull();
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBeNull();
  });

  it("un site avec Umami se lit et s'écrit par l'UUID Umami OU par l'identifiant du Site, avec la même clé (l'UUID)", async () => {
    const site = await mk("avec-umami.test", { umamiWebsiteId: UMAMI });
    const p = await db.prisma.project.create({ data: { name: "Avec Umami", repos: { create: [{ fullName: "bkourouma/avec-umami" }] } } });
    const repo = await db.prisma.projectRepo.findFirstOrThrow({ where: { projectId: p.id } });

    await audits.setSiteRepo(site.id, repo.id); // par identifiant du Site
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBe(UMAMI);
    expect((await audits.getSiteRepo(UMAMI)).linked?.id).toBe(repo.id);
    expect((await audits.getSiteRepo(site.id)).linked?.id).toBe(repo.id);
    await audits.setSiteRepo(UMAMI, null); // par UUID Umami
    expect((await audits.getSiteRepo(site.id)).linked).toBeNull();
  });

  it("une liaison existante sous l'UUID Umami continue de marcher ; une ancienne liaison sous l'identifiant est reprise sous la clé", async () => {
    const umami = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const site = await mk("ancien.test", { umamiWebsiteId: umami });
    const p = await db.prisma.project.create({ data: { name: "Ancien", repos: { create: [{ fullName: "bkourouma/ancien", siteId: site.id }] } } });
    const repo = await db.prisma.projectRepo.findFirstOrThrow({ where: { projectId: p.id } });
    expect((await audits.getSiteRepo(umami)).linked?.id).toBe(repo.id);
    await audits.setSiteRepo(site.id, repo.id);
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBe(umami);
  });

  it("un dépôt déjà relié à un autre site : 409, quel que soit le type de site", async () => {
    const umami = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const a = await mk("a-409.test");
    const b = await mk("b-409.test", { umamiWebsiteId: umami });
    const p = await db.prisma.project.create({ data: { name: "409", repos: { create: [{ fullName: "bkourouma/deux-sites" }] } } });
    const repo = await db.prisma.projectRepo.findFirstOrThrow({ where: { projectId: p.id } });
    await audits.setSiteRepo(a.id, repo.id);
    await expect(audits.setSiteRepo(b.id, repo.id)).rejects.toMatchObject({ status: 409 });
    await expect(audits.setSiteRepo(umami, repo.id)).rejects.toMatchObject({ status: 409 });
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBe(a.id);
  });

  it("un site archivé ne peut ni se lier ni se délier (400), avec ou sans Umami ; la lecture reste permise", async () => {
    const umami = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const a = await mk("archive-sans.test", { archivedAt: new Date() });
    const b = await mk("archive-avec.test", { umamiWebsiteId: umami, archivedAt: new Date() });
    const p = await db.prisma.project.create({ data: { name: "Archive", repos: { create: [{ fullName: "bkourouma/archive" }] } } });
    const repo = await db.prisma.projectRepo.findFirstOrThrow({ where: { projectId: p.id } });
    await expect(audits.setSiteRepo(a.id, repo.id)).rejects.toMatchObject({ status: 400 });
    await expect(audits.setSiteRepo(b.id, null)).rejects.toMatchObject({ status: 400 });
    await expect(audits.setSiteRepo(umami, repo.id)).rejects.toMatchObject({ status: 400 });
    expect((await audits.getSiteRepo(a.id)).linked).toBeNull();
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBeNull();
  });

  it("reportPublication retrouve le dépôt d'un site sans Umami (ClaudeRun.siteId = identifiant du Site)", async () => {
    const site = await mk("rapport-sans-umami.test");
    const run = await db.prisma.claudeRun.create({
      data: { kind: "SEO_AUDIT", siteId: site.id, siteDomain: site.domain, title: "D", status: "SUCCESS", report: JSON.stringify(REPORT) },
    });
    expect(await audits.reportPublication(run.id)).toBeNull();
    const p = await db.prisma.project.create({ data: { name: "Rapport", repos: { create: [{ fullName: "bkourouma/rapport-sans-umami", defaultBranch: "main" }] } } });
    const repo = await db.prisma.projectRepo.findFirstOrThrow({ where: { projectId: p.id } });
    await audits.setSiteRepo(site.id, repo.id);
    expect(await audits.reportPublication(run.id)).toMatchObject({ repo: "bkourouma/rapport-sans-umami", defaultBranch: "main" });
  });
});

describe("rapport en Markdown", () => {
  it("téléchargeable une fois le rapport rendu ; versé dans le dépôt seulement si le site en a un ; la PR arrive après la fin", async () => {
    const done = await db.prisma.claudeRun.findFirstOrThrow({ where: { kind: "SEO_AUDIT", siteId: "site-1", status: "SUCCESS" } });
    const md = await audits.reportMarkdown(done.id);
    expect(md.fileName).toMatch(/^\d{4}-\d{2}-\d{2}-analyse-seo\.md$/);
    expect(md.markdown).toContain("# Rapport SEO · exemple.com");
    expect(md.markdown).toContain("#### R1 · Réécrire le H1");
    expect(md.markdown).toContain("| Clics | 20 | 10 | +100 % |"); // chiffres du dossier figé
    expect(md.markdown).toContain(`/runs/${done.id}`);

    const pending = await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "site-7", siteDomain: "attente.com", title: "D", dossier: "{}", status: "RUNNING" } });
    await expect(audits.reportMarkdown(pending.id)).rejects.toMatchObject({ status: 409 });
    await expect(audits.reportMarkdown("inconnu")).rejects.toMatchObject({ status: 404 });

    // Site sans dépôt : rien à verser.
    expect(await audits.reportPublication(done.id)).toBeNull();

    const p = await db.prisma.project.create({ data: { name: "Site Exemple", repos: { create: [{ fullName: "bkourouma/exemple_site", defaultBranch: "main", siteId: "site-1" }] } } });
    const pub = await audits.reportPublication(done.id);
    expect(pub).toMatchObject({ repo: "bkourouma/exemple_site", defaultBranch: "main", dir: "docs/seo/rapports", fileName: md.fileName, markdown: md.markdown });
    expect(pub?.title).toMatch(/^Rapport SEO du \d{4}-\d{2}-\d{2} · exemple\.com$/);
    expect(pub?.body).toContain("La page Audit perd 7 places.");
    expect(pub?.readme).toContain("# Rapports SEO");

    // Le relais rapporte la pull request après le statut final : acceptée une fois, jamais remplacée.
    await runs.recordReport(done.id, { events: [{ type: "log", message: "Rapport versé" }], prUrl: "https://github.com/bkourouma/exemple_site/pull/3", branch: "claude/seo-rapport-x" });
    await runs.recordReport(done.id, { events: [], prUrl: "https://github.com/bkourouma/exemple_site/pull/99" });
    expect((await runs.getRun(done.id)).run).toMatchObject({ status: "SUCCESS", prUrl: "https://github.com/bkourouma/exemple_site/pull/3", branch: "claude/seo-rapport-x" });
    await db.prisma.project.delete({ where: { id: p.id } });
  });
});

describe("Search Console et requête suivie dans plusieurs lieux", () => {
  it("les chiffres ne vont qu'à la ligne du lieu du site, même si la ville est listée avant ; une requête d'un seul lieu les reçoit", () => {
    const row = (query: string, place?: string) => ({ query, ...(place ? { place } : {}), page: null, reason: null, googlePosition: null, history: [], searchConsole: null });
    const targets = { country: "ci", maxTracked: 500, tracked: [row("agence web", "Abidjan, Côte d'Ivoire"), row("agence web"), row("plombier", "Abidjan, Côte d'Ivoire")], proposed: [], rejected: [], competitors: [], serp: [], serpError: null };
    const out = audits.withSearchConsole(targets, [
      { query: "Agence  Web", position: 4.2, impressions: 300, clicks: 12 },
      { query: "plombier", position: 9, impressions: 50, clicks: 1 },
    ]);
    expect(out.tracked.map((t) => [t.query, t.place ?? null, t.searchConsole?.impressions ?? null])).toEqual([
      ["agence web", "Abidjan, Côte d'Ivoire", null],
      ["agence web", null, 300],
      ["plombier", "Abidjan, Côte d'Ivoire", 50],
    ]);
  });
});
