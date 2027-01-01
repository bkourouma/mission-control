import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sharedLocationsCache } from "@/lib/dataforseo/locations-cache";
import type { DataForSeoLocation } from "@/lib/dataforseo/locations";
import type { AddCostEstimate } from "@/lib/seo/rank-cost-core";
import type { AddReport, AdoptReport, GscImportReport, ImportReport, SiteKeywordDto, SiteKeywordsDto } from "@/lib/seo/site-keywords";

/** Faux client DataForSEO (aucun réseau) : seule la liste des lieux (gratuite) est utilisée par le suivi par ville. */
const dfs = vi.hoisted(() => ({ client: null as null | { locations: { list: (iso?: string) => Promise<unknown[]> } } }));
vi.mock("@/lib/dataforseo/client", async (original) => ({ ...(await original<typeof import("@/lib/dataforseo/client")>()), tryCreateDataForSeoClient: () => dfs.client }));

/** Routes /api/seo/[siteId]/mots-cles/** et /api/seo/mots-cles-orphelins contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("./route");
let itemRoute: typeof import("./[keywordId]/route");
let importRoute: typeof import("./import/route");
let gscRoute: typeof import("./import-search-console/route");
let adoptRoute: typeof import("./rattacher/route");
let orphansRoute: typeof import("../../mots-cles-orphelins/route");

const UMAMI = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-kwroutes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("./route");
  itemRoute = await import("./[keywordId]/route");
  importRoute = await import("./import/route");
  gscRoute = await import("./import-search-console/route");
  adoptRoute = await import("./rattacher/route");
  orphansRoute = await import("../../mots-cles-orphelins/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  dfs.client = null;
  sharedLocationsCache.clear();
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.gscQueryDay.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const json = async <T>(res: Response) => (await res.json()) as T;
const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });

describe("routes mots-clés d'un site", () => {
  it("POST unitaire (201 + rapport) puis GET avec compteurs et filtres", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    const c = ctx<Parameters<typeof listRoute.POST>[1]>({ siteId: site.id });
    const res = await listRoute.POST(req("POST", `/${site.id}/mots-cles`, { query: "  Logiciel Immo ", tags: ["Blog"], page: "/logiciel" }), c);
    expect(res.status).toBe(201);
    expect(await json<AddReport>(res)).toMatchObject({ added: 1, overLimit: [] });
    const bulk = await listRoute.POST(req("POST", `/${site.id}/mots-cles`, { items: [{ query: "agence web" }, { query: "x" }] }), c);
    expect(bulk.status).toBe(201);
    expect(await json<AddReport>(bulk)).toMatchObject({ added: 1, tooShort: 1 });

    const list = await json<SiteKeywordsDto>(await listRoute.GET(req("GET", `/${site.id}/mots-cles`), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId: site.id })));
    expect(list.counts).toMatchObject({ tracked: 2, limit: 500, remaining: 498 });
    expect(list.keywords.find((k) => k.query === "logiciel immo")).toMatchObject({ tags: ["blog"], page: "/logiciel" });
    const filtered = await json<SiteKeywordsDto>(await listRoute.GET(req("GET", `/${site.id}/mots-cles?tag=blog&q=logi`), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId: site.id })));
    expect(filtered.keywords.map((k) => k.query)).toEqual(["logiciel immo"]);
    const bad = await listRoute.GET(req("GET", `/${site.id}/mots-cles?status=NOPE`), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId: site.id }));
    expect(bad.status).toBe(400);
    expect((await db.prisma.seoKeyword.findFirstOrThrow({ where: { query: "agence web" } })).siteId).toBe(UMAMI);
  });

  it("POST : corps invalide 400, plein 409, site inconnu 404", async () => {
    const site = await mkSite();
    const c = ctx<Parameters<typeof listRoute.POST>[1]>({ siteId: site.id });
    expect((await listRoute.POST(req("POST", `/${site.id}/mots-cles`, "pas du json"), c)).status).toBe(400);
    expect((await listRoute.POST(req("POST", `/${site.id}/mots-cles`, { nope: 1 }), c)).status).toBe(400);
    expect((await listRoute.POST(req("POST", `/${site.id}/mots-cles`, { query: "a" }), c)).status).toBe(400);
    await db.prisma.seoKeyword.createMany({ data: Array.from({ length: 500 }, (_, i) => ({ siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: `plein ${i}`, status: "TRACKED" as const })) });
    const full = await listRoute.POST(req("POST", `/${site.id}/mots-cles`, { query: "un de trop" }), c);
    expect(full.status).toBe(409);
    expect((await json<{ error: string }>(full)).error).toContain("500");
    const unknown = await listRoute.POST(req("POST", "/inconnu/mots-cles", { query: "mot" }), ctx<Parameters<typeof listRoute.POST>[1]>({ siteId: "inconnu" }));
    expect(unknown.status).toBe(404);
  });

  it("PATCH puis DELETE (retrait = REJECTED) ; autre site -> 404", async () => {
    const site = await mkSite();
    const other = await mkSite({ domain: "autre.com", scopeValue: "autre.com" });
    await listRoute.POST(req("POST", `/${site.id}/mots-cles`, { query: "mot" }), ctx<Parameters<typeof listRoute.POST>[1]>({ siteId: site.id }));
    const row = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id } });
    const c = ctx<Parameters<typeof itemRoute.PATCH>[1]>({ siteId: site.id, keywordId: row.id });

    const patched = await itemRoute.PATCH(req("PATCH", `/${site.id}/mots-cles/${row.id}`, { tags: ["A", "b"], page: "https://exemple.com/x", locationCode: 2384, locationLabel: "Côte d'Ivoire" }), c);
    expect(patched.status).toBe(200);
    expect(await json<SiteKeywordDto>(patched)).toMatchObject({ tags: ["a", "b"], page: "https://exemple.com/x", locationCode: 2384 });
    expect((await itemRoute.PATCH(req("PATCH", `/${site.id}/mots-cles/${row.id}`, {}), c)).status).toBe(400);
    expect((await itemRoute.PATCH(req("PATCH", `/${site.id}/mots-cles/${row.id}`, { page: "mauvais" }), c)).status).toBe(400);

    const foreign = ctx<Parameters<typeof itemRoute.PATCH>[1]>({ siteId: other.id, keywordId: row.id });
    expect((await itemRoute.PATCH(req("PATCH", `/${other.id}/mots-cles/${row.id}`, { tags: ["x"] }), foreign)).status).toBe(404);
    expect((await itemRoute.DELETE(req("DELETE", `/${other.id}/mots-cles/${row.id}`), ctx<Parameters<typeof itemRoute.DELETE>[1]>({ siteId: other.id, keywordId: row.id }))).status).toBe(404);

    const del = await itemRoute.DELETE(req("DELETE", `/${site.id}/mots-cles/${row.id}`), ctx<Parameters<typeof itemRoute.DELETE>[1]>({ siteId: site.id, keywordId: row.id }));
    expect(del.status).toBe(200);
    expect(await json<SiteKeywordDto>(del)).toMatchObject({ id: row.id, status: "REJECTED" });
    expect(await db.prisma.seoKeyword.count({ where: { id: row.id } })).toBe(1);
  });

  it("import CSV puis import Search Console", async () => {
    const site = await mkSite();
    const c = ctx<Parameters<typeof importRoute.POST>[1]>({ siteId: site.id });
    const res = await importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, { content: "keyword;tags\nmot un;a\nmot deux;b\n", filename: "x.csv", tags: ["lot"] }), c);
    expect(res.status).toBe(201);
    expect(await json<ImportReport>(res)).toMatchObject({ added: 2, read: 2 });
    expect((await importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, { filename: "x.csv" }), c)).status).toBe(400);
    expect((await importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, { content: "a".repeat(1_048_577) }), c)).status).toBe(400);

    const today = new Date().toISOString().slice(0, 10);
    await db.prisma.gscQueryDay.create({ data: { siteId: site.id, date: today, query: "requete gsc", clicks: 2, impressions: 80, positionSum: 9 } });
    const g = ctx<Parameters<typeof gscRoute.POST>[1]>({ siteId: site.id });
    const gres = await gscRoute.POST(req("POST", `/${site.id}/mots-cles/import-search-console`, { limit: 10 }), g);
    expect(gres.status).toBe(201);
    expect(await json<GscImportReport>(gres)).toMatchObject({ candidates: 1, selected: 1, report: { added: 1 } });
    expect((await gscRoute.POST(req("POST", `/${site.id}/mots-cles/import-search-console`, { limit: 0 }), g)).status).toBe(400);
    // Corps absent : valeurs par défaut.
    expect((await gscRoute.POST(req("POST", `/${site.id}/mots-cles/import-search-console`), g)).status).toBe(201);
  });

  it("orphelins : liste, compteur, rattachement", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    await db.prisma.seoKeyword.createMany({
      data: [
        { siteId: UMAMI, siteDomain: "x.com", query: "herite", status: "TRACKED" },
        { siteId: "ailleurs", siteDomain: "y.com", query: "perdu", status: "TRACKED" },
      ],
    });
    const listed = await json<{ count: number; keywords: { query: string }[] }>(await orphansRoute.GET());
    expect(listed.count).toBe(2);
    const res = await adoptRoute.POST(req("POST", `/${site.id}/mots-cles/rattacher`), ctx<Parameters<typeof adoptRoute.POST>[1]>({ siteId: site.id }));
    expect(res.status).toBe(200);
    expect(await json<AdoptReport>(res)).toMatchObject({ adopted: 1, skipped: 0 });
    const after = await json<{ count: number; keywords: { query: string }[] }>(await orphansRoute.GET());
    expect(after.keywords.map((k) => k.query)).toEqual(["perdu"]);
  });

  it("site archivé : 400 sur toute écriture, lecture permise", async () => {
    const site = await mkSite({ archivedAt: new Date() });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "mot", status: "TRACKED" } });
    const row = await db.prisma.seoKeyword.findFirstOrThrow();
    const p = { siteId: site.id };
    const calls = [
      listRoute.POST(req("POST", `/${site.id}/mots-cles`, { query: "autre mot" }), ctx<Parameters<typeof listRoute.POST>[1]>(p)),
      itemRoute.PATCH(req("PATCH", `/${site.id}/mots-cles/${row.id}`, { tags: ["x"] }), ctx<Parameters<typeof itemRoute.PATCH>[1]>({ ...p, keywordId: row.id })),
      itemRoute.DELETE(req("DELETE", `/${site.id}/mots-cles/${row.id}`), ctx<Parameters<typeof itemRoute.DELETE>[1]>({ ...p, keywordId: row.id })),
      importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, { content: "mot trois" }), ctx<Parameters<typeof importRoute.POST>[1]>(p)),
      gscRoute.POST(req("POST", `/${site.id}/mots-cles/import-search-console`, {}), ctx<Parameters<typeof gscRoute.POST>[1]>(p)),
      adoptRoute.POST(req("POST", `/${site.id}/mots-cles/rattacher`), ctx<Parameters<typeof adoptRoute.POST>[1]>(p)),
    ];
    for (const res of await Promise.all(calls)) {
      expect(res.status).toBe(400);
      expect((await json<{ error: string }>(res)).error).toContain("archivé");
    }
    expect((await listRoute.GET(req("GET", `/${site.id}/mots-cles`), ctx<Parameters<typeof listRoute.GET>[1]>(p))).status).toBe(200);
  });

  describe("suivi par ville", () => {
    const CI: DataForSeoLocation[] = [
      { code: 1001, name: "Abidjan,Abidjan,Ivory Coast", countryIso: "CI", type: "City" },
      { code: 1003, name: "Bouaké,Vallée du Bandama,Ivory Coast", countryIso: "CI", type: "City" },
    ];
    const withDfs = () => {
      const list = vi.fn(async () => CI);
      dfs.client = { locations: { list } };
      return list;
    };
    const post = (siteId: string, body: unknown) => listRoute.POST(req("POST", `/${siteId}/mots-cles`, body), ctx<Parameters<typeof listRoute.POST>[1]>({ siteId }));
    const patch = (siteId: string, keywordId: string, body: unknown) =>
      itemRoute.PATCH(req("PATCH", `/${siteId}/mots-cles/${keywordId}`, body), ctx<Parameters<typeof itemRoute.PATCH>[1]>({ siteId, keywordId }));

    it("ajout avec ville : code et libellé enregistrés, liste des lieux demandée dans le pays du site", async () => {
      const list = withDfs();
      const site = await mkSite({ country: "ci" });
      const res = await post(site.id, { query: "agence web", city: "abidjan" });
      expect(res.status).toBe(201);
      expect(await json<AddReport>(res)).toMatchObject({ added: 1 });
      expect(list).toHaveBeenCalledWith("CI");
      expect(await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id } })).toMatchObject({ locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" });
      // Un second ajout dans le même pays réutilise la liste mise en cache.
      expect((await post(site.id, { query: "agence seo", city: "Bouake" })).status).toBe(201);
      expect(list).toHaveBeenCalledTimes(1);
      const dto = (await json<SiteKeywordsDto>(await listRoute.GET(req("GET", `/${site.id}/mots-cles`), ctx<Parameters<typeof listRoute.GET>[1]>({ siteId: site.id })))).keywords.find((k) => k.query === "agence seo");
      expect(dto).toMatchObject({ locationCode: 1003, locationLabel: "Bouaké, Vallée du Bandama, Côte d'Ivoire" });
    });

    it("mot-clé suivi pour la Côte d'Ivoire puis ajouté pour Abidjan : 201, un second lieu suivi, le premier reste ; Abidjan une seconde fois : déjà suivi", async () => {
      withDfs();
      const site = await mkSite({ country: "ci" });
      expect((await post(site.id, { query: "agence web" })).status).toBe(201);
      const res = await post(site.id, { query: "agence web", city: "Abidjan" });
      expect(res.status).toBe(201);
      expect(await json<AddReport>(res)).toMatchObject({
        added: 1,
        alreadyTracked: 0,
        notice:
          "« agence web » est ajouté pour Abidjan, Côte d'Ivoire ; il reste suivi pour la Côte d'Ivoire. Chaque lieu suivi compte comme un mot-clé et coûte un relevé de plus.",
      });
      const rows = () => db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, select: { query: true, locationCode: true, placeKey: true }, orderBy: { placeKey: "asc" } });
      expect(await rows()).toEqual([
        { query: "agence web", locationCode: null, placeKey: 0 },
        { query: "agence web", locationCode: 1001, placeKey: 1001 },
      ]);
      // La même ville une seconde fois : déjà suivi, aucun troisième mot-clé (pas de relevé payé deux fois).
      const again = await post(site.id, { query: "agence web", city: "abidjan" });
      expect(again.status).toBe(201);
      expect(await json<AddReport>(again)).toMatchObject({ added: 0, alreadyTracked: 1 });
      expect(await rows()).toHaveLength(2);
    });

    it("devis d'import (dryRun) : rapport, coût du premier relevé et budget du mois ; rien n'est écrit ni facturé", async () => {
      const list = withDfs();
      const site = await mkSite({ country: "ci" });
      await post(site.id, { query: "deja suivi" });
      await db.prisma.dataForSeoSpend.deleteMany();
      await db.prisma.dataForSeoSpend.create({ data: { month: new Date().toISOString().slice(0, 7), service: "serp", costUsd: 49.94 } });
      const body = { content: ["mot un", "mot deux", "deja suivi", ""].join("\n"), filename: "x.txt", city: "Abidjan", dryRun: true };
      const res = await importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, body), ctx<Parameters<typeof importRoute.POST>[1]>({ siteId: site.id }));
      expect(res.status).toBe(200);
      const quote = await json<ImportReport & { dryRun: boolean; cost: AddCostEstimate }>(res);
      // « deja suivi » l'est au lieu du site : pour Abidjan, c'est un lieu de plus, compté et facturé comme un mot-clé.
      expect(quote).toMatchObject({ dryRun: true, added: 3, alreadyTracked: 0, read: 3 });
      expect(quote.notice).toBe(
        "« deja suivi » est ajouté pour Abidjan, Côte d'Ivoire ; il reste suivi pour la Côte d'Ivoire. Chaque lieu suivi compte comme un mot-clé et coûte un relevé de plus.",
      );
      expect(quote.cost).toMatchObject({ keywords: 3, devices: 2, tasks: 6, remainingUsd: 0.06, firstExceedsRemaining: false });
      expect(quote.cost.firstPositionsUsd).toBeCloseTo(0.0396, 6);
      expect(list).toHaveBeenCalledTimes(1); // ville résolue (gratuit) pour un devis exact
      expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(1);
      expect(await db.prisma.dataForSeoSpend.count()).toBe(1);
      await db.prisma.dataForSeoSpend.deleteMany();
    });

    it("sans ville : lieu du site (locationCode nul) et aucun appel à DataForSEO, même non configuré", async () => {
      const site = await mkSite();
      expect((await post(site.id, { query: "sans ville", city: "  " })).status).toBe(201);
      expect(await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id } })).toMatchObject({ locationCode: null, locationLabel: null });
    });

    it("ville introuvable : 400 et rien d'écrit", async () => {
      withDfs();
      const site = await mkSite();
      const res = await post(site.id, { query: "agence web", city: "Atlantis" });
      expect(res.status).toBe(400);
      const { error } = await json<{ error: string }>(res);
      expect(error).toContain("introuvable");
      expect(error).toContain("vérifiez l'orthographe");
      expect(await db.prisma.seoKeyword.count()).toBe(0);
    });

    it("DataForSEO non configuré et ville saisie : refus propre, rien d'écrit", async () => {
      const site = await mkSite();
      const res = await post(site.id, { query: "agence web", city: "Abidjan" });
      expect(res.status).toBe(503);
      expect((await json<{ error: string }>(res)).error).toBe("La recherche de ville n'est pas disponible : DataForSEO n'est pas configuré sur ce serveur.");
      expect(await db.prisma.seoKeyword.count()).toBe(0);
    });

    it("ajout en masse : une ville introuvable refuse tout l'envoi", async () => {
      withDfs();
      const site = await mkSite();
      const res = await post(site.id, { items: [{ query: "mot un", city: "Abidjan" }, { query: "mot deux", city: "Nulle part" }] });
      expect(res.status).toBe(400);
      expect(await db.prisma.seoKeyword.count()).toBe(0);
    });

    it("import avec une ville commune : tous les mots-clés du fichier sont suivis dans cette ville", async () => {
      withDfs();
      const site = await mkSite();
      const res = await importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, { content: "mot un\nmot deux\n", filename: "x.txt", city: "Bouaké" }), ctx<Parameters<typeof importRoute.POST>[1]>({ siteId: site.id }));
      expect(res.status).toBe(201);
      expect(await json<ImportReport>(res)).toMatchObject({ added: 2 });
      const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id } });
      expect(rows.map((r) => r.locationCode)).toEqual([1003, 1003]);
      // Ville introuvable : 400, rien d'ajouté.
      const bad = await importRoute.POST(req("POST", `/${site.id}/mots-cles/import`, { content: "mot trois", filename: "y.txt", city: "Nulle part" }), ctx<Parameters<typeof importRoute.POST>[1]>({ siteId: site.id }));
      expect(bad.status).toBe(400);
      expect(await db.prisma.seoKeyword.count()).toBe(2);
    });

    it("modification de la ville puis effacement : retour au lieu du site ; GET donne le lieu propre et celui du site", async () => {
      withDfs();
      const site = await mkSite({ country: "ci" });
      await post(site.id, { query: "agence web" });
      const row = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id } });
      const get = async () =>
        json<SiteKeywordDto & { siteLocationCode: number | null }>(
          await itemRoute.GET(req("GET", `/${site.id}/mots-cles/${row.id}`), ctx<Parameters<typeof itemRoute.GET>[1]>({ siteId: site.id, keywordId: row.id })),
        );
      expect(await get()).toMatchObject({ locationCode: null, locationLabel: null, siteLocationCode: 2384 });

      const changed = await patch(site.id, row.id, { city: "Bouaké" });
      expect(changed.status).toBe(200);
      expect(await json<SiteKeywordDto>(changed)).toMatchObject({ locationCode: 1003, locationLabel: "Bouaké, Vallée du Bandama, Côte d'Ivoire" });
      expect(await get()).toMatchObject({ locationCode: 1003, siteLocationCode: 2384 });

      // Ville introuvable : 400 et le lieu précédent est conservé.
      expect((await patch(site.id, row.id, { city: "Atlantis" })).status).toBe(400);
      expect((await db.prisma.seoKeyword.findFirstOrThrow({ where: { id: row.id } })).locationCode).toBe(1003);

      for (const empty of ["", null]) {
        await patch(site.id, row.id, { city: "Abidjan" });
        const cleared = await patch(site.id, row.id, { city: empty });
        expect(cleared.status).toBe(200);
        expect(await json<SiteKeywordDto>(cleared)).toMatchObject({ locationCode: null, locationLabel: null });
        expect(await db.prisma.seoKeyword.findFirstOrThrow({ where: { id: row.id } })).toMatchObject({ locationCode: null, locationLabel: null });
      }
      expect((await itemRoute.GET(req("GET", `/${site.id}/mots-cles/inconnu`), ctx<Parameters<typeof itemRoute.GET>[1]>({ siteId: site.id, keywordId: "inconnu" }))).status).toBe(404);
    });

    it("modification de la ville sans DataForSEO : refus, lieu inchangé ; effacer la ville reste possible", async () => {
      const site = await mkSite();
      const kw = await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "mot", status: "TRACKED", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" } });
      const refused = await patch(site.id, kw.id, { city: "Bouaké" });
      expect(refused.status).toBe(503);
      expect((await db.prisma.seoKeyword.findFirstOrThrow({ where: { id: kw.id } })).locationCode).toBe(1001);
      expect((await patch(site.id, kw.id, { city: "" })).status).toBe(200);
      expect((await db.prisma.seoKeyword.findFirstOrThrow({ where: { id: kw.id } })).locationCode).toBeNull();
    });

    it("changer le lieu vers un lieu déjà suivi pour la même requête : 409 avec un message clair, rien ne change ; retirer un lieu laisse l'autre", async () => {
      withDfs();
      const site = await mkSite({ country: "ci" });
      await post(site.id, { query: "agence web" });
      await post(site.id, { query: "agence web", city: "Abidjan" });
      const [atSite, atCity] = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { placeKey: "asc" } });
      const refused = await patch(site.id, atCity.id, { city: "" });
      expect(refused.status).toBe(409);
      expect((await json<{ error: string }>(refused)).error).toBe("Ce mot-clé est déjà suivi pour la Côte d'Ivoire. Choisissez un autre lieu.");
      expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: atCity.id } })).locationCode).toBe(1001);

      const removed = await itemRoute.DELETE(req("DELETE", `/${site.id}/mots-cles/${atSite.id}`), ctx<Parameters<typeof itemRoute.DELETE>[1]>({ siteId: site.id, keywordId: atSite.id }));
      expect(removed.status).toBe(200);
      const after = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { placeKey: "asc" }, select: { status: true, locationCode: true } });
      expect(after).toEqual([
        { status: "REJECTED", locationCode: null },
        { status: "TRACKED", locationCode: 1001 },
      ]);
    });
  });
});
