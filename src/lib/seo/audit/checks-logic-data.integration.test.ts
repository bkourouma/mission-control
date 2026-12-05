import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isIndexableHtmlPage } from "./checks-logic-helpers";
import { openTestDb, resetAuditTables, seedAudit, seedLinks, seedPages, seedSite, seedSiteFacts, type TestDb } from "./checks-logic-dbkit";
import { RESPONSE_TIME_BANDS } from "./checks-logic-pages-a";
import { makeFacts, makePage } from "./checks-logic-testkit";
import { EMPTY_LINK_FACTS, type PageRow } from "./checks-logic-types";

/** Chargeurs SQL du moteur contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let data: typeof import("./checks-logic-data");
let siteId: string;
let auditId: string;

const H = "https://exemple.com";

beforeAll(async () => {
  t = await openTestDb("mc-checks-data-");
  data = await import("./checks-logic-data");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
  auditId = (await seedAudit(t, siteId)).id;
});

describe("createSecurityAggregator", () => {
  const OK = { hsts: true, csp: true, xContentTypeOptions: true, xFrameOptions: true, referrerPolicy: true };
  const aggregate = (pages: Partial<PageRow>[]) => {
    const agg = data.createSecurityAggregator();
    pages.forEach((p, i) => agg.add(makePage({ id: i + 1, ...p })));
    return agg.result();
  };

  it("aucune page mesurée (colonnes nulles) : résultat nul", () => {
    expect(aggregate([{ securityHeaders: null }, { securityHeaders: undefined }])).toBeNull();
    expect(aggregate([])).toBeNull();
  });
  it("compte pages mesurées et pages sans l'en-tête, adresses d'exemple dans l'ordre d'arrivée", () => {
    const r = aggregate([
      { url: `${H}/a`, securityHeaders: { ...OK, csp: false } },
      { url: `${H}/b`, securityHeaders: OK },
      { url: `${H}/c`, securityHeaders: { ...OK, csp: false, referrerPolicy: false } },
    ])!;
    expect(r.csp).toEqual({ pages: 2, measuredPages: 3, sampleUrls: [`${H}/a`, `${H}/c`] });
    expect(r.referrerPolicy).toEqual({ pages: 1, measuredPages: 3, sampleUrls: [`${H}/c`] });
    expect(r.hsts).toEqual({ pages: 0, measuredPages: 3, sampleUrls: [] });
  });
  it("ignore les pages non HTML, en erreur ou redirigées ; HSTS seulement pour les pages HTTPS (adresse finale d'abord)", () => {
    const none = { ...OK, hsts: false, csp: false };
    const r = aggregate([
      { url: `${H}/pdf`, contentType: "application/pdf", securityHeaders: none },
      { url: `${H}/404`, statusCode: 404, securityHeaders: none },
      { url: `${H}/301`, statusCode: 301, securityHeaders: none },
      { url: "http://exemple.com/http", canonical: "http://exemple.com/http", securityHeaders: none },
      { url: "http://exemple.com/vers-https", canonical: "http://exemple.com/vers-https", finalUrl: "https://exemple.com/vers-https", securityHeaders: none },
      { url: `${H}/vers-http`, finalUrl: "http://exemple.com/vers-http", securityHeaders: none },
    ])!;
    expect(r.csp.measuredPages).toBe(3);
    expect(r.csp.pages).toBe(3);
    expect(r.hsts).toEqual({ pages: 1, measuredPages: 1, sampleUrls: ["http://exemple.com/vers-https"] });
  });
  it("plafonne les adresses d'exemple à 10 sans plafonner les comptes", () => {
    const r = aggregate(Array.from({ length: 25 }, (_, i) => ({ url: `${H}/p${i}`, securityHeaders: { ...OK, csp: false } })))!;
    expect(r.csp.pages).toBe(25);
    expect(r.csp.sampleUrls).toEqual(Array.from({ length: 10 }, (_, i) => `${H}/p${i}`));
  });
});

describe("iteratePageRows", () => {
  it("parcourt toutes les pages par lots, sur l'identifiant croissant, listes décodées, sans mélanger les audits", async () => {
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/autre` }]);
    await seedPages(
      t,
      auditId,
      Array.from({ length: 7 }, (_, i) => ({ url: `${H}/p${i}`, hreflang: [{ lang: "fr", url: `${H}/p${i}` }], schemaTypes: ["Article"] })),
    );
    const sizes: number[] = [];
    const ids: number[] = [];
    for await (const batch of data.iteratePageRows(auditId, 3)) {
      sizes.push(batch.length);
      ids.push(...batch.map((p) => p.id));
      expect(batch[0].hreflang).toEqual([{ lang: "fr", url: batch[0].url }]);
      expect(batch[0].schemaTypes).toEqual(["Article"]);
    }
    expect(sizes).toEqual([3, 3, 1]);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(new Set(ids).size).toBe(7);
  });

  it("ne produit rien pour un audit vide et refuse une taille de lot invalide", async () => {
    const out: PageRow[][] = [];
    for await (const b of data.iteratePageRows(auditId)) out.push(b);
    expect(out).toEqual([]);
    await expect(data.iteratePageRows(auditId, 0).next()).rejects.toThrow("taille de lot");
  });
});

describe("loadSiteFacts", () => {
  it("lit les faits ; null si vides ou audit introuvable", async () => {
    expect(await data.loadSiteFacts(auditId)).toBeNull();
    expect(await data.loadSiteFacts("inconnu")).toBeNull();
    await seedSiteFacts(t, auditId, makeFacts());
    const f = await data.loadSiteFacts(auditId);
    expect(f?.scopeDomain).toBe("exemple.com");
    expect(f?.certificate?.validUntil).toBeInstanceOf(Date);
  });
});

describe("loadSiteEnv", () => {
  it("HTTPS : lit l'accueil (profondeur 0), sinon la page la moins profonde", async () => {
    await seedPages(t, auditId, [
      { url: "http://exemple.com/", depth: 0 },
      { url: `${H}/a`, depth: 1 },
      { url: `${H}/b`, depth: 1 },
    ]);
    expect((await data.loadSiteEnv(auditId, null)).site.isHttps).toBe(false);
    await resetAuditTables(t);
    siteId = (await seedSite(t)).id;
    auditId = (await seedAudit(t, siteId)).id;
    await seedPages(t, auditId, [
      { url: "http://exemple.com/x", depth: 2 },
      { url: `${H}/y`, depth: 1 },
    ]);
    expect((await data.loadSiteEnv(auditId, null)).site.isHttps).toBe(true);
  });

  it("HTTPS : sans profondeur connue, majorité des pages ; audit vide : faux", async () => {
    expect((await data.loadSiteEnv(auditId, null)).site.isHttps).toBe(false);
    await seedPages(t, auditId, [
      { url: `${H}/a`, depth: null },
      { url: `${H}/b`, depth: null },
      { url: "http://exemple.com/c", depth: null },
    ]);
    expect((await data.loadSiteEnv(auditId, null)).site.isHttps).toBe(true);
    await seedPages(t, auditId, [
      { url: "http://exemple.com/d", depth: null },
      { url: "http://exemple.com/e", depth: null },
    ]);
    expect((await data.loadSiteEnv(auditId, null)).site.isHttps).toBe(false);
  });

  it.each([
    ['{"sourceSite":false}', false],
    ['{"sourceSite":true}', true],
    ["{}", true],
    ["pas du json", true],
    ['{"sourceSite":"non"}', true],
  ])("followLinks : settingsSnapshot %s -> %s", async (snapshot, expected) => {
    const a = await seedAudit(t, siteId, { settingsSnapshot: snapshot });
    expect((await data.loadSiteEnv(a.id, null)).site.followLinks).toBe(expected);
  });

  it("sitemap et robots.txt viennent des faits", async () => {
    const none = await data.loadSiteEnv(auditId, null);
    expect([none.site.hasSitemap, none.site.hasRobotsTxt]).toEqual([false, false]);
    const ok = await data.loadSiteEnv(auditId, makeFacts());
    expect([ok.site.hasSitemap, ok.site.hasRobotsTxt]).toEqual([true, true]);
    const ko = await data.loadSiteEnv(
      auditId,
      makeFacts({ robotsTxt: { present: false, valid: false, text: null }, sitemaps: [{ url: `${H}/s.xml`, found: false, urlCount: null }] }),
    );
    expect([ko.site.hasSitemap, ko.site.hasRobotsTxt]).toEqual([false, false]);
  });

  it("agrégats : pages explorées, langues (colonne lang et hreflang, x-default exclu), hreflang, schéma Organization / WebSite", async () => {
    await seedPages(t, auditId, [
      { url: `${H}/`, depth: 0, lang: "fr-CA", schemaTypes: ["Organization"] },
      { url: `${H}/en`, lang: "en", hreflang: [{ lang: "x-default", url: `${H}/` }, { lang: "de-AT", url: `${H}/de` }], schemaTypes: ["WebSite", "Article"] },
      { url: `${H}/b`, lang: null, hreflang: [{ lang: "ES", url: `${H}/es` }], schemaTypes: ["OrganizationRole"] },
      { url: `${H}/bloquee`, blockedByRobots: true, statusCode: null, lang: "it", schemaTypes: [] },
    ]);
    const { stats } = await data.loadSiteEnv(auditId, null);
    expect(stats.pagesCrawled).toBe(3);
    expect(stats.distinctLangs).toEqual(["de", "en", "es", "fr", "it"]);
    expect(stats.pagesWithHreflang).toBe(2);
    expect(stats.pagesWithOrganizationSchema).toBe(2);
  });

  it("isole les audits", async () => {
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/z`, lang: "ja", hreflang: [{ lang: "ko", url: `${H}/ko` }] }]);
    await seedPages(t, auditId, [{ url: `${H}/a`, lang: "fr" }]);
    const { stats } = await data.loadSiteEnv(auditId, null);
    expect(stats.distinctLangs).toEqual(["fr"]);
    expect(stats.pagesWithHreflang).toBe(0);
  });
});

describe("doublons", () => {
  it("la sélection SQL coïncide avec isIndexableHtmlPage sur un jeu mélangé", async () => {
    const mix: Partial<PageRow>[] = [
      { url: `${H}/ok1` },
      { url: `${H}/ok2`, contentType: null },
      { url: `${H}/ok3`, contentType: "TEXT/HTML; charset=utf-8" },
      { url: `${H}/ok4`, statusCode: 299 },
      { url: `${H}/r301`, statusCode: 301 },
      { url: `${H}/e404`, statusCode: 404 },
      { url: `${H}/noindex`, indexable: false, robotsMeta: "noindex" },
      { url: `${H}/bloquee`, blockedByRobots: true, statusCode: null },
      { url: `${H}/pdf`, contentType: "application/pdf" },
      { url: `${H}/echec`, statusCode: null, fetchError: "délai dépassé" },
      { url: `${H}/s199`, statusCode: 199 },
      { url: `${H}/s300`, statusCode: 300 },
    ];
    const same = { title: "Même titre", metaDescription: "Même description", h1: "Même H1", contentHash: "meme-hash" };
    await seedPages(t, auditId, mix.map((p) => ({ ...p, ...same })));
    const idx = await data.loadDuplicateIndex(auditId);
    const rows: PageRow[] = [];
    for await (const b of data.iteratePageRows(auditId)) rows.push(...b);
    const expected = rows.filter((r) => isIndexableHtmlPage(r)).length;
    expect(expected).toBe(4);
    for (const m of [idx.title, idx.description, idx.h1, idx.content]) expect(Array.from(m.values())).toEqual([expected]);
    for (const r of rows) {
      const c = data.duplicateCountsFor(r, idx);
      const n = isIndexableHtmlPage(r) ? expected : 0;
      expect(c).toEqual({ title: n, description: n, h1: n, content: n });
    }
  });

  it("ne garde que les valeurs en double, ignore les valeurs vides et compte 1 pour une valeur unique", async () => {
    await seedPages(t, auditId, [
      { url: `${H}/a`, title: "Double", h1: "", metaDescription: null, contentHash: "h1" },
      { url: `${H}/b`, title: "Double", h1: "", metaDescription: null, contentHash: "h2" },
      { url: `${H}/c`, title: "Double", h1: "", metaDescription: null, contentHash: "h3" },
      { url: `${H}/d`, title: "Unique", h1: null, metaDescription: null, contentHash: null },
    ]);
    const idx = await data.loadDuplicateIndex(auditId);
    expect(Array.from(idx.title)).toEqual([["Double", 3]]);
    expect(idx.h1.size).toBe(0);
    expect(idx.description.size).toBe(0);
    expect(idx.content.size).toBe(0);
    const rows: PageRow[] = [];
    for await (const b of data.iteratePageRows(auditId)) rows.push(...b);
    const byUrl = new Map(rows.map((r) => [r.url, r]));
    expect(data.duplicateCountsFor(byUrl.get(`${H}/a`)!, idx)).toEqual({ title: 3, description: 0, h1: 0, content: 1 });
    expect(data.duplicateCountsFor(byUrl.get(`${H}/d`)!, idx)).toEqual({ title: 1, description: 0, h1: 0, content: 0 });
  });

  it("exclut du décompte les pages dont la canonical pointe ailleurs (mêmes tolérances que le contrôle)", async () => {
    const same = { title: "Titre", metaDescription: "Desc", h1: "H1", contentHash: "hash" };
    await seedPages(t, auditId, [
      { url: `${H}/egale`, canonical: `${H}/egale`, ...same },
      { url: `${H}/slash`, canonical: `${H}/slash/`, ...same },
      { url: `${H}/MAJ`, canonical: `HTTPS://EXEMPLE.COM/MAJ#haut`, ...same },
      { url: `${H}/absente`, canonical: null, ...same },
      { url: `${H}/fragment`, canonical: `${H}/fragment#section`, ...same },
      { url: `${H}/ailleurs`, canonical: `${H}/autre-page`, ...same },
      { url: `${H}/redir`, canonical: `${H}/destination`, finalUrl: `${H}/destination/`, ...same },
    ]);
    const idx = await data.loadDuplicateIndex(auditId);
    // 6 pages comptées ; « ailleurs » est exclue ; « redir » pointe vers sa destination finale : comptée.
    for (const m of [idx.title, idx.description, idx.h1, idx.content]) expect(Array.from(m.values())).toEqual([6]);
    const rows: PageRow[] = [];
    for await (const b of data.iteratePageRows(auditId)) rows.push(...b);
    const byUrl = new Map(rows.map((r) => [r.url, r]));
    expect(data.duplicateCountsFor(byUrl.get(`${H}/ailleurs`)!, idx)).toEqual({ title: 0, description: 0, h1: 0, content: 0 });
    for (const u of ["egale", "slash", "MAJ", "absente", "fragment", "redir"]) {
      expect(data.duplicateCountsFor(byUrl.get(`${H}/${u}`)!, idx)).toEqual({ title: 6, description: 6, h1: 6, content: 6 });
    }
  });

  it("une valeur qui n'est plus portée que par une page après exclusion n'est plus un doublon", async () => {
    await seedPages(t, auditId, [
      { url: `${H}/a`, title: "T" },
      { url: `${H}/b`, title: "T", canonical: `${H}/a` },
      { url: `${H}/c`, title: "T", canonical: `${H}/a` },
    ]);
    const idx = await data.loadDuplicateIndex(auditId);
    expect(idx.title.size).toBe(0);
    const rows: PageRow[] = [];
    for await (const b of data.iteratePageRows(auditId)) rows.push(...b);
    expect(data.duplicateCountsFor(rows.find((r) => r.url === `${H}/a`)!, idx).title).toBe(1);
  });

  it("isole les audits", async () => {
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/a`, title: "T" }, { url: `${H}/b`, title: "T" }]);
    await seedPages(t, auditId, [{ url: `${H}/a`, title: "T" }]);
    expect((await data.loadDuplicateIndex(auditId)).title.size).toBe(0);
  });
});

describe("loadLinkFacts", () => {
  const from = `${H}/src`;

  async function setup() {
    const ids = await seedPages(t, auditId, [
      { url: from },
      { url: `${H}/propre` },
      { url: `${H}/redir` },
      { url: `${H}/noidx`, indexable: false, robotsMeta: "noindex, follow" },
      { url: `${H}/none`, indexable: false, xRobotsTag: "None" },
      { url: `${H}/nofollow-seul`, robotsMeta: "nofollow" },
    ]);
    return ids;
  }

  it("calcule chaque compteur", async () => {
    const ids = await setup();
    await seedLinks(t, auditId, ids, [
      { fromUrl: from, toUrl: `${H}/redir`, toPageUrl: `${H}/redir`, toStatus: 301 },
      { fromUrl: from, toUrl: `${H}/redir2`, toStatus: 399 },
      { fromUrl: from, toUrl: `${H}/ok`, toStatus: 200 },
      { fromUrl: from, toUrl: `${H}/casse`, toStatus: 404 },
      { fromUrl: from, toUrl: `${H}/casse2`, toStatus: 500 },
      { fromUrl: from, toUrl: `${H}/inconnu`, toStatus: null },
      { fromUrl: from, toUrl: "http://exemple.com/vieux", toStatus: 200 },
      { fromUrl: from, toUrl: `${H}/nf`, nofollow: true },
      { fromUrl: from, toUrl: `${H}/vide1`, anchor: null },
      { fromUrl: from, toUrl: `${H}/vide2`, anchor: "" },
      { fromUrl: from, toUrl: `${H}/noidx`, toPageUrl: `${H}/noidx` },
      { fromUrl: from, toUrl: `${H}/none`, toPageUrl: `${H}/none` },
      { fromUrl: from, toUrl: `${H}/nofollow-seul`, toPageUrl: `${H}/nofollow-seul` },
      { fromUrl: from, toUrl: `${H}/propre`, toPageUrl: `${H}/propre` },
      // externes : seul un code >= 400 compte ; nul = inconnu
      { fromUrl: from, toUrl: "https://ailleurs.com/a", isInternal: false, toStatus: 404 },
      { fromUrl: from, toUrl: "https://ailleurs.com/b", isInternal: false, toStatus: 503 },
      { fromUrl: from, toUrl: "https://ailleurs.com/c", isInternal: false, toStatus: null },
      { fromUrl: from, toUrl: "https://ailleurs.com/d", isInternal: false, toStatus: 301 },
      { fromUrl: from, toUrl: "http://ailleurs.com/e", isInternal: false, toStatus: 200, nofollow: true, anchor: null },
    ]);
    const facts = await data.loadLinkFacts(auditId);
    expect(facts.size).toBe(1);
    expect(facts.get(ids.get(from)!)).toEqual({
      internalToRedirect: 2,
      internalBroken: 2,
      externalBroken: 2,
      internalToHttp: 1,
      internalNofollow: 1,
      anchorEmpty: 2,
      internalToNoindex: 2,
      anchorGeneric: 0,
    });
  });

  it("liens vers une page noindex : « none » seulement en jeton entier", async () => {
    const pages: Partial<PageRow>[] = [
      { url: from },
      { url: `${H}/preview-none`, robotsMeta: "max-image-preview:none" },
      { url: `${H}/noindex-nofollow`, robotsMeta: "noindex, nofollow", indexable: false },
      { url: `${H}/none`, robotsMeta: "none", indexable: false },
      { url: `${H}/majuscules`, xRobotsTag: "NOINDEX", indexable: false },
      { url: `${H}/index`, robotsMeta: "index,follow" },
      { url: `${H}/snippet-none`, xRobotsTag: "max-snippet:-1, max-video-preview:none" },
    ];
    const ids = await seedPages(t, auditId, pages);
    await seedLinks(
      t,
      auditId,
      ids,
      pages.slice(1).map((p) => ({ fromUrl: from, toUrl: p.url, toPageUrl: p.url })),
    );
    expect((await data.loadLinkFacts(auditId)).get(ids.get(from)!)?.internalToNoindex).toBe(3);
  });

  it("lien interne cassé : cible en 4xx/5xx ou cible sans réponse ; cible bloquée par robots.txt ou lien externe inconnu : non", async () => {
    const ids = await seedPages(t, auditId, [
      { url: from },
      { url: `${H}/erreur`, statusCode: null, fetchError: "délai dépassé" },
      { url: `${H}/bloquee`, statusCode: null, blockedByRobots: true },
      { url: `${H}/ok` },
    ]);
    await seedLinks(t, auditId, ids, [
      { fromUrl: from, toUrl: `${H}/erreur`, toPageUrl: `${H}/erreur`, toStatus: null },
      { fromUrl: from, toUrl: `${H}/bloquee`, toPageUrl: `${H}/bloquee`, toStatus: null },
      { fromUrl: from, toUrl: `${H}/ok`, toPageUrl: `${H}/ok`, toStatus: 200 },
      { fromUrl: from, toUrl: `${H}/inconnue`, toStatus: 410 },
      { fromUrl: from, toUrl: "https://ailleurs.com/x", isInternal: false, toStatus: null },
    ]);
    const f = (await data.loadLinkFacts(auditId)).get(ids.get(from)!);
    expect(f?.internalBroken).toBe(2);
    expect(f?.externalBroken).toBe(0);
  });

  it("retient les ancres génériques malgré la casse, les accents et les espaces ; ignore les autres", async () => {
    const ids = await setup();
    const anchors = ["Cliquez ici", "CLIQUEZ  ICI", "En savoir plus", "Découvrir", "DÉCOUVRIR !", "lire la suite", "Ici", "un vrai texte d'ancre"];
    await seedLinks(
      t,
      auditId,
      ids,
      anchors.map((anchor, i) => ({ fromUrl: from, toUrl: `${H}/t${i}`, anchor })),
    );
    // un lien externe à ancre générique ne compte pas
    await seedLinks(t, auditId, ids, [{ fromUrl: from, toUrl: "https://ailleurs.com/g", isInternal: false, anchor: "cliquez ici" }]);
    const f = (await data.loadLinkFacts(auditId)).get(ids.get(from)!);
    expect(f?.anchorGeneric).toBe(7);
  });

  it("gère plus de 500 valeurs d'ancre génériques distinctes (paquets) et cumule par page", async () => {
    const ids = await setup();
    const links = Array.from({ length: 1200 }, (_, i) => ({ fromUrl: i % 2 ? from : `${H}/propre`, toUrl: `${H}/g${i}`, anchor: `ici${" ".repeat(i + 1)}` }));
    await seedLinks(t, auditId, ids, links);
    const facts = await data.loadLinkFacts(auditId);
    expect(facts.get(ids.get(from)!)?.anchorGeneric).toBe(600);
    expect(facts.get(ids.get(`${H}/propre`)!)?.anchorGeneric).toBe(600);
  });

  it("renvoie une Map vide sans fait, et n'inclut que les pages qui ont un fait", async () => {
    const ids = await setup();
    await seedLinks(t, auditId, ids, [{ fromUrl: from, toUrl: `${H}/ok` }]);
    expect((await data.loadLinkFacts(auditId)).size).toBe(0);
    await seedLinks(t, auditId, ids, [{ fromUrl: `${H}/propre`, toUrl: `${H}/nf`, nofollow: true }]);
    const facts = await data.loadLinkFacts(auditId);
    expect(Array.from(facts.keys())).toEqual([ids.get(`${H}/propre`)]);
    expect(facts.get(ids.get(`${H}/propre`)!)).toEqual({ ...EMPTY_LINK_FACTS, internalNofollow: 1 });
  });

  it("isole les audits", async () => {
    const other = await seedAudit(t, siteId);
    const idsOther = await seedPages(t, other.id, [{ url: from }]);
    await seedLinks(t, other.id, idsOther, [{ fromUrl: from, toUrl: `${H}/x`, toStatus: 404, anchor: "cliquez ici" }]);
    const ids = await setup();
    await seedLinks(t, auditId, ids, [{ fromUrl: from, toUrl: `${H}/y`, toStatus: 404 }]);
    const facts = await data.loadLinkFacts(auditId);
    expect(facts.get(ids.get(from)!)).toEqual({ ...EMPTY_LINK_FACTS, internalBroken: 1 });
    expect(facts.has(idsOther.get(from)!)).toBe(false);
  });
});

describe("collectTargetUrls", () => {
  it("rassemble canonical et hreflang différents de l'adresse, et finalUrl non nul", () => {
    const a = makePage({
      url: `${H}/a`,
      canonical: `${H}/b`,
      finalUrl: `${H}/c`,
      hreflang: [{ lang: "fr", url: `${H}/a` }, { lang: "en", url: `${H}/en` }],
    });
    const b = makePage({ url: `${H}/b`, canonical: `${H}/b`, finalUrl: null, hreflang: [{ lang: "en", url: `${H}/en` }] });
    const c = makePage({ url: `${H}/c`, canonical: null });
    expect(Array.from(data.collectTargetUrls([a, b, c])).sort()).toEqual([`${H}/b`, `${H}/c`, `${H}/en`].sort());
    expect(data.collectTargetUrls([]).size).toBe(0);
  });
});

describe("loadTargets", () => {
  it("retrouve les cibles par paquets (plus de 500 adresses) et omet les absentes", async () => {
    const pages: Partial<PageRow>[] = Array.from({ length: 1100 }, (_, i) => ({ url: `${H}/t${i}` }));
    pages[3] = { url: `${H}/t3`, statusCode: 301, finalUrl: `${H}/t4`, redirectChain: [{ url: `${H}/t3`, status: 301 }] };
    pages[5] = { url: `${H}/t5`, hreflang: [{ lang: "en", url: `${H}/en` }], robotsMeta: "noindex", indexable: false };
    pages[6] = { url: `${H}/t6`, statusCode: null, fetchError: "délai dépassé" };
    pages[7] = { url: `${H}/t7`, statusCode: null, blockedByRobots: true };
    await seedPages(t, auditId, pages);
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/autre-audit` }]);

    const asked = [...pages.map((p) => p.url as string), `${H}/absente`, `${H}/autre-audit`, `${H}/t0`];
    const map = await data.loadTargets(auditId, asked);
    expect(map.size).toBe(1100);
    expect(map.has(`${H}/absente`)).toBe(false);
    expect(map.has(`${H}/autre-audit`)).toBe(false);
    expect(map.get(`${H}/t3`)).toMatchObject({ statusCode: 301, finalUrl: `${H}/t4`, redirectChain: [{ url: `${H}/t3`, status: 301 }] });
    expect(map.get(`${H}/t5`)).toMatchObject({ hreflang: [{ lang: "en", url: `${H}/en` }], robotsMeta: "noindex", indexable: false, canonical: `${H}/t5` });
    expect(map.get(`${H}/t6`)).toMatchObject({ statusCode: null, fetchError: "délai dépassé", blockedByRobots: false });
    expect(map.get(`${H}/t7`)).toMatchObject({ statusCode: null, blockedByRobots: true, fetchError: null });
    expect(Object.keys(map.get(`${H}/t0`)!).sort()).toEqual(
      ["blockedByRobots", "canonical", "contentType", "fetchError", "finalUrl", "hreflang", "indexable", "redirectChain", "robotsMeta", "statusCode", "url", "xRobotsTag"],
    );
  });

  it("renvoie une Map vide sans adresse", async () => {
    expect((await data.loadTargets(auditId, [])).size).toBe(0);
  });
});

describe("loadPageSpeedFacts", () => {
  const DAY = "2026-10-20";
  type M = { url: string; device?: "MOBILE" | "DESKTOP"; date?: string; auditId?: string | null; fetchedAt?: Date; labScore?: number | null; cruxLcpMs?: number | null; cruxInpMs?: number | null; cruxCls?: number | null; error?: string | null; siteId?: string };
  const measure = (m: M) =>
    t.db.prisma.pageSpeedMeasure.create({
      data: { siteId: m.siteId ?? siteId, url: m.url, device: m.device ?? "MOBILE", date: m.date ?? "2026-01-01", auditId: m.auditId ?? null, fetchedAt: m.fetchedAt, labScore: m.labScore ?? null, cruxLcpMs: m.cruxLcpMs ?? null, cruxInpMs: m.cruxInpMs ?? null, cruxCls: m.cruxCls ?? null, error: m.error ?? null },
    });

  it("rattache par audit ou par jour, ignore le reste", async () => {
    const other = await seedAudit(t, siteId);
    await measure({ url: `${H}/audit`, auditId, labScore: 80 });
    await measure({ url: `${H}/jour`, date: DAY, labScore: 70 });
    await measure({ url: `${H}/ancien`, date: "2026-10-19", labScore: 60 });
    await measure({ url: `${H}/autre-audit`, auditId: other.id, labScore: 50 });
    const map = await data.loadPageSpeedFacts(siteId, auditId, DAY);
    expect(Array.from(map.keys()).sort()).toEqual([`${H}/audit`, `${H}/jour`]);
    expect(map.get(`${H}/audit`)).toEqual({ labScore: 80, cruxLcpMs: null, cruxInpMs: null, cruxCls: null });
  });

  it("mobile prioritaire : un mobile partiel n'est PAS complété par l'ordinateur ; repli ordinateur sans mobile", async () => {
    await measure({ url: `${H}/a`, auditId, device: "MOBILE", labScore: 40, cruxLcpMs: null, cruxCls: 0.3 });
    await measure({ url: `${H}/a`, auditId, device: "DESKTOP", labScore: 90, cruxLcpMs: 1800, cruxInpMs: 150, cruxCls: 0.01 });
    await measure({ url: `${H}/b`, auditId, device: "DESKTOP", labScore: 95 });
    const map = await data.loadPageSpeedFacts(siteId, auditId, DAY);
    expect(map.get(`${H}/a`)).toEqual({ labScore: 40, cruxLcpMs: null, cruxInpMs: null, cruxCls: 0.3 });
    expect(map.get(`${H}/b`)).toEqual({ labScore: 95, cruxLcpMs: null, cruxInpMs: null, cruxCls: null });
  });

  it("apparie les adresses sur une forme normalisée (barre finale, casse de l'hôte, fragment)", async () => {
    await measure({ url: `${H}/barre/`, auditId, labScore: 11 });
    await measure({ url: "HTTPS://EXEMPLE.COM/hote", auditId, labScore: 22 });
    await measure({ url: `${H}/frag#haut`, auditId, labScore: 33 });
    const map = await data.loadPageSpeedFacts(siteId, auditId, DAY);
    expect(Array.from(map.keys()).sort()).toEqual([`${H}/barre`, `${H}/frag`, `${H}/hote`]);
    expect(data.speedFor(map, `${H}/barre`)?.labScore).toBe(11);
    expect(data.speedFor(map, `${H}/hote/`)?.labScore).toBe(22);
    expect(data.speedFor(map, `${H}/frag`)?.labScore).toBe(33);
    expect(data.speedFor(map, `${H}/absente`)).toBeUndefined();
    expect(data.normalizeSpeedKey("HTTPS://Exemple.COM/a/?q=1#x")).toBe("https://exemple.com/a?q=1");
  });

  it("garde la mesure mobile la plus récente, à travers deux formes de la même adresse", async () => {
    await measure({ url: `${H}/m/`, auditId, labScore: 10, fetchedAt: new Date("2026-10-01T10:00:00Z") });
    await measure({ url: `${H}/m`, auditId, labScore: 55, fetchedAt: new Date("2026-10-15T10:00:00Z") });
    await measure({ url: `${H}/m`, auditId, device: "DESKTOP", labScore: 99, fetchedAt: new Date("2026-10-18T10:00:00Z") });
    expect(data.speedFor(await data.loadPageSpeedFacts(siteId, auditId, DAY), `${H}/m`)?.labScore).toBe(55);
  });

  it("garde la mesure la plus récente d'un même appareil", async () => {
    await measure({ url: `${H}/a`, auditId, date: "2026-10-01", labScore: 10, fetchedAt: new Date("2026-10-01T10:00:00Z") });
    await measure({ url: `${H}/a`, auditId, date: DAY, labScore: 77, fetchedAt: new Date("2026-10-20T10:00:00Z") });
    await measure({ url: `${H}/a`, auditId, date: "2026-10-10", labScore: 20, fetchedAt: new Date("2026-10-10T10:00:00Z") });
    expect((await data.loadPageSpeedFacts(siteId, auditId, DAY)).get(`${H}/a`)?.labScore).toBe(77);
  });

  it("ignore les lignes en erreur et celles sans aucune valeur", async () => {
    await measure({ url: `${H}/erreur`, auditId, labScore: 50, error: "quota dépassé" });
    await measure({ url: `${H}/vide`, auditId });
    await measure({ url: `${H}/mix`, auditId, device: "MOBILE" }); // mobile vide : pas une mesure, le bureau prend le relais
    await measure({ url: `${H}/mix`, auditId, device: "DESKTOP", labScore: 61 });
    const map = await data.loadPageSpeedFacts(siteId, auditId, DAY);
    expect(Array.from(map.keys())).toEqual([`${H}/mix`]);
    expect(map.get(`${H}/mix`)?.labScore).toBe(61);
  });

  it("exclut les mesures d'un autre site", async () => {
    const s2 = await seedSite(t, { domain: "autre.com", scopeValue: "autre.com", name: "Autre" });
    await measure({ url: `${H}/a`, auditId, labScore: 10, siteId: s2.id });
    await measure({ url: `${H}/b`, date: DAY, labScore: 20, siteId: s2.id });
    expect((await data.loadPageSpeedFacts(siteId, auditId, DAY)).size).toBe(0);
  });
});

describe("loadResponseTimeDistribution", () => {
  it("répartit les tranches aux bornes 499/500/999/1000/3000/3001", async () => {
    const times = [0, 499, 500, 999, 1000, 3000, 3001, 9000];
    await seedPages(t, auditId, times.map((ms, i) => ({ url: `${H}/r${i}`, responseMs: ms })));
    await seedPages(t, auditId, [
      { url: `${H}/sans-temps`, responseMs: null },
      { url: `${H}/sans-statut`, statusCode: null, responseMs: 100, fetchError: "délai dépassé" },
      { url: `${H}/bloquee`, statusCode: null, blockedByRobots: true, responseMs: null },
    ]);
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/x`, responseMs: 10 }]);
    const dist = await data.loadResponseTimeDistribution(auditId);
    expect(dist.map((d) => d.id)).toEqual(RESPONSE_TIME_BANDS.map((b) => b.id));
    expect(dist.map((d) => d.label)).toEqual(RESPONSE_TIME_BANDS.map((b) => b.label));
    expect(dist.map((d) => d.count)).toEqual([2, 2, 2, 2]);
  });

  it("ne compte que les pages HTML lues sans redirection (404, 301, PDF, échec exclus), type en casse quelconque", async () => {
    await seedPages(t, auditId, [
      { url: `${H}/h1`, responseMs: 100 },
      { url: `${H}/h2`, responseMs: 600, contentType: "TEXT/HTML; charset=utf-8" },
      { url: `${H}/h3`, responseMs: 1500, contentType: null },
      { url: `${H}/h4`, responseMs: 5000, contentType: "" },
      { url: `${H}/e404`, statusCode: 404, responseMs: 100 },
      { url: `${H}/r301`, statusCode: 301, responseMs: 100, redirectChain: [{ url: `${H}/r301`, status: 301 }], finalUrl: `${H}/h1` },
      { url: `${H}/r200`, statusCode: 200, responseMs: 100, redirectChain: [{ url: `${H}/r200`, status: 301 }] },
      { url: `${H}/pdf`, responseMs: 100, contentType: "application/pdf" },
      { url: `${H}/echec`, statusCode: 200, responseMs: 100, fetchError: "coupée" },
    ]);
    expect((await data.loadResponseTimeDistribution(auditId)).map((d) => d.count)).toEqual([1, 1, 1, 1]);
  });

  it("renvoie quatre tranches à zéro pour un audit vide", async () => {
    expect((await data.loadResponseTimeDistribution(auditId)).map((d) => d.count)).toEqual([0, 0, 0, 0]);
  });
});

describe("loadSchemaTypeDistribution", () => {
  it("compte les pages par type, du plus fréquent au moins fréquent, sans pages bloquées ni autre audit", async () => {
    await seedPages(t, auditId, [
      { url: `${H}/a`, schemaTypes: ["Article", "BreadcrumbList"] },
      { url: `${H}/b`, schemaTypes: ["Article"] },
      { url: `${H}/c`, schemaTypes: ["Article", "Article"] },
      { url: `${H}/d`, schemaTypes: ["Product"] },
      { url: `${H}/e`, schemaTypes: [] },
      { url: `${H}/f`, schemaTypes: ["Organization"], blockedByRobots: true, statusCode: null },
    ]);
    const other = await seedAudit(t, siteId);
    await seedPages(t, other.id, [{ url: `${H}/z`, schemaTypes: ["Recipe"] }]);
    expect(await data.loadSchemaTypeDistribution(auditId)).toEqual([
      { type: "Article", count: 3 },
      { type: "BreadcrumbList", count: 1 },
      { type: "Product", count: 1 },
    ]);
  });
});

describe("loadLinksTruncated", () => {
  const from = `${H}/src`;

  it("faux pour un audit sans page ni lien", async () => {
    expect(await data.loadLinksTruncated(auditId)).toBe(false);
  });

  it("faux quand les liens internes enregistrés couvrent internalLinksOut (externes ignorés) ; pages à 0 lien", async () => {
    const ids = await seedPages(t, auditId, [{ url: from, internalLinksOut: 2 }, { url: `${H}/zero`, internalLinksOut: 0 }, { url: `${H}/vide`, internalLinksOut: 0 }]);
    await seedLinks(t, auditId, ids, [
      { fromUrl: from, toUrl: `${H}/a` },
      { fromUrl: from, toUrl: `${H}/b` },
      { fromUrl: from, toUrl: "https://ailleurs.com/c", isInternal: false },
    ]);
    expect(await data.loadLinksTruncated(auditId)).toBe(false);
    expect((await data.loadSiteEnv(auditId, null)).site.linksTruncated).toBe(false);
  });

  it("vrai dès qu'une page a plus de liens internes déclarés que de liens enregistrés (les externes ne comblent pas l'écart)", async () => {
    const ids = await seedPages(t, auditId, [{ url: from, internalLinksOut: 3 }, { url: `${H}/ok`, internalLinksOut: 1 }]);
    await seedLinks(t, auditId, ids, [
      { fromUrl: from, toUrl: `${H}/a` },
      { fromUrl: from, toUrl: `${H}/b` },
      { fromUrl: from, toUrl: "https://ailleurs.com/c", isInternal: false },
      { fromUrl: `${H}/ok`, toUrl: `${H}/a` },
    ]);
    expect(await data.loadLinksTruncated(auditId)).toBe(true);
    expect((await data.loadSiteEnv(auditId, null)).site.linksTruncated).toBe(true);
  });

  it("vrai pour une page qui déclare des liens internes sans en avoir d'enregistré ; isole les audits", async () => {
    const other = await seedAudit(t, siteId);
    const otherIds = await seedPages(t, other.id, [{ url: from, internalLinksOut: 5 }, { url: `${H}/ok`, internalLinksOut: 1 }]);
    await seedLinks(t, other.id, otherIds, [{ fromUrl: `${H}/ok`, toUrl: `${H}/a` }]);
    await seedPages(t, auditId, [{ url: from, internalLinksOut: 0 }]);
    expect(await data.loadLinksTruncated(auditId)).toBe(false);
    expect(await data.loadLinksTruncated(other.id)).toBe(true);
  });

  it("faux quand aucun lien interne n'est enregistré (liens supprimés par la rétention) : rien à comparer", async () => {
    await seedPages(t, auditId, [{ url: from, internalLinksOut: 5 }]);
    expect(await data.loadLinksTruncated(auditId)).toBe(false);
  });
});

describe("chargeurs de liens : équivalence fenêtré / une seule fenêtre", () => {
  it("loadLinkFacts, loadLinksTruncated et loadSiteEnv donnent les mêmes résultats avec une fenêtre minuscule", async () => {
    const pages: Partial<PageRow>[] = Array.from({ length: 23 }, (_, i) => ({ url: `${H}/e${i}`, internalLinksOut: 4 }));
    pages[3] = { url: `${H}/e3`, indexable: false, robotsMeta: "noindex", hreflang: [{ lang: "fr", url: `${H}/e3` }], lang: "fr" };
    pages[5] = { url: `${H}/e5`, indexable: false, xRobotsTag: "none", lang: "en-GB" };
    pages[8] = { url: `${H}/e8`, statusCode: null, fetchError: "timeout" };
    pages[11] = { url: `${H}/e11`, internalLinksOut: 9 };
    const ids = await seedPages(t, auditId, pages);
    const generic = ["cliquez ici", "en savoir plus", "ici"];
    const links: Parameters<typeof seedLinks>[3] = [];
    for (let i = 0; i < 23; i++) {
      const fromUrl = `${H}/e${i}`;
      const tgt = (k: number) => `${H}/e${(i * 7 + k * 5 + 1) % 23}`;
      links.push(
        { fromUrl, toUrl: `${tgt(0)}?a=${i}`, toPageUrl: tgt(0), toStatus: i % 3 === 0 ? 301 : 200, anchor: generic[i % 3] },
        { fromUrl, toUrl: `${tgt(1)}?b=${i}`, toPageUrl: tgt(1), toStatus: i % 4 === 0 ? 404 : 200, anchor: i % 2 ? "" : null, nofollow: i % 5 === 0 },
        { fromUrl, toUrl: `${tgt(2)}?c=${i}`, toPageUrl: tgt(2), toStatus: 200, anchor: "Présentation" },
        { fromUrl, toUrl: `http://exemple.com/vieux${i}`, toStatus: 200, anchor: "vieux" },
        { fromUrl, toUrl: `https://ailleurs.com/${i}`, isInternal: false, toStatus: i % 2 ? 500 : null },
      );
    }
    await seedLinks(t, auditId, ids, links);
    await seedSiteFacts(t, auditId, makeFacts());

    const [oneWindow, tiny, tinyOdd] = [await data.loadLinkFacts(auditId, 100_000), await data.loadLinkFacts(auditId, 2), await data.loadLinkFacts(auditId, 7)];
    expect(oneWindow.size).toBeGreaterThan(10);
    const sum = (m: Map<number, unknown>) => JSON.stringify([...m].sort((a, b) => a[0] - b[0]));
    expect(sum(tiny)).toBe(sum(oneWindow));
    expect(sum(tinyOdd)).toBe(sum(oneWindow));
    const totals = [...oneWindow.values()].reduce((acc, f) => ({ ...acc, internalBroken: acc.internalBroken + f.internalBroken, internalToNoindex: acc.internalToNoindex + f.internalToNoindex, anchorGeneric: acc.anchorGeneric + f.anchorGeneric }), { internalBroken: 0, internalToNoindex: 0, anchorGeneric: 0 });
    expect(totals.internalBroken).toBeGreaterThan(0);
    expect(totals.internalToNoindex).toBeGreaterThan(0);
    expect(totals.anchorGeneric).toBeGreaterThan(0);

    expect(await data.loadLinksTruncated(auditId, 2)).toBe(await data.loadLinksTruncated(auditId, 100_000));
    expect(await data.loadLinksTruncated(auditId, 2)).toBe(true);
    const env1 = await data.loadSiteEnv(auditId, null, 100_000);
    const envN = await data.loadSiteEnv(auditId, null, 3);
    expect(envN).toEqual(env1);
    expect(env1.stats.pagesCrawled).toBe(23);
    expect(env1.stats.distinctLangs).toEqual(["en", "fr"]);
  });

  it("refuse une taille de fenêtre invalide", async () => {
    await expect(data.loadLinkFacts(auditId, 0)).rejects.toThrow("fenêtre");
  });
});

/* ---------- Banc : blocages de la boucle d'événements des chargeurs de liens (SEO_PERF=1) ---------- */

const PERF = process.env.SEO_PERF === "1";
const PERF_PAGES = Number(process.env.SEO_PERF_PAGES ?? 5_000);
const PERF_LINKS_PER_PAGE = Number(process.env.SEO_PERF_LINKS_PER_PAGE ?? 100);

/** Affiche une ligne et l'ajoute à SEO_PERF_OUT si défini (la console de vitest peut taire console.info). */
function perfInfo(line: string): void {
  console.info(line);
  if (process.env.SEO_PERF_OUT) appendFileSync(process.env.SEO_PERF_OUT, `${line}\n`);
}

type LinkRow = { auditId: string; fromPageId: number; toUrl: string; toPageId: number | null; isInternal: boolean; nofollow: boolean; anchor: string | null; toStatus: number | null };

/** Exécute `fn` en mesurant, par un minuteur de 5 ms, le plus long blocage continu de la boucle d'événements. */
async function measureBlocking<T>(fn: () => Promise<T>): Promise<{ value: T; maxBlockMs: number; totalMs: number }> {
  let last = performance.now();
  let maxBlock = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxBlock = Math.max(maxBlock, now - last);
    last = now;
  }, 5);
  const start = performance.now();
  last = start;
  try {
    const value = await fn();
    const end = performance.now();
    maxBlock = Math.max(maxBlock, end - last);
    return { value, maxBlockMs: maxBlock, totalMs: end - start };
  } finally {
    clearInterval(timer);
  }
}

describe("banc de volume des chargeurs de liens", () => {
  it.skipIf(!PERF)(
    "loadLinkFacts, loadLinksTruncated et loadSiteEnv : plus long blocage de la boucle d'événements",
    async () => {
      const p = t.db.prisma;
      const generic = ["cliquez ici", "en savoir plus", "lire la suite"];
      const pageRows = Array.from({ length: PERF_PAGES }, (_, i) => {
        const url = `${H}/b${i}`;
        const over: Partial<PageRow> = { url, canonical: url, contentHash: `h${i}`, depth: i === 0 ? 0 : 1 + (i % 5), internalLinksOut: Math.round(PERF_LINKS_PER_PAGE * 0.7) };
        if (i % 50 === 7) Object.assign(over, { indexable: false, robotsMeta: "noindex" });
        if (i % 100 === 9) Object.assign(over, { statusCode: null, fetchError: "timeout" });
        return over;
      });
      const ids = await seedPages(t, auditId, pageRows);
      const idList = pageRows.map((r) => ids.get(r.url!)!);
      let batch: LinkRow[] = [];
      let total = 0;
      const flush = async () => {
        if (batch.length > 0) {
          await p.auditLink.createMany({ data: batch });
          total += batch.length;
        }
        batch = [];
      };
      for (let i = 0; i < PERF_PAGES; i++) {
        for (let k = 0; k < PERF_LINKS_PER_PAGE; k++) {
          const internal = k % 10 < 7;
          const target = (i * 31 + k * 17 + 1) % PERF_PAGES;
          batch.push({
            auditId,
            fromPageId: idList[i],
            toUrl: internal ? `${H}/b${target}?l=${i}-${k}` : `https://externe${k % 40}.com/p/${i}-${k}`,
            toPageId: internal && k % 10 < 6 ? idList[target] : null,
            isInternal: internal,
            nofollow: k % 20 === 3,
            anchor: k % 20 === 5 ? "" : k % 20 === 7 ? generic[k % 3] : `ancre ${k}`,
            toStatus: internal ? (k % 50 === 9 ? 404 : k % 40 === 11 ? 301 : 200) : k % 3 === 0 ? null : k % 60 === 1 ? 500 : 200,
          });
          if (batch.length === 5000) await flush();
        }
      }
      await flush();
      await seedSiteFacts(t, auditId, makeFacts());
      perfInfo(`banc chargeurs : ${PERF_PAGES} pages, ${total} liens`);

      const facts = await measureBlocking(() => data.loadLinkFacts(auditId));
      perfInfo(`loadLinkFacts : bloc max ${Math.round(facts.maxBlockMs)} ms, total ${Math.round(facts.totalMs)} ms, ${facts.value.size} pages`);
      const trunc = await measureBlocking(() => data.loadLinksTruncated(auditId));
      perfInfo(`loadLinksTruncated : bloc max ${Math.round(trunc.maxBlockMs)} ms, total ${Math.round(trunc.totalMs)} ms, résultat ${trunc.value}`);
      const env = await measureBlocking(() => data.loadSiteEnv(auditId, null));
      perfInfo(`loadSiteEnv : bloc max ${Math.round(env.maxBlockMs)} ms, total ${Math.round(env.totalMs)} ms`);
      const dup = await measureBlocking(() => data.loadDuplicateIndex(auditId));
      perfInfo(`loadDuplicateIndex : bloc max ${Math.round(dup.maxBlockMs)} ms, total ${Math.round(dup.totalMs)} ms`);
      expect(facts.value.size).toBeGreaterThan(0);
    },
    600_000,
  );
});
