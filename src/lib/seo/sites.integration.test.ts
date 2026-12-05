import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { siteCreateSchema, sitePatchSchema } from "@/lib/seo/sites-schemas";
import type { UmamiClient } from "@/lib/umami";

/**
 * Sites, dossiers, concurrents et import Umami contre une VRAIE base SQLite temporaire (migrations réelles).
 */

let dir: string;
let sites: typeof import("@/lib/seo/sites");
let db: typeof import("@/lib/db");
let purge: typeof import("@/lib/seo/purge");

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-sites-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sites = await import("@/lib/seo/sites");
  purge = await import("@/lib/seo/purge");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

// Chaque test part d'une base vide pour les tables du module.
beforeEach(async () => {
  await db.prisma.projectRepo.deleteMany();
  await db.prisma.project.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.siteFolder.deleteMany();
});

const make = (input: Record<string, unknown>) => sites.createSite(siteCreateSchema.parse(input));
const status = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, message: e.message };
    throw e;
  }
  throw new Error("devait échouer");
};

describe("sites", () => {
  it("création : valeurs par défaut et nom par défaut = domaine", async () => {
    const site = await make({ domain: "https://www.Exemple.com/" });
    expect(site).toMatchObject({
      name: "exemple.com",
      domain: "exemple.com",
      scope: "DOMAIN",
      scopeValue: "exemple.com",
      country: "ci",
      language: "fr",
      city: null,
      gscProperty: null,
      ga4PropertyId: null,
      umamiWebsiteId: null,
      folderId: null,
      archived: false,
      archivedAt: null,
    });
    expect(new Date(site.createdAt).toISOString()).toBe(site.createdAt);
    const detail = await sites.getSite(site.id);
    expect(detail).toMatchObject({ id: site.id, competitors: [], folder: null, repo: null });
  });

  it("getSite : 404 si inconnu", async () => {
    expect(await status(sites.getSite("nope"))).toEqual({ status: 404, message: "Site introuvable." });
  });

  it("un site Umami déjà lié → 409 ; dossier inexistant → 400", async () => {
    await make({ name: "Premier", domain: "a.com", umamiWebsiteId: U1 });
    expect(await status(make({ domain: "b.com", umamiWebsiteId: U1 }))).toEqual({ status: 409, message: "Ce site Umami est déjà lié au site « Premier »." });
    expect(await status(make({ domain: "b.com", folderId: "fantome" }))).toEqual({ status: 400, message: "Ce dossier n'existe plus." });
    const b = await make({ domain: "b.com" });
    expect(await status(sites.updateSite(b.id, sitePatchSchema.parse({ umamiWebsiteId: U1 })))).toMatchObject({ status: 409 });
    expect(await status(sites.updateSite(b.id, sitePatchSchema.parse({ folderId: "fantome" })))).toMatchObject({ status: 400 });
    // Se relier à son propre UUID n'est pas un conflit.
    const a = (await sites.listSites()).sites.find((s) => s.name === "Premier")!;
    await expect(sites.updateSite(a.id, sitePatchSchema.parse({ umamiWebsiteId: U1, city: "Abidjan" }))).resolves.toMatchObject({ city: "Abidjan" });
  });

  it("modification : champs, effacement, et portée recalculée", async () => {
    const site = await make({ domain: "exemple.com", city: "Abidjan", gscProperty: "sc-domain:exemple.com" });

    let up = await sites.updateSite(site.id, sitePatchSchema.parse({ name: "Renommé", city: "", ga4PropertyId: "properties/424242" }));
    expect(up).toMatchObject({ name: "Renommé", city: null, gscProperty: "sc-domain:exemple.com", ga4PropertyId: "424242", scope: "DOMAIN", scopeValue: "exemple.com" });

    up = await sites.updateSite(site.id, sitePatchSchema.parse({ scope: "SUBFOLDER", scopeValue: "blog" }));
    expect(up).toMatchObject({ scope: "SUBFOLDER", domain: "exemple.com", scopeValue: "exemple.com/blog" });

    // Changer le domaine sans toucher à la portée « sous-dossier » redemande le chemin... sauf s'il est fourni.
    up = await sites.updateSite(site.id, sitePatchSchema.parse({ domain: "https://www.nouveau.org", scopeValue: "/docs/" }));
    expect(up).toMatchObject({ domain: "nouveau.org", scope: "SUBFOLDER", scopeValue: "nouveau.org/docs" });

    expect(await status(sites.updateSite(site.id, sitePatchSchema.parse({ scope: "SUBFOLDER", scopeValue: "" })))).toEqual({
      status: 400,
      message: "Indiquez le sous-dossier suivi, par ex. /blog.",
    });

    up = await sites.updateSite(site.id, sitePatchSchema.parse({ scope: "SUBDOMAIN", scopeValue: "app.nouveau.org" }));
    expect(up).toMatchObject({ scope: "SUBDOMAIN", domain: "app.nouveau.org", scopeValue: "app.nouveau.org" });

    up = await sites.updateSite(site.id, sitePatchSchema.parse({ scope: "URL", scopeValue: "https://app.nouveau.org/offre#x" }));
    expect(up).toMatchObject({ scope: "URL", domain: "app.nouveau.org", scopeValue: "https://app.nouveau.org/offre" });

    up = await sites.updateSite(site.id, sitePatchSchema.parse({ scope: "DOMAIN" }));
    expect(up).toMatchObject({ scope: "DOMAIN", domain: "app.nouveau.org", scopeValue: "app.nouveau.org" });

    expect(await status(sites.updateSite("nope", sitePatchSchema.parse({ name: "x" })))).toMatchObject({ status: 404 });
  });

  it("archivage : idempotent, date conservée, site archivé modifiable, masqué de la liste par défaut", async () => {
    const site = await make({ domain: "exemple.com" });
    const first = await sites.setSiteArchived(site.id, true);
    expect(first.archived).toBe(true);
    expect(first.archivedAt).not.toBeNull();
    const again = await sites.setSiteArchived(site.id, true);
    expect(again.archivedAt).toBe(first.archivedAt);
    expect(again.updatedAt).toBe(first.updatedAt);

    expect((await sites.listSites()).sites).toHaveLength(0);
    expect((await sites.listSites({ includeArchived: true })).sites).toHaveLength(1);
    await expect(sites.updateSite(site.id, sitePatchSchema.parse({ city: "Dakar" }))).resolves.toMatchObject({ city: "Dakar", archived: true });

    const back = await sites.setSiteArchived(site.id, false);
    expect(back).toMatchObject({ archived: false, archivedAt: null });
    await expect(sites.setSiteArchived(site.id, false)).resolves.toMatchObject({ archived: false });
    expect(await status(sites.setSiteArchived("nope", true))).toMatchObject({ status: 404 });
  });

  it("liste triée par nom (collation française)", async () => {
    for (const name of ["zèbre", "Zoo", "école", "Alpha"]) await make({ name, domain: `${name.normalize("NFD").replace(/\W/g, "")}.com` });
    expect((await sites.listSites()).sites.map((s) => s.name)).toEqual(["Alpha", "école", "zèbre", "Zoo"]);
  });

  it("suppression : concurrents supprimés ; mots-clés rattachés et relevés CONSERVÉS (orphelins), dépôts intouchés ; recréation : ils reviennent", async () => {
    const site = await make({ domain: "exemple.com", umamiWebsiteId: U1 });
    await sites.addCompetitor(site.id, { domain: "rival.com", name: null });
    const project = await db.prisma.project.create({ data: { name: "Projet" } });
    await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "acme/exemple", siteId: U1 } });
    const kw = await db.prisma.seoKeyword.create({ data: { siteId: U1, siteDomain: "exemple.com", query: "audit seo", status: "TRACKED", seoSiteId: site.id } });
    await db.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", position: 4 } });

    await sites.deleteSite(site.id);

    expect(await db.prisma.site.count()).toBe(0);
    expect(await db.prisma.siteCompetitor.count()).toBe(0);
    // mot-clé et relevé conservés, devenus orphelins
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).toMatchObject({ siteId: U1, seoSiteId: null, status: "TRACKED" });
    expect(await db.prisma.seoRankCheck.findMany({ where: { keywordId: kw.id } })).toMatchObject([{ siteId: null, position: 4 }]);
    expect(await db.prisma.projectRepo.count({ where: { siteId: U1 } })).toBe(1);
    expect(await status(sites.deleteSite(site.id))).toEqual({ status: 404, message: "Site introuvable." });

    // site recréé avec le même UUID Umami : mot-clé et relevé reviennent, repointés vers le nouveau Site.id
    const back = await make({ domain: "exemple.com", umamiWebsiteId: U1 });
    expect(back.id).not.toBe(site.id);
    expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).seoSiteId).toBe(back.id);
    expect(await db.prisma.seoRankCheck.findMany({ where: { keywordId: kw.id } })).toMatchObject([{ siteId: back.id, position: 4 }]);
  });

  it("suppression : les tables du chantier « seo-rivaliser » du site partent (par lots pour les plus grosses), celles d'un autre site et les annotations globales restent", async () => {
    const p = db.prisma;
    /** Une ligne dans chaque nouvelle table rattachée au site (plusieurs pour les tables vidées par lots). */
    async function seed(siteId: string) {
      const kw = await p.seoKeyword.create({ data: { siteId: `umami-${siteId}`, siteDomain: "x.com", query: "mot", seoSiteId: siteId } });
      await p.seoChartAnnotation.create({ data: { siteId, date: "2026-12-01", type: "deploy", label: "Mise en ligne" } });
      await p.seoPaaQuestion.create({ data: { siteId, keywordId: kw.id, keyword: "mot", question: "Pourquoi ?" } });
      await p.seoCtrCurve.create({ data: { siteId, device: "all", points: "[]", sampleImpressions: 10 } });
      await p.seoCompetitorSnapshot.create({ data: { siteId, domain: "rival.com", month: "2026-11", organicTraffic: 120.5 } });
      await p.seoCompetitorPage.create({ data: { siteId, domain: "rival.com", url: "https://rival.com/nouvelle" } });
      await p.seoDisavow.create({ data: { siteId, type: "domain", value: "spam.com" } });
      await p.seoAiVisibilitySchedule.create({ data: { siteId, frequency: "weekly", day: 1, maxCostUsd: 2 } });
      await p.seoBotVisitDay.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ siteId, day: "2026-12-01", bot: "GPTBot", path: `/p${i}`, status: 200, hits: 3 })) });
      await p.seoAiReferralDay.create({ data: { siteId, day: "2026-12-01", source: "chatgpt", visits: 2 } });
      await p.seoIndexNowSubmission.create({ data: { siteId, urlCount: 1, urlsSample: '["https://x.com/"]', httpStatus: 200, ok: true } });
      await p.seoWebVitalDay.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ siteId, day: "2026-12-01", path: `/p${i}`, device: "mobile", metric: "LCP", p75: 2400, samples: 4 })) });
    }
    const counts = async (siteId: string) => [
      await p.seoChartAnnotation.count({ where: { siteId } }),
      await p.seoPaaQuestion.count({ where: { siteId } }),
      await p.seoCtrCurve.count({ where: { siteId } }),
      await p.seoCompetitorSnapshot.count({ where: { siteId } }),
      await p.seoCompetitorPage.count({ where: { siteId } }),
      await p.seoDisavow.count({ where: { siteId } }),
      await p.seoAiVisibilitySchedule.count({ where: { siteId } }),
      await p.seoBotVisitDay.count({ where: { siteId } }),
      await p.seoAiReferralDay.count({ where: { siteId } }),
      await p.seoIndexNowSubmission.count({ where: { siteId } }),
      await p.seoWebVitalDay.count({ where: { siteId } }),
    ];
    const a = await make({ domain: "a.com" });
    const b = await make({ domain: "b.com" });
    await seed(a.id);
    await seed(b.id);
    await p.seoChartAnnotation.create({ data: { siteId: null, date: "2026-11-11", type: "google_update", label: "Mise à jour principale" } });
    const before = [1, 1, 1, 1, 1, 1, 1, 5, 1, 1, 5];
    expect(await counts(a.id)).toEqual(before);

    const sql = vi.spyOn(p, "$executeRawUnsafe");
    await sites.deleteSite(a.id, { batchRows: 2, pauseMs: 0 });
    const batched = (table: string) => sql.mock.calls.filter(([q]) => String(q).includes(`DELETE FROM "${table}"`)).length;
    // 5 lignes par lots de 2 : 2+2+1 puis une passe vide.
    expect(batched("SeoBotVisitDay")).toBe(4);
    expect(batched("SeoWebVitalDay")).toBe(4);
    sql.mockRestore();

    expect(await counts(a.id)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await counts(b.id)).toEqual(before);
    expect(await p.seoChartAnnotation.count({ where: { siteId: null } })).toBe(1);
  });

  it("dépôt lié : retrouvé par l'UUID Umami du site", async () => {
    const linked = await make({ domain: "exemple.com", umamiWebsiteId: U1 });
    const other = await make({ domain: "autre.com", umamiWebsiteId: U2 });
    const manual = await make({ domain: "manuel.com" });
    const project = await db.prisma.project.create({ data: { name: "Mon projet" } });
    const repo = await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "acme/exemple", siteId: U1 } });

    expect((await sites.getSite(linked.id)).repo).toEqual({
      id: repo.id,
      fullName: "acme/exemple",
      url: "https://github.com/acme/exemple",
      projectId: project.id,
      projectName: "Mon projet",
    });
    expect((await sites.getSite(other.id)).repo).toBeNull();
    expect((await sites.getSite(manual.id)).repo).toBeNull();
  });

  it("dépôt lié d'un site sans Umami : retrouvé par l'identifiant du Site ; il suit le site quand un UUID Umami est ajouté", async () => {
    const manual = await make({ domain: "manuel.com" });
    const project = await db.prisma.project.create({ data: { name: "Mon projet" } });
    const repo = await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: "acme/manuel", siteId: manual.id } });
    expect((await sites.getSite(manual.id)).repo).toMatchObject({ id: repo.id, fullName: "acme/manuel" });

    const updated = await sites.updateSite(manual.id, { umamiWebsiteId: U3 });
    expect(updated.repo).toMatchObject({ id: repo.id });
    expect((await db.prisma.projectRepo.findUniqueOrThrow({ where: { id: repo.id } })).siteId).toBe(U3);
  });
});

describe("rattachement des mots-clés hérités", () => {
  const orphan = (siteId: string, query: string) =>
    db.prisma.seoKeyword.create({ data: { siteId, siteDomain: "exemple.com", query, status: "TRACKED", source: "serper" } });
  const seoSiteOf = async (query: string) => (await db.prisma.seoKeyword.findFirstOrThrow({ where: { query } })).seoSiteId;

  it("création avec un site Umami : les orphelins de cet UUID sont rattachés, les autres restent orphelins", async () => {
    await orphan(U1, "mot un");
    await orphan(U2, "mot deux");
    const site = await make({ domain: "exemple.com", umamiWebsiteId: U1 });
    expect(await seoSiteOf("mot un")).toBe(site.id);
    expect(await seoSiteOf("mot deux")).toBeNull();
  });

  it("changement de site Umami : rattache les orphelins du nouvel UUID", async () => {
    const site = await make({ domain: "exemple.com" });
    await orphan(U2, "mot tardif");
    expect(await seoSiteOf("mot tardif")).toBeNull();
    await sites.updateSite(site.id, sitePatchSchema.parse({ umamiWebsiteId: U2 }));
    expect(await seoSiteOf("mot tardif")).toBe(site.id);
  });

  it("une mise à jour sans effet sur le rattachement (nom) ne rattache rien", async () => {
    const site = await make({ domain: "exemple.com" });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, siteDomain: "exemple.com", query: "orphelin du site", status: "TRACKED" } });
    await sites.updateSite(site.id, sitePatchSchema.parse({ name: "Nouveau nom" }));
    expect(await seoSiteOf("orphelin du site")).toBeNull();
  });

  it("site archivé : la mise à jour réussit sans rattacher (jamais bloquée)", async () => {
    const site = await make({ domain: "exemple.com" });
    await sites.setSiteArchived(site.id, true);
    await orphan(U3, "mot archive");
    const detail = await sites.updateSite(site.id, sitePatchSchema.parse({ umamiWebsiteId: U3 }));
    expect(detail.umamiWebsiteId).toBe(U3);
    expect(await seoSiteOf("mot archive")).toBeNull();
  });
});

describe("dossiers", () => {
  it("création : positions 0,1,2 ; doublon insensible à la casse → 409", async () => {
    const a = await sites.createFolder("  Clients ");
    const b = await sites.createFolder("Internes");
    expect([a.name, a.position, a.siteCount]).toEqual(["Clients", 0, 0]);
    expect(b.position).toBe(1);
    expect(await status(sites.createFolder("clients"))).toEqual({ status: 409, message: "Un dossier porte déjà ce nom." });
    expect((await sites.listFolders()).map((f) => f.name)).toEqual(["Clients", "Internes"]);
  });

  it("renommage : 404, doublon, et son propre nom reste permis", async () => {
    const a = await sites.createFolder("Clients");
    await sites.createFolder("Internes");
    expect(await status(sites.renameFolder("nope", "X"))).toEqual({ status: 404, message: "Dossier introuvable." });
    expect(await status(sites.renameFolder(a.id, "INTERNES"))).toMatchObject({ status: 409 });
    await expect(sites.renameFolder(a.id, "CLIENTS")).resolves.toMatchObject({ name: "CLIENTS" });
    await expect(sites.renameFolder(a.id, "Partenaires")).resolves.toMatchObject({ name: "Partenaires", position: 0 });
  });

  it("réordonnancement : valide, puis invalide (manquant, doublon, inconnu)", async () => {
    const a = await sites.createFolder("A");
    const b = await sites.createFolder("B");
    const c = await sites.createFolder("C");
    const res = await sites.reorderFolders([c.id, a.id, b.id]);
    expect(res.map((f) => [f.name, f.position])).toEqual([["C", 0], ["A", 1], ["B", 2]]);
    for (const bad of [[a.id, b.id], [a.id, a.id, b.id], [a.id, b.id, "inconnu"], [a.id, b.id, c.id, c.id], []]) {
      expect(await status(sites.reorderFolders(bad))).toMatchObject({ status: 400 });
    }
    expect((await sites.listFolders()).map((f) => f.name)).toEqual(["C", "A", "B"]);
  });

  it("suppression : les sites passent sans dossier, positions renumérotées, nombre de sites (archivés compris)", async () => {
    const a = await sites.createFolder("A");
    const b = await sites.createFolder("B");
    const c = await sites.createFolder("C");
    const s1 = await make({ domain: "un.com", folderId: b.id });
    const s2 = await make({ domain: "deux.com", folderId: b.id });
    await sites.setSiteArchived(s2.id, true);
    expect((await sites.listFolders()).find((f) => f.id === b.id)?.siteCount).toBe(2);
    expect((await sites.listSites()).folders.find((f) => f.id === b.id)?.siteCount).toBe(2);
    expect((await sites.getSite(s1.id)).folder).toEqual({ id: b.id, name: "B" });

    await sites.deleteFolder(b.id);
    expect((await sites.getSite(s1.id)).folderId).toBeNull();
    expect((await sites.getSite(s2.id)).folder).toBeNull();
    expect(await db.prisma.site.count()).toBe(2);
    expect((await sites.listFolders()).map((f) => [f.id, f.position])).toEqual([[a.id, 0], [c.id, 1]]);
    expect(await status(sites.deleteFolder(b.id))).toMatchObject({ status: 404 });
  });
});

describe("concurrents", () => {
  it("ajout, tri par domaine, doublon, domaine du site, 10 au plus", async () => {
    const site = await make({ domain: "exemple.com" });
    const z = await sites.addCompetitor(site.id, { domain: "zeta.com", name: "Zeta" });
    expect(z).toMatchObject({ domain: "zeta.com", name: "Zeta" });
    await sites.addCompetitor(site.id, { domain: "alpha.com", name: null });
    expect(await status(sites.addCompetitor(site.id, { domain: "alpha.com", name: null }))).toEqual({ status: 409, message: "Ce concurrent est déjà dans la liste." });
    expect(await status(sites.addCompetitor(site.id, { domain: "exemple.com", name: null }))).toEqual({ status: 400, message: "Ce domaine est celui du site lui-même." });
    expect(await status(sites.addCompetitor("nope", { domain: "x.com", name: null }))).toMatchObject({ status: 404 });
    expect((await sites.listCompetitors(site.id)).map((c) => c.domain)).toEqual(["alpha.com", "zeta.com"]);
    expect((await sites.getSite(site.id)).competitors.map((c) => c.domain)).toEqual(["alpha.com", "zeta.com"]);

    for (let i = 0; i < 8; i++) await sites.addCompetitor(site.id, { domain: `c${i}.com`, name: null });
    expect(await sites.listCompetitors(site.id)).toHaveLength(10);
    expect(await status(sites.addCompetitor(site.id, { domain: "onzieme.com", name: null }))).toEqual({ status: 409, message: "Un site suit 10 concurrents au plus." });
    expect(await status(sites.listCompetitors("nope"))).toMatchObject({ status: 404 });
  });

  it("la limite tient sous concurrence", async () => {
    const site = await make({ domain: "exemple.com" });
    const results = await Promise.allSettled(Array.from({ length: 14 }, (_, i) => sites.addCompetitor(site.id, { domain: `rival${i}.com`, name: null })));
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(await db.prisma.siteCompetitor.count({ where: { siteId: site.id } })).toBeLessThanOrEqual(10);
  });

  it("retrait : un concurrent d'un autre site → 404, le bon → supprimé", async () => {
    const s1 = await make({ domain: "un.com" });
    const s2 = await make({ domain: "deux.com" });
    const c1 = await sites.addCompetitor(s1.id, { domain: "rival.com", name: null });
    expect(await status(sites.removeCompetitor(s2.id, c1.id))).toEqual({ status: 404, message: "Concurrent introuvable." });
    expect(await sites.listCompetitors(s1.id)).toHaveLength(1);
    await sites.removeCompetitor(s1.id, c1.id);
    expect(await sites.listCompetitors(s1.id)).toHaveLength(0);
    expect(await status(sites.removeCompetitor(s1.id, c1.id))).toMatchObject({ status: 404 });
    // Le même concurrent peut ensuite être suivi par un autre site.
    await expect(sites.addCompetitor(s2.id, { domain: "rival.com", name: null })).resolves.toMatchObject({ domain: "rival.com" });
  });
});

describe("import des sites Umami", () => {
  const fakeUmami = (data: { id: string; name: string; domain: string | null }[]): UmamiClient => ({
    get: (async (path: string) => {
      if (path !== "/api/websites") throw new Error(`appel inattendu ${path}`);
      return { data };
    }) as UmamiClient["get"],
  });
  const snapshot = async () => (await db.prisma.site.findMany({ orderBy: { id: "asc" } })).map((s) => JSON.stringify(s));

  it("client null → non configuré, rien d'écrit", async () => {
    expect(await sites.importUmamiSites(null)).toEqual({ configured: false, created: [], existing: 0, linked: [], skipped: [], redirectSiteId: null });
    expect(await db.prisma.site.count()).toBe(0);
  });

  it("1re exécution crée, 2e ne change RIEN", async () => {
    const client = fakeUmami([
      { id: U1, name: "Exemple", domain: "https://www.exemple.com" },
      { id: U2, name: "Boutique", domain: "boutique.ci" },
    ]);
    const first = await sites.importUmamiSites(client);
    expect(first.configured).toBe(true);
    expect(first.created.map((s) => [s.name, s.domain, s.scope, s.scopeValue, s.country, s.language, s.umamiWebsiteId])).toEqual([
      ["Boutique", "boutique.ci", "DOMAIN", "boutique.ci", "ci", "fr", U2],
      ["Exemple", "exemple.com", "DOMAIN", "exemple.com", "ci", "fr", U1],
    ]);
    expect([first.existing, first.linked, first.skipped]).toEqual([0, [], []]);
    expect(first.redirectSiteId).toBe(first.created[0].id);

    const before = await snapshot();
    const second = await sites.importUmamiSites(client);
    expect(second).toMatchObject({ configured: true, created: [], linked: [], skipped: [], existing: 2 });
    expect(await snapshot()).toEqual(before);
    // Le site vers lequel rediriger est un site Umami déjà connu : le 1er de la liste Umami.
    const boutique = await db.prisma.site.findUnique({ where: { umamiWebsiteId: U2 } });
    expect(second.redirectSiteId).toBe(boutique!.id);
  });

  it("un site Umami déjà lié (même archivé) n'est ni modifié ni dupliqué", async () => {
    const mine = await make({ name: "Nom perso", domain: "autre.org", umamiWebsiteId: U1 });
    await sites.setSiteArchived(mine.id, true);
    const before = await snapshot();
    const res = await sites.importUmamiSites(fakeUmami([{ id: U1, name: "Exemple", domain: "exemple.com" }]));
    expect(res).toMatchObject({ created: [], linked: [], existing: 1, redirectSiteId: mine.id });
    expect(await snapshot()).toEqual(before);
  });

  it("rattache un site manuel de même domaine (nom et domaine inchangés)", async () => {
    const manual = await make({ name: "Mon exemple", domain: "exemple.com" });
    const res = await sites.importUmamiSites(fakeUmami([{ id: U1, name: "Exemple (Umami)", domain: "www.Exemple.com" }]));
    expect(res.created).toEqual([]);
    expect(res.linked).toHaveLength(1);
    expect(res.linked[0]).toMatchObject({ id: manual.id, name: "Mon exemple", domain: "exemple.com", umamiWebsiteId: U1 });
    expect(res.redirectSiteId).toBe(manual.id);
    expect(await db.prisma.site.count()).toBe(1);

    const before = await snapshot();
    const again = await sites.importUmamiSites(fakeUmami([{ id: U1, name: "Exemple (Umami)", domain: "exemple.com" }]));
    expect(again).toMatchObject({ linked: [], created: [], existing: 1 });
    expect(await snapshot()).toEqual(before);
  });

  it("suppression → import Umami : mots-clés ET relevés reviennent (site créé), y compris sur un site manuel lié", async () => {
    const old = await make({ domain: "exemple.com", umamiWebsiteId: U1 });
    const kw = await db.prisma.seoKeyword.create({ data: { siteId: U1, siteDomain: "exemple.com", query: "audit seo", status: "TRACKED", seoSiteId: old.id } });
    await db.prisma.seoRankCheck.create({ data: { siteId: old.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", position: 4 } });
    await sites.deleteSite(old.id);
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).toMatchObject({ seoSiteId: null });

    const res = await sites.importUmamiSites(fakeUmami([{ id: U1, name: "Exemple", domain: "exemple.com" }]));
    expect(res.created).toHaveLength(1);
    const id = res.created[0]!.id;
    expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).seoSiteId).toBe(id);
    expect(await db.prisma.seoRankCheck.findMany({ where: { keywordId: kw.id } })).toMatchObject([{ siteId: id, position: 4 }]);
  });

  it("import Umami qui lie un site manuel : les orphelins de cet UUID sont rattachés", async () => {
    const manual = await make({ domain: "exemple.com" });
    const kw = await db.prisma.seoKeyword.create({ data: { siteId: U1, siteDomain: "exemple.com", query: "ancien mot", status: "TRACKED" } });
    const res = await sites.importUmamiSites(fakeUmami([{ id: U1, name: "Exemple", domain: "exemple.com" }]));
    expect(res.linked).toHaveLength(1);
    expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).seoSiteId).toBe(manual.id);
  });

  it("n'accroche pas un site manuel de portée différente ou déjà lié ailleurs", async () => {
    await make({ domain: "exemple.com", scope: "SUBFOLDER", scopeValue: "/blog" });
    await make({ domain: "exemple.com", umamiWebsiteId: U3 });
    const res = await sites.importUmamiSites(fakeUmami([{ id: U1, name: "Exemple", domain: "exemple.com" }]));
    expect(res.linked).toEqual([]);
    expect(res.created).toHaveLength(1);
  });

  it("domaine Umami vide : on essaie le nom, sinon le site est ignoré", async () => {
    const res = await sites.importUmamiSites(
      fakeUmami([
        { id: U1, name: "monsite.ci", domain: null },
        { id: U2, name: "Sans domaine", domain: "" },
        { id: U3, name: "Local", domain: "localhost" },
      ]),
    );
    expect(res.created.map((s) => [s.name, s.domain])).toEqual([["monsite.ci", "monsite.ci"]]);
    expect(res.skipped).toEqual(["Local", "Sans domaine"]);
    expect(await db.prisma.site.count()).toBe(1);
  });

  it("Umami vide → rien à faire, redirection nulle", async () => {
    expect(await sites.importUmamiSites(fakeUmami([]))).toEqual({ configured: true, created: [], existing: 0, linked: [], skipped: [], redirectSiteId: null });
  });

  it("l'erreur d'Umami est propagée telle quelle, sans rien écrire", async () => {
    const boom = new HttpError(502, "Umami est injoignable (http://umami.test).");
    const client: UmamiClient = {
      get: async () => {
        throw boom;
      },
    };
    await expect(sites.importUmamiSites(client)).rejects.toBe(boom);
    expect(await db.prisma.site.count()).toBe(0);
  });
});

describe("changement de source : purge des données importées", () => {
  const seed = async (siteId: string) => {
    const p = db.prisma;
    await p.gscRow.create({ data: { siteId, date: "2026-10-01", query: "q", page: "https://exemple.com/", country: "civ", device: "MOBILE", clicks: 1, impressions: 2, ctr: 0.5, position: 3 } });
    await p.gscDay.create({ data: { siteId, date: "2026-10-01", device: "ALL", clicks: 1, impressions: 2, ctr: 0.5, position: 3 } });
    await p.gscQueryDay.create({ data: { siteId, date: "2026-10-01", query: "q", clicks: 1, impressions: 2, positionSum: 6 } });
    await p.gscPageDay.create({ data: { siteId, date: "2026-10-01", page: "https://exemple.com/", clicks: 1, impressions: 2, positionSum: 6 } });
    await p.gscCountryDay.create({ data: { siteId, date: "2026-10-01", country: "civ", clicks: 1, impressions: 2, positionSum: 6 } });
    await p.ga4DailyPage.create({ data: { siteId, date: "2026-10-01", landingPage: "/", sessions: 4, conversions: 1 } });
    await p.seoSyncRun.create({ data: { siteId, source: "GSC", kind: "BACKFILL", status: "SUCCESS" } });
    await p.seoSyncRun.create({ data: { siteId, source: "GA4", kind: "BACKFILL", status: "SUCCESS" } });
  };
  const counts = async (siteId: string) => {
    await purge.whenPurgesIdle(); // la purge tourne en tâche de fond, par lots : on attend sa fin
    const p = db.prisma;
    const w = { where: { siteId } };
    return {
      gsc: [await p.gscRow.count(w), await p.gscDay.count(w), await p.gscQueryDay.count(w), await p.gscPageDay.count(w), await p.gscCountryDay.count(w)],
      ga4: await p.ga4DailyPage.count(w),
      runGsc: await p.seoSyncRun.count({ where: { siteId, source: "GSC" } }),
      runGa4: await p.seoSyncRun.count({ where: { siteId, source: "GA4" } }),
    };
  };
  const FULL = { gsc: [1, 1, 1, 1, 1], ga4: 1, runGsc: 1, runGa4: 1 };
  const NO_GSC = { gsc: [0, 0, 0, 0, 0], ga4: 1, runGsc: 0, runGa4: 1 };
  const NO_GA4 = { gsc: [1, 1, 1, 1, 1], ga4: 0, runGsc: 1, runGa4: 0 };

  it("changement de gscProperty : purge GSC seule, avertissement présent", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "424242" });
    const other = await make({ domain: "autre.com" });
    await seed(site.id);
    await seed(other.id);
    const up = await sites.updateSite(site.id, sitePatchSchema.parse({ gscProperty: "sc-domain:nouveau.com" }));
    expect(await counts(site.id)).toEqual(NO_GSC);
    expect(await counts(other.id)).toEqual(FULL);
    expect(up.gscProperty).toBe("sc-domain:nouveau.com");
    expect(up.warnings).toHaveLength(1);
    expect(up.warnings![0]).toContain("Search Console");
  });

  it("changement de ga4PropertyId : purge GA4 seule", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "424242" });
    await seed(site.id);
    const up = await sites.updateSite(site.id, sitePatchSchema.parse({ ga4PropertyId: "properties/515151" }));
    expect(await counts(site.id)).toEqual(NO_GA4);
    expect(up.warnings).toHaveLength(1);
    expect(up.warnings![0]).toContain("GA4");
  });

  it("les deux sources changent : deux avertissements, tout est purgé", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "424242" });
    await seed(site.id);
    const up = await sites.updateSite(site.id, sitePatchSchema.parse({ gscProperty: "sc-domain:nouveau.com", ga4PropertyId: "515151" }));
    expect(await counts(site.id)).toEqual({ gsc: [0, 0, 0, 0, 0], ga4: 0, runGsc: 0, runGa4: 0 });
    expect(up.warnings).toHaveLength(2);
  });

  it("valeur identique (même avec des espaces) : aucune purge, aucun avertissement", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "424242" });
    await seed(site.id);
    const up = await sites.updateSite(site.id, sitePatchSchema.parse({ gscProperty: "  sc-domain:exemple.com  ", ga4PropertyId: "properties/424242", city: "Abidjan" }));
    expect(await counts(site.id)).toEqual(FULL);
    expect(up.warnings).toBeUndefined();
    expect(up.city).toBe("Abidjan");
  });

  it("vidage = purge ; renseigner après vide = purge ; champ absent = rien", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com" });
    await seed(site.id);
    const none = await sites.updateSite(site.id, sitePatchSchema.parse({ city: "Abidjan" }));
    expect(none.warnings).toBeUndefined();
    expect(await counts(site.id)).toEqual(FULL);

    const cleared = await sites.updateSite(site.id, sitePatchSchema.parse({ gscProperty: "" }));
    expect(cleared.gscProperty).toBeNull();
    expect(cleared.warnings).toHaveLength(1);
    expect(await counts(site.id)).toEqual(NO_GSC);

    // GA4 était vide : le renseigner est un changement (rien à purger côté lignes, mais le journal GA4 l'est).
    const filled = await sites.updateSite(site.id, sitePatchSchema.parse({ ga4PropertyId: "424242" }));
    expect(filled.warnings).toHaveLength(1);
    expect(await counts(site.id)).toEqual({ gsc: [0, 0, 0, 0, 0], ga4: 0, runGsc: 0, runGa4: 0 });
  });

  it("les concurrents et les autres champs sont intacts", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com" });
    await sites.addCompetitor(site.id, { domain: "rival.com", name: null } as never);
    await seed(site.id);
    const up = await sites.updateSite(site.id, sitePatchSchema.parse({ gscProperty: "sc-domain:nouveau.com" }));
    expect(up.competitors.map((c) => c.domain)).toEqual(["rival.com"]);
  });
});
