import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createGscClient, type GscTransport } from "@/lib/gsc";
import type { SeoDossier } from "@/lib/seo";
import { HttpError } from "@/lib/http";
import type { SerpFetch } from "@/lib/serper";
import type { SerpResult } from "@/lib/serp";

/**
 * Mots-clés objectifs contre une VRAIE base SQLite temporaire (migrations réelles) avec un faux Google (Serper) :
 * ajout et limite de 10, relevés, statistiques des concurrents, relevé hebdomadaire, analyse SEO et propositions de Claude.
 */

let dir: string;
let kw: typeof import("@/lib/seo-keywords");
let audits: typeof import("@/lib/seo-audits");
let runs: typeof import("@/lib/claude-runs");
let db: typeof import("@/lib/db");

const SITE = { id: "site-kw", name: "Exemple", domain: "exemple.com" };
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 12, 12);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-kw-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  kw = await import("@/lib/seo-keywords");
  runs = await import("@/lib/claude-runs");
  audits = await import("@/lib/seo-audits");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const res = (position: number, url: string): SerpResult => ({ position, domain: new URL(url).hostname.replace(/^www\./, ""), url, title: `T${position}` });

/** Faux Google : le site est 4e (ou 2e à partir de la « semaine 2 ») ; concurrent.com domine. Compte les recherches. */
function fakeSerp(opts: { week2?: boolean; failAfter?: number } = {}) {
  const asked: string[] = [];
  const serp: SerpFetch = async (query) => {
    if (opts.failAfter !== undefined && asked.length >= opts.failAfter) throw new HttpError(502, "Plus de crédits Serper : recharge le compte sur serper.dev.");
    asked.push(query);
    return [res(1, "https://concurrent.com/a"), res(opts.week2 ? 3 : 2, "https://monte.com/"), res(opts.week2 ? 2 : 4, "https://www.exemple.com/page"), res(5, "https://concurrent.com/b")];
  };
  return { serp, asked };
}

describe("objectifs d'un site", () => {
  it("ajout à la main : normalisé, pas de doublon, 10 au plus", async () => {
    const first = await kw.addKeyword(SITE.id, SITE.domain, "  Audit   SEO Abidjan ");
    expect(first).toMatchObject({ query: "audit seo abidjan", status: "TRACKED", siteDomain: "exemple.com" });
    await expect(kw.addKeyword(SITE.id, SITE.domain, "audit seo ABIDJAN")).rejects.toMatchObject({ status: 409 });
    for (let i = 1; i < 10; i++) await kw.addKeyword(SITE.id, SITE.domain, `mot ${i}`);
    await expect(kw.addKeyword(SITE.id, SITE.domain, "onzième")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Déjà 10/) });
    // On en écarte un : il garde sa place dans la base, une place se libère.
    const m9 = await db.prisma.seoKeyword.findFirstOrThrow({ where: { siteId: SITE.id, query: "mot 9" } });
    expect((await kw.setKeywordStatus(SITE.id, m9.id, "REJECTED")).status).toBe("REJECTED");
    await expect(kw.setKeywordStatus("autre-site", m9.id, "TRACKED")).rejects.toMatchObject({ status: 404 });
  });

  it("relevé hebdomadaire : les objectifs jamais relevés d'abord, puis plus rien avant 7 jours", async () => {
    const google = fakeSerp();
    const r1 = await kw.runDueChecks(google.serp, NOW - 7 * DAY);
    expect(r1).toEqual({ checked: 9, error: null });
    expect(google.asked).not.toContain("mot 9"); // écarté : plus relevé
    expect((await kw.runDueChecks(google.serp, NOW - 2 * DAY)).checked).toBe(0);
    const week2 = fakeSerp({ week2: true });
    expect((await kw.runDueChecks(week2.serp, NOW)).checked).toBe(9);
  });

  it("statistiques : positions, tendance, concurrents, part de visibilité semaine par semaine", async () => {
    const dto = await kw.getKeywords(SITE.id, SITE.domain, true);
    expect(dto).toMatchObject({ configured: true, country: "ci", maxTracked: 10, domain: "exemple.com" });
    expect(dto.tracked).toHaveLength(9);
    expect(dto.rejected.map((r) => r.query)).toEqual(["mot 9"]);
    const audit = dto.tracked.find((t) => t.query === "audit seo abidjan")!;
    expect(audit.latest).toMatchObject({ ownPosition: 2, ownUrl: "https://www.exemple.com/page" });
    expect(audit.previous?.ownPosition).toBe(4);
    expect(audit.history.map((h) => h.ownPosition)).toEqual([4, 2]);

    expect(dto.competitors.map((c) => c.domain)).toEqual(["concurrent.com", "exemple.com", "monte.com"]);
    const mine = dto.competitors.find((c) => c.self)!;
    expect(mine).toMatchObject({ keywords: 9, top3: 9, avgPosition: 2 });
    expect(mine.change).toBeGreaterThan(0);
    expect(dto.competitors.find((c) => c.domain === "monte.com")!.change).toBeLessThan(0);
    expect(dto.seriesDomains[0]).toBe("exemple.com");
    expect(dto.series).toHaveLength(2);
    expect(dto.lastCheckAt).toBe(new Date(NOW).toISOString());
  });

  it("un changement de domaine est repris à l'affichage (position recalculée) sans aucune écriture en lecture", async () => {
    const before = await kw.getKeywords(SITE.id, SITE.domain, true);
    const spies = (["updateMany", "update", "create", "createMany", "upsert", "delete", "deleteMany"] as const).map((m) => vi.spyOn(db.prisma.seoKeyword, m));
    const dto = await kw.getKeywords(SITE.id, "nouveau.com", true);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(dto.tracked[0].latest?.ownPosition).toBeNull(); // recalculée avec le domaine donné
    expect(dto.tracked.map((t) => t.query)).toEqual(before.tracked.map((t) => t.query)); // même contenu visible
    // La base n'a pas bougé : le domaine mémorisé reste l'ancien.
    expect(await db.prisma.seoKeyword.count({ where: { siteId: SITE.id, siteDomain: "nouveau.com" } })).toBe(0);
    // La mise à jour du domaine mémorisé est une écriture explicite.
    expect(await kw.syncKeywordDomain(SITE.id, "nouveau.com")).toBe(10);
    expect(await kw.syncKeywordDomain(SITE.id, "nouveau.com")).toBe(0);
    expect(await kw.syncKeywordDomain(SITE.id, "")).toBe(0);
    await kw.syncKeywordDomain(SITE.id, SITE.domain);
    expect((await kw.getKeywords(SITE.id, SITE.domain, true)).tracked[0].latest?.ownPosition).toBe(before.tracked[0].latest?.ownPosition);
  });

  describe("sites des anciennes routes : domaine du module SEO d'abord, écritures refusées si archivé", () => {
    const UMAMI_ID = "umami-legacy";
    const umami = { fake: true } as never;

    it("sans Site : repli sur Umami, et message clair si Umami n'est pas relié", async () => {
      await expect(kw.resolveLegacySite("inconnu", { umami: null })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Umami n'est pas relié/) });
    });

    it("le Site du module SEO donne le domaine sans appeler Umami", async () => {
      await db.prisma.site.create({ data: { name: "Legacy", domain: "legacy.com", scopeValue: "legacy.com", umamiWebsiteId: UMAMI_ID } });
      expect(await kw.resolveLegacySite(UMAMI_ID, { umami })).toEqual({ id: UMAMI_ID, name: "Legacy", domain: "legacy.com" });
      expect(await kw.resolveLegacySite(UMAMI_ID, { umami: null, write: true })).toMatchObject({ domain: "legacy.com" });
    });

    it("site archivé : lecture permise, écriture refusée en 400 (vouvoiement), réactivé : de nouveau permise", async () => {
      await db.prisma.site.update({ where: { umamiWebsiteId: UMAMI_ID }, data: { archivedAt: new Date(NOW) } });
      await expect(kw.resolveLegacySite(UMAMI_ID, { umami: null })).resolves.toMatchObject({ domain: "legacy.com" });
      await expect(kw.resolveLegacySite(UMAMI_ID, { write: true, umami: null })).rejects.toMatchObject({ status: 400, message: "Ce site est archivé : réactivez-le pour modifier ses mots-clés." });
      await expect(kw.resolveLegacySite(UMAMI_ID, { write: true, what: "lancer une analyse", umami: null })).rejects.toMatchObject({ status: 400, message: "Ce site est archivé : réactivez-le pour lancer une analyse." });
      await expect(kw.assertSiteWritable(UMAMI_ID)).rejects.toMatchObject({ status: 400 });
      await db.prisma.site.update({ where: { umamiWebsiteId: UMAMI_ID }, data: { archivedAt: null } });
      await expect(kw.assertSiteWritable(UMAMI_ID)).resolves.toBeUndefined();
      await expect(kw.assertSiteWritable("sans-site")).resolves.toBeUndefined();
    });

    it("le relevé hebdomadaire reprend le domaine actuel du Site avant de relever", async () => {
      const k = await db.prisma.seoKeyword.create({ data: { siteId: UMAMI_ID, siteDomain: "ancien.com", query: "mot legacy", status: "TRACKED" } });
      const google = fakeSerp();
      await kw.runDueChecks(google.serp, NOW);
      expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: k.id } })).siteDomain).toBe("legacy.com");
    });
  });

  it("Serper en panne (crédits) : le tour s'arrête net avec l'explication", async () => {
    const other = { id: "site-panne", domain: "panne.com" };
    await kw.addKeyword(other.id, other.domain, "aa");
    await kw.addKeyword(other.id, other.domain, "bb");
    const google = fakeSerp({ failAfter: 0 });
    expect(await kw.runDueChecks(google.serp, NOW)).toEqual({ checked: 0, error: "Plus de crédits Serper : recharge le compte sur serper.dev." });
    await db.prisma.seoKeyword.deleteMany({ where: { siteId: other.id } });
  });
});

/** Faux Search Console : deux mots-clés, dont un objectif. */
function fakeGoogle() {
  const transport: GscTransport = async (_method, url, body) => {
    if (url.endsWith("/sites")) return { siteEntry: [{ siteUrl: "sc-domain:exemple.com", permissionLevel: "siteOwner" }] };
    const dims = (body as { dimensions?: string[] }).dimensions?.join(",") ?? "";
    const r = (keys: string[], position: number, impressions: number) => ({ keys, position, impressions, clicks: 1, ctr: 1 / impressions });
    if (!dims) return { rows: [r([], 8, 700)] };
    if (dims === "query") return { rows: [r(["Audit SEO Abidjan"], 6.5, 90), r(["agence web"], 12, 300)] };
    if (dims === "page") return { rows: [r(["https://exemple.com/page"], 6, 300)] };
    if (dims === "query,page") return { rows: [r(["agence web", "https://exemple.com/page"], 12, 300)] };
    return {};
  };
  return createGscClient({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: "k" }, transport);
}
const web = (async () => new Response("<html><head><title>P</title></head><body><main><h1>P</h1></main></body></html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch;

describe("analyse SEO avec objectifs et concurrents", () => {
  let auditId: string;

  it("le dossier contient les objectifs, les 1res pages Google (relevés frais réutilisés) et le classement des concurrents", async () => {
    const google = fakeSerp();
    const run = await audits.createAudit(fakeGoogle(), SITE, "30d", web, NOW + DAY, google.serp);
    auditId = run.id;
    // Objectifs relevés hier : réutilisés ; seul « agence web » (Search Console, non suivi) est cherché.
    expect(google.asked).toEqual(["agence web"]);
    const dossier = JSON.parse((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).dossier ?? "") as SeoDossier;
    const t = dossier.targets!;
    expect(t.tracked).toHaveLength(9);
    expect(t.tracked.find((x) => x.query === "audit seo abidjan")).toMatchObject({ googlePosition: 2, searchConsole: { position: 6.5, impressions: 90 } });
    expect(t.rejected).toEqual(["mot 9"]);
    expect(t.serp.filter((s) => !s.tracked).map((s) => [s.query, s.ownPosition])).toEqual([["agence web", 4]]);
    expect(t.competitors[0].domain).toBe("concurrent.com");
    expect(t.serpError).toBeNull();
    expect(run.body).toContain("objectifs : 9/10");

    const claimed = await runs.claimNextRun();
    if (claimed?.kind !== "SEO_AUDIT") throw new Error("analyse attendue");
    expect(claimed.prompt).toContain("targets.serp");
    expect(claimed.prompt).toContain("jusqu'à 1 NOUVEAUX mots-clés objectifs");
  });

  it("les mots-clés proposés par Claude deviennent des propositions ; un suivi ou écarté n'est pas touché", async () => {
    const stale = await db.prisma.seoKeyword.create({ data: { siteId: SITE.id, siteDomain: SITE.domain, query: "vieille proposition", status: "PROPOSED" } });
    const report = {
      summary: "S",
      keywordTargets: [
        { query: "Logiciel   Gestion Cabinet", reason: "Intention d'achat forte.", page: null },
        { query: "audit seo abidjan", reason: "déjà suivi" },
        { query: "mot 9", reason: "écarté" },
        { query: "logiciel gestion cabinet", reason: "doublon" },
      ],
      objectives: [{ query: "audit seo abidjan", diagnosis: "2e derrière concurrent.com." }],
      competition: "concurrent.com domine.",
    };
    await runs.recordReport(auditId, { events: [], status: "SUCCESS", report });
    const dto = await kw.getKeywords(SITE.id, SITE.domain, true);
    expect(dto.proposed.map((p) => [p.query, p.reason, p.page])).toEqual([["logiciel gestion cabinet", "Intention d'achat forte.", null]]);
    expect(await db.prisma.seoKeyword.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(dto.rejected.map((r) => r.query)).toEqual(["mot 9"]);
    expect((await runs.getRun(auditId)).report).toMatchObject({ competition: "concurrent.com domine.", objectives: [{ query: "audit seo abidjan" }] });

    // Le relais renvoie le rapport une 2e fois (run terminé) : rien ne change.
    await runs.recordReport(auditId, { events: [], status: "SUCCESS", report: { summary: "S", keywordTargets: [{ query: "autre", reason: "r" }] } });
    expect((await kw.getKeywords(SITE.id, SITE.domain, true)).proposed.map((p) => p.query)).toEqual(["logiciel gestion cabinet"]);
  });

  it("sans clé Serper : le dossier le dit et rien n'est cherché", async () => {
    const t = await kw.prepareTargets(null, SITE.id, SITE.domain, ["x"], NOW + 30 * DAY);
    expect(t.serp).toEqual([]);
    expect(t.serpError).toMatch(/SERPER_API_KEY/);
    expect(t.tracked.every((x) => x.googlePosition === null)).toBe(true);
  });
});
