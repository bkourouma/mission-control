import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Jeu de démonstration SEO contre une vraie base SQLite temporaire (migrate deploy, puis le script) :
 * création, second passage sans doublon, chaque table du contrat « seo-rivaliser » remplie pour le site riche,
 * retrait qui ramène TOUTES les tables à leur état initial sans toucher aux données réelles, refus en production.
 */

const toUrl = (file) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-05T10:00:00.000Z");
const RICH = "cseodemoimmobilier000001";

/** Les 11 tables créées par le contrat (docs/seo/CONTRAT-DONNEES-2026-12-05.md). */
const CONTRACT_TABLES = [
  "SeoChartAnnotation",
  "SeoPaaQuestion",
  "SeoCtrCurve",
  "SeoCompetitorSnapshot",
  "SeoCompetitorPage",
  "SeoDisavow",
  "SeoAiVisibilitySchedule",
  "SeoBotVisitDay",
  "SeoAiReferralDay",
  "SeoIndexNowSubmission",
  "SeoWebVitalDay",
];

/** Colonnes ajoutées par le contrat : au moins une ligne du site riche les renseigne. */
const CONTRACT_COLUMNS = [
  ["Site", "brandTerms", `"id" = ?`],
  ["Site", "indexNowKey", `"id" = ?`],
  ["Site", "webVitalsKey", `"id" = ?`],
  ["SiteAudit", "optimizationScore", `"siteId" = ?`],
  ["AuditPage", "simhash", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["AuditPage", "securityHeaders", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["AuditPage", "imagesLegacyFormat", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["AuditPage", "imagesWithoutSize", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`],
  ["SiteCompetitor", "sitemapUrl", `"siteId" = ?`],
  ["SiteCompetitor", "sitemapStatus", `"siteId" = ?`],
  ["SeoWritingDocument", "authorName", `"siteId" = ?`],
  ["SeoWritingDocument", "authorBio", `"siteId" = ?`],
  ["SeoWritingDocument", "sources", `"siteId" = ?`],
  ["SeoWritingDocument", "slug", `"siteId" = ?`],
  ["SeoWritingDocument", "structuredData", `"siteId" = ?`],
  ["SeoWritingDocument", "seoTitle", `"siteId" = ?`],
  ["SeoWritingDocument", "metaDescription", `"siteId" = ?`],
  ["SeoWritingProfile", "authorName", `"siteId" = ?`],
  ["SeoAiPrompt", "persona", `"siteId" = ?`],
  ["SeoAiVisibilityResult", "sentiment", `"runId" IN (SELECT "id" FROM "SeoAiVisibilityRun" WHERE "siteId" = ?)`],
  ["SeoAiVisibilityResult", "brandRank", `"runId" IN (SELECT "id" FROM "SeoAiVisibilityRun" WHERE "siteId" = ?)`],
  ["SeoSiteAlertSettings", "emailTo", `"siteId" = ?`],
  ["SeoIdea", "opportunityScore", `"siteId" = ?`],
];

let dir;
let url;
let db;
let seed;

async function countAll() {
  const tables = await db.prisma.$queryRawUnsafe(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY name`,
  );
  const out = {};
  for (const { name } of tables) {
    const [row] = await db.prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${name}"`);
    out[name] = Number(row.n);
  }
  return out;
}

async function countWhere(table, where, ...params) {
  const [row] = await db.prisma.$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "${table}" WHERE ${where}`, ...params);
  return Number(row.n);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-seo-demo-"));
  url = toUrl(join(dir, "demo.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  seed = await import("./seed");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("jeu de démonstration SEO", () => {
  it("crée, recrée sans doublon, remplit le contrat, puis se retire sans toucher aux données réelles", async () => {
    // Données « réelles » préexistantes : un site, un mot-clé, une métrique en cache sur une requête du catalogue.
    const real = await db.prisma.site.create({ data: { name: "Site réel", domain: "reel.example", scopeValue: "reel.example" } });
    await db.prisma.seoKeyword.create({ data: { siteId: real.id, seoSiteId: real.id, siteDomain: "reel.example", query: "prix loyer abidjan", status: "TRACKED" } });
    await db.prisma.seoKeywordMetric.create({
      data: { query: "prix loyer abidjan", locationCode: 2384, languageCode: "fr", volume: 1234, collectedAt: new Date("2026-11-01T08:00:00.000Z") },
    });
    // Relevés de backlinks en cache d'autres domaines (cache global) : un domaine réel, et un domaine qui COMMENCE par le domaine
    // de démonstration. Le jeu et son retrait ne doivent pas y toucher.
    const { BACKLINKS_CACHE_KINDS, BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE } = await import("@/lib/seo/backlinks/types");
    const foreignCache = [];
    for (const target of ["vrai-site.example.org|limit=500", "demo-immobilier.example.com|limit=500"]) {
      foreignCache.push(
        await db.prisma.seoLabsCache.create({
          data: {
            kind: BACKLINKS_CACHE_KINDS.domains,
            target,
            locationCode: BACKLINKS_CACHE_LOCATION_CODE,
            languageCode: BACKLINKS_CACHE_LANGUAGE_CODE,
            payload: JSON.stringify({ v: 1, data: { total: 1, items: [{ domain: "source.example", spamScore: 12 }] } }),
            itemCount: 1,
            collectedAt: new Date("2026-11-02T08:00:00.000Z"),
          },
        }),
      );
    }
    const initial = await countAll();

    const first = await seed.seedSeoDemo({ now: NOW });
    expect(first.richSiteId).toBe(RICH);
    const afterFirst = await countAll();

    // Chaque table du contrat a au moins une ligne pour le site riche.
    for (const table of CONTRACT_TABLES) {
      expect(await countWhere(table, `"siteId" = ?`, RICH), table).toBeGreaterThan(0);
    }
    for (const [table, column, where] of CONTRACT_COLUMNS) {
      expect(await countWhere(table, `${where} AND "${column}" IS NOT NULL`, RICH), `${table}.${column}`).toBeGreaterThan(0);
    }
    // Volumes attendus des familles principales.
    expect(await countWhere("SiteAudit", `"siteId" = ? AND "status" = 'SUCCESS'`, RICH)).toBe(2);
    expect(await countWhere("AuditPage", `"auditId" IN (SELECT "id" FROM "SiteAudit" WHERE "siteId" = ?)`, RICH)).toBeGreaterThan(150);
    expect(await countWhere("SeoKeyword", `"seoSiteId" = ?`, RICH)).toBe(25);
    expect(await countWhere("SeoRankCheck", `"siteId" = ?`, RICH)).toBe(25 * 12 * 2);
    expect(await countWhere("GscDay", `"siteId" = ? AND "device" = 'ALL'`, RICH)).toBeGreaterThan(450);
    expect(await countWhere("SeoAiPrompt", `"siteId" = ? AND "persona" IS NOT NULL`, RICH)).toBe(2);
    expect(await countWhere("SeoAiVisibilityRun", `"siteId" = ? AND "state" = 'DONE'`, RICH)).toBe(3);
    expect(await countWhere("SeoCompetitorSnapshot", `"siteId" = ?`, RICH)).toBe(24);
    // Historique du site lui-même : 6 mois consécutifs, sous le domaine du site (comme le vrai relevé mensuel).
    const siteMonths = await db.prisma.seoCompetitorSnapshot.findMany({ where: { siteId: RICH, domain: "demo-immobilier.example" }, orderBy: { month: "asc" }, select: { month: true, organicTraffic: true } });
    expect(siteMonths.map((m) => m.month)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(siteMonths.every((m) => (m.organicTraffic ?? 0) > 0)).toBe(true);
    // Variation inhabituelle du trafic : une seule alerte ouverte, du 1er décembre, déjà « notifiée ».
    const anomalies = await db.prisma.seoAlert.findMany({ where: { siteId: RICH, kind: "traffic_anomaly" } });
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0].status).toBe("OPEN");
    expect(anomalies[0].dedupKey).toBe(`seo:traffic_anomaly:${RICH}:2026-12-01:clicks`);
    expect(anomalies[0].title).toContain("(1er décembre)");
    expect(anomalies[0].title).toContain("en moins");
    expect(JSON.parse(anomalies[0].detail)).toMatchObject({ unit: "clics", after: expect.any(Number), before: expect.any(Number) });
    expect(JSON.parse(anomalies[0].detail).after).toBeLessThan(JSON.parse(anomalies[0].detail).before * 0.5);
    // Tonalités de la visibilité IA : seulement sur les réponses avec rang de marque ; par modèle, positive + neutre + négative <= réponses classées.
    expect(await countWhere("SeoAiVisibilityResult", `"sentiment" IS NOT NULL AND "brandRank" IS NULL AND "runId" IN (SELECT "id" FROM "SeoAiVisibilityRun" WHERE "siteId" = ?)`, RICH)).toBe(0);
    const perModel = await db.prisma.$queryRawUnsafe(
      `SELECT "model", SUM(CASE WHEN "sentiment" IN ('positive','neutral','negative') THEN 1 ELSE 0 END) AS tones, SUM(CASE WHEN "brandRank" IS NOT NULL THEN 1 ELSE 0 END) AS ranked, COUNT(*) AS total
       FROM "SeoAiVisibilityResult" WHERE "runId" IN (SELECT "id" FROM "SeoAiVisibilityRun" WHERE "siteId" = ?) GROUP BY "model"`,
      RICH,
    );
    expect(perModel.length).toBeGreaterThan(0);
    for (const row of perModel) {
      expect(Number(row.ranked), row.model).toBeGreaterThan(0);
      expect(Number(row.tones), row.model).toBeLessThanOrEqual(Number(row.ranked));
      expect(Number(row.tones), row.model).toBeLessThan(Number(row.total));
    }
    expect(await countWhere("SeoDisavow", `"siteId" = ?`, RICH)).toBe(2);
    expect(await countWhere("SeoIndexNowSubmission", `"siteId" = ?`, RICH)).toBe(3);
    expect(await countWhere("SeoWritingDocument", `"siteId" = ?`, RICH)).toBe(3);
    expect(await countWhere("SeoOutcome", `"siteId" = ? AND "horizonDays" IN (7, 28) AND "measuredAt" IS NOT NULL`, RICH)).toBe(3);
    // Prudence : aucune alerte en attente d'envoi, réglages d'alertes coupés, pas de planification automatique sans plafond.
    expect(await countWhere("SeoAlert", `"siteId" = ? AND "notifiedAt" IS NULL`, RICH)).toBe(0);
    expect(await countWhere("SeoSiteAlertSettings", `"enabled" = 1 AND "siteId" IN (?, 'cseodemovide000000000001')`, RICH)).toBe(0);
    expect(await countWhere("SiteAuditSettings", `"frequency" <> 'MANUAL' AND "siteId" IN (?, 'cseodemovide000000000001')`, RICH)).toBe(0);
    // La métrique réelle n'a pas été écrasée.
    const metric = await db.prisma.seoKeywordMetric.findFirst({ where: { query: "prix loyer abidjan", locationCode: 2384, languageCode: "fr" } });
    expect(metric?.volume).toBe(1234);

    // Second passage : mêmes compteurs dans toutes les tables (aucun doublon).
    await seed.seedSeoDemo({ now: NOW });
    expect(await countAll()).toEqual(afterFirst);

    // Retrait : toutes les tables reviennent à l'état initial ; les données réelles restent.
    const cleared = await seed.clearSeoDemo();
    expect(cleared.sites).toBe(2);
    expect(cleared.folder).toBe(true);
    expect(await countAll()).toEqual(initial);
    expect(await db.prisma.site.count({ where: { id: real.id } })).toBe(1);
    expect((await db.prisma.seoKeywordMetric.findFirst({ where: { query: "prix loyer abidjan", locationCode: 2384 } }))?.volume).toBe(1234);

    // Les relevés en cache des autres domaines sont toujours là, inchangés.
    for (const row of foreignCache) {
      expect(await db.prisma.seoLabsCache.findUnique({ where: { id: row.id } }), row.target).toEqual(row);
    }

    // Un second retrait ne fait rien.
    expect(await seed.clearSeoDemo()).toEqual({ sites: 0, folder: false, keywords: 0, metrics: 0 });
    await db.prisma.seoLabsCache.deleteMany({ where: { id: { in: foreignCache.map((r) => r.id) } } });
  }, 600_000);

  it("scores d'opportunité étalés, triés selon le gain, et scores de spam lus par les vraies fonctions de lecture", async () => {
    await seed.seedSeoDemo({ now: NOW });
    const { listIdeas } = await import("@/lib/seo/actions/ideas");
    const { NO_TRAFFIC_RULES } = await import("@/lib/seo/actions/opportunity");
    const { opportunityScoreText } = await import("@/components/seo/actions/ideas-logic");

    // Idées : le score affiché est celui de la vraie formule, sans bruit ajouté par le jeu.
    const ideas = await listIdeas(RICH, {});
    const fresh = ideas.filter((i) => i.status === "NEW");
    const counted = fresh.filter((i) => !NO_TRAFFIC_RULES.includes(i.rule ?? "") && typeof i.opportunityScore === "number");
    expect(counted.length).toBeGreaterThanOrEqual(8);
    const scores = counted.map((i) => i.opportunityScore);
    expect(Math.max(...scores) - Math.min(...scores)).toBeGreaterThan(10);
    for (const i of counted) expect(i.opportunityScore, i.title).toBe(i.opportunity.score);
    // Les idées au plus fort gain de clics sont en tête du tri par score.
    const byScore = [...counted].sort((a, b) => b.opportunityScore - a.opportunityScore);
    const byGain = [...counted].sort((a, b) => (b.opportunity.gainClicks ?? 0) - (a.opportunity.gainClicks ?? 0));
    // (le score divise le gain par l'effort : l'idée au plus gros gain peut céder la tête à une idée plus simple, d'où le « top 5 »)
    const medianGain = byGain[Math.floor(byGain.length / 2)].opportunity.gainClicks;
    expect(byScore.slice(0, 5).map((i) => i.id)).toContain(byGain[0].id);
    for (const i of byScore.slice(0, 3)) expect(i.opportunity.gainClicks, i.title).toBeGreaterThan(medianGain);
    expect(byScore[0].opportunity.gainClicks).toBeGreaterThan(0);
    // Idées d'audit : pas de score chiffré à l'écran (« Gain non chiffré »), jamais un faux score.
    const audit = fresh.filter((i) => i.rule === "audit-issue");
    expect(audit.length).toBeGreaterThan(0);
    for (const i of audit) {
      expect(opportunityScoreText(i), i.title).toContain("Gain non chiffré");
      expect(i.opportunity.gainClicks).toBe(0);
    }
    // Règles récentes : un mot-clé avec page cible propose d'optimiser la page ; la priorité d'audit reste plafonnée.
    for (const i of fresh.filter((x) => x.rule === "tracked-keyword-without-document")) {
      expect(i.title.startsWith(i.page ? "Optimiser la page" : "Créer un contenu"), i.title).toBe(true);
    }
    // Idées écrites à la main : score calculé par la vraie fonction (règle inconnue : null), jamais une valeur au hasard.
    for (const i of ideas.filter((x) => x.rule?.startsWith("demo-"))) expect(i.opportunityScore).toBeNull();


    // Courbe de clics écrite : celle du vrai calcul de production, donc 20 points dans [0, 1] qui ne remontent jamais.
    const curves = await db.prisma.seoCtrCurve.findMany({ where: { siteId: RICH } });
    expect(curves.map((c) => c.device).sort()).toEqual(["all", "desktop", "mobile"]);
    for (const c of curves) {
      const points = JSON.parse(c.points);
      expect(points, c.device).toHaveLength(20);
      for (const p of points) {
        expect(p, c.device).toBeGreaterThanOrEqual(0);
        expect(p, c.device).toBeLessThanOrEqual(1);
      }
      for (let k = 1; k < points.length; k++) expect(points[k], `${c.device} position ${k + 1}`).toBeLessThanOrEqual(points[k - 1]);
      expect(c.sampleImpressions, c.device).toBeGreaterThan(0);
    }

    // Backlinks : relus avec les vraies fonctions des routes « domaines » et « liens ».
    const { defaultBacklinksDeps } = await import("@/lib/seo/backlinks/deps");
    const { getDomainsPage, getLinksPage } = await import("@/lib/seo/backlinks/service");
    const { SPAM_WATCH_THRESHOLD } = await import("@/lib/seo/backlinks/toxicity");
    const site = { id: RICH, name: "Démo Immobilier", domain: "demo-immobilier.example" };
    const deps = defaultBacklinksDeps();
    const domains = await getDomainsPage(deps, site, undefined, { taille: 100, tri: "spam" });
    expect(domains.spamAvailable).toBe(true);
    const scored = domains.items.filter((d) => d.spamScore !== null);
    const watch = scored.filter((d) => d.spamScore >= SPAM_WATCH_THRESHOLD);
    const healthy = scored.filter((d) => d.spamScore < SPAM_WATCH_THRESHOLD);
    expect(scored.length).toBeGreaterThan(domains.total / 2);
    expect(watch.length).toBeGreaterThanOrEqual(2);
    expect(healthy.length).toBeGreaterThanOrEqual(5);
    const watchOnly = await getDomainsPage(deps, site, undefined, { taille: 100, surveiller: true });
    expect(watchOnly.total).toBe(watch.length);
    const links = await getLinksPage(deps, site, undefined, { taille: 100, tri: "spam" });
    expect(links.spamAvailable).toBe(true);
    const scoredLinks = links.items.filter((l) => l.spamScore !== null);
    expect(scoredLinks.some((l) => l.spamScore >= SPAM_WATCH_THRESHOLD)).toBe(true);
    expect(scoredLinks.some((l) => l.spamScore < SPAM_WATCH_THRESHOLD)).toBe(true);
  }, 600_000);

  it("refuse de s'exécuter avec NODE_ENV=production, sans rien écrire", async () => {
    const before = await countAll();
    const run = spawnSync(process.execPath, [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), join(process.cwd(), "scripts/seed-seo-demo.ts")], {
      env: { ...process.env, NODE_ENV: "production", DATABASE_URL: url },
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("NODE_ENV=production");
    expect(await countAll()).toEqual(before);
  }, 90_000);
});
