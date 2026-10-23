import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedLinks, seedPages, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { parseIdeaRationale } from "./types";

/**
 * Générateurs d'idées « audit » contre une VRAIE base SQLite temporaire (migrations réelles) : choix du dernier audit
 * lisible, règles de technique et de liens, site sans audit, isolation entre deux sites.
 */

let t: TestDb;
let gen: typeof import("./generators-audit");

beforeAll(async () => {
  t = await openTestDb("mc-gen-audit-");
  gen = await import("./generators-audit");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const NOW = new Date();
const u = (n: string) => `https://exemple.com/${n}`;

type Sev = "ERROR" | "WARNING" | "NOTICE";

async function addIssues(auditId: string, ids: Map<string, number>, rows: [string, string | null, Sev][]) {
  await t.db.prisma.auditIssue.createMany({ data: rows.map(([checkId, url, severity]) => ({ auditId, checkId, pageId: url ? (ids.get(url) as number) : null, severity })) });
}

/** Audit complet du site : 9 pages explorées, orphelines, peu liées, liens cassés et problèmes. */
async function seedFullAudit(siteId: string, label: string) {
  const audit = await seedAudit(t, siteId, { status: "SUCCESS", startedAt: ago(3), finishedAt: ago(3), pagesCrawled: 9 });
  const ids = await seedPages(t, audit.id, [
    { url: u("") + label, depth: 0, inlinks: 9 },
    { url: u("p1") + label, depth: 1, inlinks: 5 },
    { url: u("p2") + label, depth: 1, inlinks: 5 },
    { url: u("orpheline1") + label, depth: null, inlinks: 0, inSitemap: true },
    { url: u("orpheline2") + label, depth: null, inlinks: 0, inSitemap: true },
    { url: u("profonde") + label, depth: 5, inlinks: 1, inSitemap: true },
    { url: u("isolee") + label, depth: 2, inlinks: 0, inSitemap: false },
    { url: u("disparue") + label, depth: 2, inlinks: 5, statusCode: 404 },
    { url: u("panne") + label, depth: 2, inlinks: 5, statusCode: 500 },
  ]);
  const p = (n: string) => u(n) + label;
  await seedLinks(t, audit.id, ids, [
    { fromUrl: p("p1"), toPageUrl: p("disparue"), toStatus: 404 },
    { fromUrl: p("p2"), toPageUrl: p("disparue"), toStatus: 404 },
    { fromUrl: p("p2"), toPageUrl: p("panne"), toStatus: 500 },
    { fromUrl: p("p1"), toPageUrl: p("p2"), toStatus: 200 },
    { fromUrl: p("p1"), toUrl: "https://ailleurs.example/x", isInternal: false, toStatus: 404 }, // externe : ignoré
  ]);
  return { audit, ids };
}

describe("generateAuditIdeas", () => {
  it("un site sans audit donne []", async () => {
    const site = await seedSite(t);
    expect(await gen.generateAuditIdeas(site.id, NOW)).toEqual([]);
    expect(await gen.loadAuditIdeaInput(site.id)).toEqual({
      technical: { totalPages: 0, issues: [] },
      links: { totalPages: 0, orphanCount: 0, orphanExamples: [], weakPages: [], brokenTargets: [] },
    });
  });

  it("un audit sans problème, sans orpheline ni lien cassé donne []", async () => {
    const site = await seedSite(t);
    const audit = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), pagesCrawled: 2 });
    await seedPages(t, audit.id, [{ url: u("a"), depth: 0, inlinks: 5 }, { url: u("b"), depth: 1, inlinks: 5 }]);
    expect(await gen.generateAuditIdeas(site.id, NOW)).toEqual([]);
  });

  it("produit les idées techniques et de liens du dernier audit lisible", async () => {
    const site = await seedSite(t);
    const { audit, ids } = await seedFullAudit(site.id, "");
    const custom = await t.db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Pages sans prix", severity: "NOTICE", filter: "{}" } });
    await addIssues(audit.id, ids, [
      ["h1-missing", u("p1"), "WARNING"],
      ["h1-missing", u("p2"), "WARNING"],
      ["h1-missing", u("profonde"), "WARNING"],
      ["h1-missing", u("isolee"), "WARNING"],
      ["h1-missing", u("orpheline1"), "WARNING"],
      ["h1-missing", u("orpheline2"), "WARNING"], // 6 pages sur 9 : plus de 25 % et au moins 5 pages
      ["page-http-4xx", u("disparue"), "ERROR"],
      ["robots-missing", null, "WARNING"],
      ["response-fast", u("p1"), "NOTICE"], // informatif : écarté
      ["page-orphan", u("orpheline1"), "WARNING"], // traité par l'idée liens
      ["internal-link-broken", u("p1"), "ERROR"], // traité par l'idée liens
      ["page-one-inlink", u("profonde"), "NOTICE"], // traité par l'idée liens
      ["custom:supprime", u("p1"), "NOTICE"], // contrôle personnalisé supprimé
      [`custom:${custom.id}`, u("p1"), "NOTICE"],
    ]);

    const list = await gen.generateAuditIdeas(site.id, NOW);
    const technical = list.filter((c) => c.type === "technical");
    expect(technical.map((c) => c.subject)).toEqual(["page-http-4xx", "h1-missing", "robots-missing", `custom:${custom.id}`]);
    expect(technical.map((c) => c.priority)).toEqual(["high", "high", "medium", "low"]);
    const h1 = technical[1];
    expect(h1.title).toBe("Corriger : H1 absents (6 pages)");
    expect(h1.rationale).toEqual({ controle: "H1 absents", gravite: "Avertissement", occurrences: 6, pages: 6, pages_explorees: 9, part_pages_pct: 66.67 });
    expect(technical[2].title).toBe("Corriger : Fichier robots.txt absent");
    expect(technical[3].title).toBe("Corriger : Pages sans prix (1 page)");

    const orphan = list.find((c) => c.rule === "orphan-pages");
    expect(orphan).toMatchObject({ type: "links", subject: "site", priority: "high", title: "Relier 2 pages orphelines au maillage interne" }); // 2 sur 9 pages : plus de 10 %
    expect(orphan?.rationale).toMatchObject({ pages_orphelines: 2, pages_explorees: 9 });
    expect(String(orphan?.rationale.exemples).split(" ; ").sort()).toEqual([u("orpheline1"), u("orpheline2")]);

    const weak = list.filter((c) => c.rule === "weakly-linked");
    expect(weak.map((c) => [c.subject, c.priority])).toEqual([
      [u("profonde"), "medium"],
      [u("isolee"), "low"],
    ]);
    expect(weak[0].rationale).toEqual({ liens_entrants: 1, profondeur: 5, dans_sitemap: true });

    const brokenIdeas = list.filter((c) => c.rule === "broken-internal-links");
    expect(brokenIdeas.map((c) => [c.subject, c.priority])).toEqual([
      [u("panne"), "high"],
      [u("disparue"), "medium"],
    ]);
    const gone = brokenIdeas.find((c) => c.subject === u("disparue"));
    expect(gone?.rationale).toMatchObject({ statut_http: 404, liens_entrants: 2, pages_sources: 2 });
    expect(String(gone?.rationale.exemples).split(" ; ").sort()).toEqual([u("p1"), u("p2")]);

    for (const c of list) {
      expect(c.source).toBe("audit");
      expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
    }
  });

  it("ignore un audit plus récent en échec, un audit purgé et un audit plus ancien", async () => {
    const site = await seedSite(t);
    const { audit, ids } = await seedFullAudit(site.id, "");
    await addIssues(audit.id, ids, [["h1-missing", u("p1"), "WARNING"]]);

    const failed = await seedAudit(t, site.id, { status: "FAILED", startedAt: ago(1), pagesCrawled: 3 });
    const purged = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(0.5), pagesCrawled: 3, detailsPurgedAt: new Date() });
    const older = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(20), pagesCrawled: 3 });
    for (const [a, check] of [[failed, "echec-ignore"], [purged, "purge-ignore"], [older, "ancien-ignore"]] as const) {
      const pageIds = await seedPages(t, a.id, [{ url: u("z"), depth: 1 }]);
      await addIssues(a.id, pageIds, [[check, u("z"), "ERROR"]]);
    }

    const list = await gen.generateAuditIdeas(site.id, NOW);
    const subjects = list.filter((c) => c.type === "technical").map((c) => c.subject);
    expect(subjects).toEqual(["h1-missing"]);
    expect(list.some((c) => c.subject.includes(u("z")))).toBe(false);
  });

  it("n'invente aucune orpheline quand la source « site » était désactivée", async () => {
    const site = await seedSite(t);
    const { audit } = await seedFullAudit(site.id, "");
    await t.db.prisma.siteAudit.update({ where: { id: audit.id }, data: { settingsSnapshot: JSON.stringify({ sourceSite: false }) } });
    const list = await gen.generateAuditIdeas(site.id, NOW);
    expect(list.some((c) => c.rule === "orphan-pages")).toBe(false);
  });

  it("ne compte pas comme orpheline une page hors sitemap, en erreur ou non HTML", async () => {
    const site = await seedSite(t);
    const audit = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), pagesCrawled: 5 });
    await seedPages(t, audit.id, [
      { url: u("ok"), depth: null, inSitemap: true },
      { url: u("hors-sitemap"), depth: null, inSitemap: false },
      { url: u("erreur"), depth: null, inSitemap: true, statusCode: 404 },
      { url: u("pdf"), depth: null, inSitemap: true, contentType: "application/pdf" },
      { url: u("accueil"), depth: 0, inlinks: 5 },
    ]);
    const input = await gen.loadAuditIdeaInput(site.id);
    expect(input.links.orphanCount).toBe(1);
    expect(input.links.orphanExamples).toEqual([u("ok")]);
  });

  it("borne le volume : au plus 25 idées par règle", async () => {
    const site = await seedSite(t);
    const audit = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), pagesCrawled: 130 });
    const pages = [{ url: u("accueil"), depth: 0, inlinks: 50 }];
    for (let i = 0; i < 60; i++) pages.push({ url: u(`peu-liee-${i}`), depth: 1 + (i % 3), inlinks: i % 2 });
    for (let i = 0; i < 40; i++) pages.push({ url: u(`cassee-${i}`), depth: 2, inlinks: 5, statusCode: 404 } as (typeof pages)[number] & { statusCode: number });
    const ids = await seedPages(t, audit.id, pages);
    await seedLinks(
      t,
      audit.id,
      ids,
      Array.from({ length: 40 }, (_, i) => ({ fromUrl: u("accueil"), toPageUrl: u(`cassee-${i}`), toStatus: 404 })),
    );
    const list = await gen.generateAuditIdeas(site.id, NOW);
    expect(list.filter((c) => c.rule === "weakly-linked")).toHaveLength(25);
    expect(list.filter((c) => c.rule === "broken-internal-links")).toHaveLength(25);
  });

  it("isole les sites : un second site n'est pas mélangé", async () => {
    const a = await seedSite(t, { name: "A", domain: "a.example" });
    const b = await seedSite(t, { name: "B", domain: "b.example" });
    const { audit, ids } = await seedFullAudit(a.id, "-a");
    await addIssues(audit.id, ids, [["h1-missing", u("p1-a"), "WARNING"]]);
    expect(await gen.generateAuditIdeas(b.id, NOW)).toEqual([]);

    const { audit: auditB, ids: idsB } = await seedFullAudit(b.id, "-b");
    await addIssues(auditB.id, idsB, [["title-missing", u("p1-b"), "ERROR"]]);

    const listA = await gen.generateAuditIdeas(a.id, NOW);
    const listB = await gen.generateAuditIdeas(b.id, NOW);
    expect(listA.filter((c) => c.type === "technical").map((c) => c.subject)).toEqual(["h1-missing"]);
    expect(listB.filter((c) => c.type === "technical").map((c) => c.subject)).toEqual(["title-missing"]);
    expect(listA.filter((c) => c.page !== null).every((c) => c.page?.endsWith("-a"))).toBe(true);
    expect(listB.filter((c) => c.page !== null).every((c) => c.page?.endsWith("-b"))).toBe(true);
  });
});
