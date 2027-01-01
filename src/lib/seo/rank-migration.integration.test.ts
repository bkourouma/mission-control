import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_positions » contre de VRAIES bases SQLite temporaires :
 * 1. base neuve (migrate deploy complet) puis usage via Prisma ;
 * 2. reprise des données héritées (SQL appliqué à la main sur une base déjà peuplée).
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const NOM_MIGRATION = "seo_positions";
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("base neuve : migrate deploy + Prisma", () => {
  let db: typeof import("@/lib/db");

  beforeAll(async () => {
    const url = toUrl(join(dir, "neuve.db"));
    process.env.DATABASE_URL = url;
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    });
    db = await import("@/lib/db");
  }, 60_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
  });

  it("crée les lignes des nouveaux modèles et applique les contraintes d'unicité", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
    const kw = await p.seoKeyword.create({
      data: { siteId: site.id, siteDomain: "exemple.com", query: "agence seo", seoSiteId: site.id, tags: '["marque"]', source: "csv", locationCode: 2384, locationLabel: "Côte d'Ivoire", languageCode: "fr" },
    });
    expect(kw.tags).toBe('["marque"]');
    expect(kw.source).toBe("csv");

    const rank = await p.seoRankCheck.create({
      data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", position: 7, url: "https://exemple.com/a", results: '[[1,"x.com"]]' },
    });
    expect(rank.source).toBe("dataforseo");
    expect(rank.features).toBe("[]");
    expect(rank.ownFeatures).toBe("[]");
    expect(rank.status).toBe("OK");
    expect(rank.statusReason).toBeNull();
    expect(rank.organicCount).toBeNull();
    expect(rank.ownUrls).toBe("[]");
    expect(rank.confirmStatus).toBe("NONE");
    expect(rank.confirmedAt).toBeNull();

    await p.seoKeywordMetric.create({ data: { query: "agence seo", locationCode: 2384, languageCode: "fr", volume: 100, difficulty: 30, intent: "commercial", cpc: 0.5, competition: 0.2 } });
    await p.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp", costUsd: 0.0006, taskId: "t1" } });
    await p.seoLabsCache.create({ data: { kind: "domain_overview", target: "exemple.com", locationCode: 2384, languageCode: "fr", payload: "{}", itemCount: 0 } });

    // Clé de lieu : créé par Prisma sans `placeKey` mais avec un lieu, le déclencheur la remet au code du lieu (vu à la relecture).
    expect((await p.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).placeKey).toBe(2384);
    // Piège connu : l'objet renvoyé par `create` montre la valeur d'avant le déclencheur (0). Le code de l'application écrit
    // donc toujours `placeKey` lui-même ; le déclencheur ne sert qu'aux écritures qui l'oublient (ancienne version, scripts).
    expect(kw.placeKey).toBe(0);
    // unicité (seoSiteId, query, placeKey) : même site, même requête, même lieu → refus, que `placeKey` soit écrit ou non
    await expect(p.seoKeyword.create({ data: { siteId: "autre", siteDomain: "exemple.com", query: "agence seo", seoSiteId: site.id, locationCode: 2384, placeKey: 2384 } })).rejects.toThrow();
    await expect(p.seoKeyword.create({ data: { siteId: "autre", siteDomain: "exemple.com", query: "agence seo", seoSiteId: site.id, locationCode: 2384 } })).rejects.toThrow();
    // unicité (siteId, query, placeKey) : même clé Umami, même requête, même lieu, même sans Site rattaché → refus
    await expect(p.seoKeyword.create({ data: { siteId: site.id, siteDomain: "exemple.com", query: "agence seo", locationCode: 2384, placeKey: 2384 } })).rejects.toThrow();
    expect(await p.seoKeyword.count({ where: { query: "agence seo" } })).toBe(1);
    // la même requête dans un autre lieu passe : lieu du site (clé 0) puis une ville
    const auLieuDuSite = await p.seoKeyword.create({ data: { siteId: site.id, siteDomain: "exemple.com", query: "agence seo", seoSiteId: site.id } });
    const enVille = await p.seoKeyword.create({ data: { siteId: site.id, siteDomain: "exemple.com", query: "agence seo", seoSiteId: site.id, locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 } });
    expect((await p.seoKeyword.findUniqueOrThrow({ where: { id: auLieuDuSite.id } })).placeKey).toBe(0);
    expect((await p.seoKeyword.findUniqueOrThrow({ where: { id: enVille.id } })).placeKey).toBe(1001);
    // une fois le lieu du site pris, un second « sans lieu » est refusé (sur les deux clés)
    await expect(p.seoKeyword.create({ data: { siteId: "autre", siteDomain: "exemple.com", query: "agence seo", seoSiteId: site.id } })).rejects.toThrow();
    await expect(p.seoKeyword.create({ data: { siteId: site.id, siteDomain: "exemple.com", query: "agence seo" } })).rejects.toThrow();
    expect(await p.seoKeyword.count({ where: { query: "agence seo" } })).toBe(3);
    // unicité (keywordId, device, locationCode, weekStart)
    await expect(
      p.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19" } }),
    ).rejects.toThrow();
    // un autre appareil, un autre lieu ou une autre semaine passent
    await p.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19" } });
    await p.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2250, languageCode: "fr", weekStart: "2026-10-19" } });
    await p.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-26" } });
    // unicité des métriques et du cache
    await expect(p.seoKeywordMetric.create({ data: { query: "agence seo", locationCode: 2384, languageCode: "fr" } })).rejects.toThrow();
    await expect(p.seoLabsCache.create({ data: { kind: "domain_overview", target: "exemple.com", locationCode: 2384, languageCode: "fr", payload: "{}" } })).rejects.toThrow();
    // plusieurs lignes de dépense pour le même mois : permis
    await p.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp", costUsd: 0.0006 } });
    expect(await p.dataForSeoSpend.count({ where: { month: "2026-10" } })).toBe(2);
  });

  it("la suppression du Site CONSERVE ses mots-clés et ses relevés (orphelins) ; seul le mot-clé supprime ses relevés", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Cascade", domain: "cascade.com", scopeValue: "cascade.com" } });
    const kw = await p.seoKeyword.create({ data: { siteId: site.id, siteDomain: "cascade.com", query: "mot cascade", seoSiteId: site.id } });
    await p.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19" } });
    await p.serpCheck.create({ data: { keywordId: kw.id, country: "ci", results: "[]" } });
    await p.site.delete({ where: { id: site.id } });
    expect(await p.seoKeyword.findUniqueOrThrow({ where: { id: kw.id } })).toMatchObject({ seoSiteId: null, siteId: site.id });
    expect(await p.seoRankCheck.findMany({ where: { keywordId: kw.id } })).toMatchObject([{ siteId: null, device: "desktop" }]);
    expect(await p.serpCheck.count({ where: { keywordId: kw.id } })).toBe(1);
    // supprimer le mot-clé lui-même emporte encore ses relevés
    await p.seoKeyword.delete({ where: { id: kw.id } });
    expect(await p.seoRankCheck.count({ where: { keywordId: kw.id } })).toBe(0);
    expect(await p.serpCheck.count({ where: { keywordId: kw.id } })).toBe(0);
  });
});

describe("reprise des données héritées", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const cible = dossiers.find((d) => d.endsWith("_" + NOM_MIGRATION))!;

  function baseHeritee(nom: string) {
    const bdd = new Database(join(dir, nom));
    bdd.pragma("foreign_keys = ON");
    for (const d of dossiers.filter((x) => x < cible)) bdd.exec(readFileSync(join(MIGRATIONS, d, "migration.sql"), "utf8"));
    return bdd;
  }

  const MS_12_OCT = Date.UTC(2026, 9, 12, 10, 0, 0); // lundi 12 octobre 2026, 10 h UTC
  const ROUGE = '[{"position":1,"domain":"a.com","url":"https://a.com/x","title":"A"},{"position":2,"domain":"b.com","url":null,"title":"B"},{"position":3,"domain":"c.com","url":"https://c.com","title":"C"}]';

  function peupler(bdd: Database.Database) {
    const site = bdd.prepare('INSERT INTO "Site" ("id","name","domain","scopeValue","umamiWebsiteId","language","updatedAt") VALUES (?,?,?,?,?,?,?)');
    site.run("siteA", "Site A", "a.com", "a.com", "umami-A", "fr", "2026-10-01T00:00:00.000+00:00");
    site.run("siteB", "Site B", "b.com", "b.com", null, "en", "2026-10-01T00:00:00.000+00:00");
    const kw = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","page","updatedAt") VALUES (?,?,?,?,?,?,?)');
    kw.run("k1", "umami-A", "a.com", "mot un", "TRACKED", "/page-un", "2026-10-01T00:00:00.000+00:00");
    kw.run("k2", "umami-A", "a.com", "mot deux", "PROPOSED", null, "2026-10-01T00:00:00.000+00:00");
    kw.run("kOrph", "fantome", "x.com", "mot orphelin", "PROPOSED", null, "2026-10-01T00:00:00.000+00:00");
    const sc = bdd.prepare('INSERT INTO "SerpCheck" ("id","keywordId","country","ownPosition","ownUrl","results","checkedAt") VALUES (?,?,?,?,?,?,?)');
    // k1 : deux relevés la même semaine (19-25 octobre), le plus récent (3) doit gagner
    sc.run("s1", "k1", "CI", 5, "https://a.com/ancien", ROUGE, "2026-10-20T08:00:00.000+00:00");
    sc.run("s2", "k1", "ci", 3, "https://a.com/recent", ROUGE, "2026-10-22T09:00:00.000+00:00");
    // k1 : pays inconnu, même semaine => ligne distincte (locationCode 0)
    sc.run("s3", "k1", "zz", null, null, "[]", "2026-10-21T09:00:00.000+00:00");
    // k1 : DateTime entier (millisecondes), lundi 12 octobre
    sc.run("s4", "k1", "ci", 9, "https://a.com/entier", ROUGE, MS_12_OCT);
    // k2 : results invalide, un dimanche (25 octobre => semaine du 19)
    sc.run("s5", "k2", "fr", null, null, "pas du json {", "2026-10-25T23:30:00.000+00:00");
    // k2 : results valide mais pas un tableau
    sc.run("s6", "k2", "sn", 4, "https://a.com/sn", '{"a":1}', "2026-10-13 14:00:00");
    // orphelin : jamais repris
    sc.run("s7", "kOrph", "ci", 2, null, "[]", "2026-10-20T08:00:00.000+00:00");
  }

  it("rattache les mots-clés, reprend l'historique sans rien perdre", () => {
    const bdd = baseHeritee("heritee.db");
    peupler(bdd);
    const avant = {
      sites: bdd.prepare('SELECT count(*) n FROM "Site"').get() as { n: number },
      kw: bdd.prepare('SELECT count(*) n FROM "SeoKeyword"').get() as { n: number },
      serp: bdd.prepare('SELECT * FROM "SerpCheck" ORDER BY "id"').all(),
    };

    bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

    // aucune ligne perdue
    expect((bdd.prepare('SELECT count(*) n FROM "Site"').get() as { n: number }).n).toBe(avant.sites.n);
    expect((bdd.prepare('SELECT count(*) n FROM "SeoKeyword"').get() as { n: number }).n).toBe(avant.kw.n);
    expect(bdd.prepare('SELECT * FROM "SerpCheck" ORDER BY "id"').all()).toEqual(avant.serp);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);

    // rattachement
    const kws = bdd.prepare('SELECT "id","siteId","seoSiteId","source","locationCode","tags","query","page","status" FROM "SeoKeyword" ORDER BY "id"').all() as Array<Record<string, unknown>>;
    const parId = Object.fromEntries(kws.map((k) => [k.id as string, k]));
    expect(parId.k1).toMatchObject({ seoSiteId: "siteA", source: "serper", locationCode: null, tags: "[]", page: "/page-un", status: "TRACKED", siteId: "umami-A" });
    expect(parId.k2).toMatchObject({ seoSiteId: "siteA", source: "serper" });
    expect(parId.kOrph).toMatchObject({ seoSiteId: null, source: "manual", siteId: "fantome" });

    // historique repris
    const lignes = bdd.prepare('SELECT * FROM "SeoRankCheck" ORDER BY "keywordId","weekStart","locationCode"').all() as Array<Record<string, unknown>>;
    const cle = (l: Record<string, unknown>) => `${l.keywordId}|${l.weekStart}|${l.locationCode}`;
    expect(lignes.map(cle)).toEqual([
      "k1|2026-10-12|2384", // entier
      "k1|2026-10-19|0", // pays inconnu
      "k1|2026-10-19|2384", // dédoublonné
      "k2|2026-10-12|2686", // 13 octobre (mardi) => lundi 12
      "k2|2026-10-19|2250", // dimanche 25 => lundi 19
    ]);
    for (const l of lignes) {
      expect(l).toMatchObject({ device: "desktop", source: "serper", taskId: null, features: "[]", ownFeatures: "[]" });
    }
    const parCle = Object.fromEntries(lignes.map((l) => [cle(l), l]));

    // dédoublonnage : le plus récent gagne
    expect(parCle["k1|2026-10-19|2384"]).toMatchObject({ siteId: "siteA", languageCode: "fr", position: 3, url: "https://a.com/recent", checkedAt: "2026-10-22T09:00:00.000+00:00" });
    // results compact, ordre conservé, url absente si null
    expect(JSON.parse(parCle["k1|2026-10-19|2384"].results as string)).toEqual([
      [1, "a.com", "https://a.com/x"],
      [2, "b.com"],
      [3, "c.com", "https://c.com"],
    ]);
    // DateTime entier : semaine, position, checkedAt normalisé en texte ISO
    expect(parCle["k1|2026-10-12|2384"]).toMatchObject({ position: 9, url: "https://a.com/entier" });
    expect(new Date(parCle["k1|2026-10-12|2384"].checkedAt as string).getTime()).toBe(MS_12_OCT);
    // pays inconnu => 0, non classé
    expect(parCle["k1|2026-10-19|0"]).toMatchObject({ position: null, url: null, results: "[]" });
    // JSON invalide / non tableau => '[]'
    expect(parCle["k2|2026-10-19|2250"].results).toBe("[]");
    expect(parCle["k2|2026-10-12|2686"].results).toBe("[]");
    expect(parCle["k2|2026-10-12|2686"]).toMatchObject({ position: 4, url: "https://a.com/sn" });
    // aucune reprise pour l'orphelin
    expect(lignes.some((l) => l.keywordId === "kOrph")).toBe(false);

    // les nouvelles tables sont vides ailleurs
    for (const t of ["SeoKeywordMetric", "DataForSeoSpend", "SeoLabsCache"]) {
      expect((bdd.prepare(`SELECT count(*) n FROM "${t}"`).get() as { n: number }).n).toBe(0);
    }
    bdd.close();
  });

  it("la reprise ne touche pas aux données écrites ensuite (lecture idempotente : mêmes résultats en relisant)", () => {
    const bdd = baseHeritee("heritee2.db");
    peupler(bdd);
    bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));
    const a = bdd.prepare('SELECT * FROM "SeoRankCheck" ORDER BY "id"').all();
    const b = bdd.prepare('SELECT * FROM "SeoRankCheck" ORDER BY "id"').all();
    expect(b).toEqual(a);
    expect(a.length).toBe(5);
    // la contrainte d'unicité tient sur les lignes reprises
    expect(() =>
      bdd
        .prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart") VALUES (?,?,?,?,?,?)')
        .run("siteA", "k1", "desktop", 2384, "fr", "2026-10-19"),
    ).toThrow();
    bdd.close();
  });
});

describe("migration « seo_positions_conserver_mots_cles » sur une base remplie", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const cible = dossiers.find((d) => d.endsWith("_seo_positions_conserver_mots_cles"))!;

  it("ne perd aucune ligne, garde les clés étrangères saines, puis conserve mots-clés et relevés à la suppression du site", () => {
    const bdd = new Database(join(dir, "conserver.db"));
    bdd.pragma("foreign_keys = ON");
    for (const d of dossiers.filter((x) => x < cible)) bdd.exec(readFileSync(join(MIGRATIONS, d, "migration.sql"), "utf8"));

    const maintenant = "2026-10-21T00:00:00.000+00:00";
    bdd.prepare('INSERT INTO "Site" ("id","name","domain","scopeValue","updatedAt") VALUES (?,?,?,?,?)').run("siteA", "Site A", "a.com", "a.com", maintenant);
    const kw = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","tags","source","updatedAt") VALUES (?,?,?,?,?,?,?,?,?)');
    kw.run("k1", "umami-A", "a.com", "mot un", "TRACKED", "siteA", '["marque"]', "csv", maintenant);
    kw.run("k2", "umami-A", "a.com", "mot deux", "REJECTED", "siteA", "[]", "manual", maintenant);
    kw.run("kOrph", "fantome", "x.com", "mot orphelin", "PROPOSED", null, "[]", "manual", maintenant);
    const rc = bdd.prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart","position","featureHolders","results") VALUES (?,?,?,?,?,?,?,?,?)');
    rc.run("siteA", "k1", "mobile", 2384, "fr", "2026-10-19", 3, '{"images":["x.com"]}', '[[1,"x.com"]]');
    rc.run("siteA", "k1", "desktop", 2384, "fr", "2026-10-19", null, "{}", "[]");
    rc.run("siteA", "k2", "mobile", 2384, "fr", "2026-10-12", 9, "{}", "[]");
    bdd.prepare('INSERT INTO "SerpCheck" ("id","keywordId","country","results") VALUES (?,?,?,?)').run("s1", "k1", "ci", "[]");
    const compte = (t: string) => (bdd.prepare(`SELECT count(*) n FROM "${t}"`).get() as { n: number }).n;
    const avant = {
      kw: bdd.prepare('SELECT * FROM "SeoKeyword" ORDER BY "id"').all(),
      rc: bdd.prepare('SELECT * FROM "SeoRankCheck" ORDER BY "id"').all(),
    };

    bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

    // aucune donnée perdue ni modifiée, clés étrangères saines
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
    expect(bdd.prepare('SELECT * FROM "SeoKeyword" ORDER BY "id"').all()).toEqual(avant.kw);
    expect(bdd.prepare('SELECT * FROM "SeoRankCheck" ORDER BY "id"').all()).toEqual(avant.rc);
    expect(compte("SerpCheck")).toBe(1);
    expect(compte("Site")).toBe(1);

    // nouveau comportement : le site supprimé laisse mots-clés et relevés (orphelins)
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("siteA");
    expect(compte("SeoKeyword")).toBe(3);
    expect(compte("SeoRankCheck")).toBe(3);
    expect(bdd.prepare('SELECT count(*) n FROM "SeoKeyword" WHERE "seoSiteId" IS NOT NULL').get()).toEqual({ n: 0 });
    expect(bdd.prepare('SELECT count(*) n FROM "SeoRankCheck" WHERE "siteId" IS NOT NULL').get()).toEqual({ n: 0 });
    expect(bdd.pragma("foreign_key_check")).toEqual([]);

    // supprimer un mot-clé emporte toujours ses relevés
    bdd.prepare('DELETE FROM "SeoKeyword" WHERE "id" = ?').run("k1");
    expect(compte("SeoRankCheck")).toBe(1);
    expect(compte("SerpCheck")).toBe(0);
    bdd.close();
  });
});

describe("migration « seo_rank_check_status » (100 % additive sur une base remplie)", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const cible = dossiers.find((d) => d.endsWith("_seo_rank_check_status"))!;

  it("ajoute les colonnes et index avec valeurs par défaut rétrocompatibles sans toucher aux lignes existantes", () => {
    const bdd = new Database(join(dir, "status-additive.db"));
    bdd.pragma("foreign_keys = ON");
    for (const d of dossiers.filter((x) => x < cible)) bdd.exec(readFileSync(join(MIGRATIONS, d, "migration.sql"), "utf8"));

    const maintenant = "2026-12-20T00:00:00.000+00:00";
    bdd.prepare('INSERT INTO "Site" ("id","name","domain","scopeValue","updatedAt") VALUES (?,?,?,?,?)').run("siteS", "Site S", "s.com", "s.com", maintenant);
    bdd
      .prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","tags","source","updatedAt") VALUES (?,?,?,?,?,?,?,?,?)')
      .run("ks1", "umami-S", "s.com", "logiciel syndic", "TRACKED", "siteS", "[]", "manual", maintenant);
    bdd
      .prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart","position","url","results") VALUES (?,?,?,?,?,?,?,?,?)')
      .run("siteS", "ks1", "mobile", 2384, "fr", "2026-12-14", 4, "https://s.com/syndic", '[[4,"s.com","https://s.com/syndic"]]');
    bdd
      .prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart","position","url","results") VALUES (?,?,?,?,?,?,?,?,?)')
      .run("siteS", "ks1", "desktop", 2384, "fr", "2026-12-14", null, null, '[[1,"autre.com"]]');

    bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

    expect(bdd.pragma("foreign_key_check")).toEqual([]);
    const rows = bdd.prepare('SELECT "device","position","status","statusReason","organicCount","ownUrls","confirmStatus","confirmedAt" FROM "SeoRankCheck" ORDER BY "device"').all();
    expect(rows).toEqual([
      { device: "desktop", position: null, status: "OK", statusReason: null, organicCount: null, ownUrls: "[]", confirmStatus: "NONE", confirmedAt: null },
      { device: "mobile", position: 4, status: "OK", statusReason: null, organicCount: null, ownUrls: "[]", confirmStatus: "NONE", confirmedAt: null },
    ]);
    const indexes = (bdd.prepare(`SELECT "name" FROM sqlite_master WHERE type = 'index' AND tbl_name = 'SeoRankCheck'`).all() as Array<{ name: string }>).map((r) => r.name);
    expect(indexes).toContain("SeoRankCheck_siteId_status_weekStart_device_idx");
    expect(indexes).toContain("SeoRankCheck_siteId_confirmStatus_weekStart_idx");
    bdd.close();
  });
});
