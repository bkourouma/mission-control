import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";
import { parseIdeaRationale } from "@/lib/seo/actions/types";
import { emptyBrief } from "@/lib/seo/writing/types";

/**
 * Générateurs « expérience utilisateur » et « rédaction » contre une VRAIE base SQLite temporaire (migrations réelles) :
 * lecture GA4 sur 28 jours complets, documents, mots-clés suivis avec volume et position, isolation par site, site vide.
 */

let dir: string;
let db: typeof import("@/lib/db");
let gen: typeof import("@/lib/seo/actions/generators-content");

const NOW = new Date("2026-10-21T12:00:00Z"); // fenêtre GA4 : 2026-09-23 → 2026-10-20
const LOCATION = locationCodeForCountry("ci") as number;
const LANGUAGE = languageCodeFor("fr");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gen-content-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  gen = await import("@/lib/seo/actions/generators-content");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeywordMetric.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.ga4DailyPage.deleteMany();
  await db.prisma.seoSiteAlertSettings.deleteMany();
  await db.prisma.site.deleteMany();
});

const addSite = (name: string) =>
  db.prisma.site.create({ data: { name, domain: `${name}.com`, scopeValue: `${name}.com`, country: "ci", language: "fr" } });

const ga4 = (siteId: string, date: string, landingPage: string, sessions: number, conversions: number) =>
  db.prisma.ga4DailyPage.create({ data: { siteId, date, landingPage, sessions, conversions } });

/** Brief à quatre sujets que le contenu du test ne traite pas : note très basse, quatre sujets manquants. */
function richBrief(keyword: string): string {
  const b = emptyBrief(keyword);
  b.topics = ["Tarifs", "Délais", "Garanties", "Matériaux"].map((label, i) => ({
    id: `t${i}`,
    label,
    terms: [label.toLowerCase(), `${label.toLowerCase()} détaillés`],
    urls: [],
    pageCount: 5,
  }));
  return JSON.stringify(b);
}

const addDoc = (siteId: string | null, over: Record<string, unknown> = {}) =>
  db.prisma.seoWritingDocument.create({
    data: {
      siteId,
      siteDomain: "a.com",
      keyword: "chauffage",
      title: "Guide du chauffage",
      brief: richBrief("chauffage"),
      content: "<h1>Chauffage</h1><p>Un petit texte sur la saison et les radiateurs.</p>",
      ...over,
    },
  });

const addKeyword = (siteId: string, query: string, extra: Record<string, unknown> = {}) =>
  db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "a.com", query, status: "TRACKED", ...extra } });

describe("generateUxIdeas", () => {
  it("signale la page à fort trafic peu convertie, sur les 28 derniers jours complets seulement", async () => {
    const a = await addSite("a");
    const b = await addSite("b");
    // Fenêtre : 3 jours de /tarifs (900 sessions, 0 conversion), /accueil bien convertie.
    for (const d of ["2026-09-23", "2026-10-01", "2026-10-20"]) {
      await ga4(a.id, d, "/tarifs", 300, 0);
      await ga4(a.id, d, "/accueil", 100, 15);
    }
    // Hors fenêtre : veille de la fenêtre et jour courant (incomplet) ; ne doivent rien changer.
    await ga4(a.id, "2026-09-22", "/hors", 5000, 0);
    await ga4(a.id, "2026-10-21", "/hors", 5000, 0);
    // Autre site : jamais mélangé.
    await ga4(b.id, "2026-10-10", "/autre-site", 1000, 0);
    await ga4(b.id, "2026-10-10", "/b-accueil", 100, 50);

    const ideas = await gen.generateUxIdeas(a.id, NOW);
    expect(ideas.map((i) => i.subject)).toEqual(["/tarifs"]);
    expect(ideas[0]).toMatchObject({ type: "ux", source: "ga4", rule: "low-engagement", page: "/tarifs", priority: "high" });
    expect(parseIdeaRationale(JSON.stringify(ideas[0].rationale))).toMatchObject({ sessions: 900, conversions: 0, taux_conversion_page_pct: 0, taux_conversion_site_pct: 3.75 });

    const other = await gen.generateUxIdeas(b.id, NOW);
    expect(other.map((i) => i.subject)).toEqual(["/autre-site"]);
  });

  it("site sans donnée GA4 ou sans conversion : aucune idée", async () => {
    const empty = await addSite("vide");
    const noConv = await addSite("sansconv");
    await ga4(noConv.id, "2026-10-10", "/x", 800, 0);
    expect(await gen.generateUxIdeas(empty.id, NOW)).toEqual([]);
    expect(await gen.generateUxIdeas(noConv.id, NOW)).toEqual([]);
    expect(await gen.generateUxIdeas("inconnu", NOW)).toEqual([]);
  });
});

describe("generateUxIdeas : portée du site", () => {
  it("site limité à un sous-dossier : pages et totaux calculés sur la seule portée", async () => {
    const s = await db.prisma.site.create({
      data: { name: "blog", domain: "exemple.com", scope: "SUBFOLDER", scopeValue: "exemple.com/blog", country: "ci", language: "fr" },
    });
    // Dans la portée : /blog/lent (900 sessions, 0 conversion), /blog/bon (100 sessions, 15 conversions) → taux du site 1,5 %.
    await ga4(s.id, "2026-10-10", "/blog/lent", 900, 0);
    await ga4(s.id, "2026-10-10", "/blog/bon", 100, 15);
    // Hors portée : très gros trafic, très bien converti, dont le piège de préfixe « /blogger ».
    await ga4(s.id, "2026-10-10", "/boutique", 5000, 2000);
    await ga4(s.id, "2026-10-10", "/blogger", 4000, 0);

    const ideas = await gen.generateUxIdeas(s.id, NOW);
    expect(ideas.map((i) => i.subject)).toEqual(["/blog/lent"]);
    expect(parseIdeaRationale(JSON.stringify(ideas[0].rationale))).toMatchObject({
      sessions: 900,
      conversions: 0,
      taux_conversion_site_pct: 1.5,
      part_sessions_site_pct: 90,
    });
  });

  it("site sans restriction : toute la propriété GA4", async () => {
    const s = await addSite("entier");
    await ga4(s.id, "2026-10-10", "/boutique", 1000, 0);
    await ga4(s.id, "2026-10-10", "/blog/bon", 100, 50);
    expect((await gen.generateUxIdeas(s.id, NOW)).map((i) => i.subject)).toEqual(["/boutique"]);
  });
});

describe("generateWritingIdeas", () => {
  it("document pauvre : note basse et sujets manquants ; isolation par site", async () => {
    const a = await addSite("a");
    const b = await addSite("b");
    const d = await addDoc(a.id, { sourceUrl: "/chauffage" });
    await addDoc(b.id, { keyword: "autre", title: "Document de B" });
    await addDoc(null, { keyword: "orphelin", title: "Orphelin" });

    const ideas = await gen.generateWritingIdeas(a.id, NOW);
    const byRule = (r: string) => ideas.filter((i) => i.rule === r);
    expect(byRule("low-content-score")).toHaveLength(1);
    expect(byRule("low-content-score")[0]).toMatchObject({ type: "content", source: "writing", subject: d.id, page: "/chauffage", keyword: "chauffage", priority: "high" });
    expect(byRule("low-content-score")[0].title).toMatch(/^Enrichir le document « Guide du chauffage » \(note de contenu \d+\/100\)$/);
    expect(byRule("missing-topics")).toHaveLength(1);
    expect(byRule("missing-topics")[0]).toMatchObject({ type: "semantic", subject: d.id });
    expect(parseIdeaRationale(JSON.stringify(byRule("missing-topics")[0].rationale)).sujets_manquants).toBe(4);
    expect(ideas.every((i) => !JSON.stringify(i).includes("Document de B") && !JSON.stringify(i).includes("Orphelin"))).toBe(true);
  });

  it("ignore les documents en génération, au contenu vide ou au brief illisible", async () => {
    const a = await addSite("a");
    await addDoc(a.id, { status: "GENERATING" });
    await addDoc(a.id, { keyword: "vide", content: "" });
    await addDoc(a.id, { keyword: "casse", brief: "{pas du json" });
    const ideas = (await gen.generateWritingIdeas(a.id, NOW)).filter((i) => i.rule === "low-content-score" || i.rule === "missing-topics");
    expect(ideas).toEqual([]);
  });

  it("mots-clés suivis sans document : volume, position, priorités, casse des documents", async () => {
    const a = await addSite("a");
    const b = await addSite("b");
    await addDoc(a.id, { keyword: "Plomberie  Lyon", content: "" }); // couvre « plomberie lyon » même vide
    await addKeyword(a.id, "plomberie lyon", { page: "/plomberie" });
    const k1 = await addKeyword(a.id, "chauffe-eau", { page: "/chauffe-eau" });
    await addKeyword(a.id, "robinet", { page: null, tags: JSON.stringify(["Prioritaire"]) });
    await addKeyword(a.id, "siphon", { page: "/siphon" });
    await addKeyword(a.id, "propose", { status: "PROPOSED" });
    await addKeyword(b.id, "mot de b");
    await db.prisma.seoKeywordMetric.create({ data: { query: "chauffe-eau", locationCode: LOCATION, languageCode: LANGUAGE, volume: 1500 } });
    await db.prisma.seoKeywordMetric.create({ data: { query: "siphon", locationCode: LOCATION, languageCode: LANGUAGE, volume: 250 } });
    await db.prisma.seoRankCheck.create({ data: { siteId: a.id, keywordId: k1.id, device: "desktop", locationCode: LOCATION, languageCode: LANGUAGE, weekStart: "2026-10-19", position: 7 } });

    const ideas = (await gen.generateWritingIdeas(a.id, NOW)).filter((i) => i.rule === "tracked-keyword-without-document");
    expect(ideas.map((i) => i.subject)).toEqual(["chauffe-eau", "robinet", "siphon"]);
    const [chauffe, robinet, siphon] = ideas;
    expect(chauffe.priority).toBe("high");
    expect(parseIdeaRationale(JSON.stringify(chauffe.rationale))).toEqual({ mot_cle: "chauffe-eau", page_cible: "/chauffe-eau", volume_mensuel: 1500, position_actuelle: 7 });
    expect(siphon.priority).toBe("medium");
    expect(robinet).toMatchObject({ priority: "high", page: null });
    expect(parseIdeaRationale(JSON.stringify(robinet.rationale)).page_cible).toBe("à créer");
  });

  it("étiquette prioritaire du site : réglage personnalisé, sinon défaut", async () => {
    const custom = await addSite("custom");
    const plain = await addSite("plain");
    await db.prisma.seoSiteAlertSettings.create({ data: { siteId: custom.id, priorityTag: "  Cible " } });
    for (const s of [custom, plain]) {
      await addKeyword(s.id, "avec cible", { page: "/a", tags: JSON.stringify(["cible"]) });
      await addKeyword(s.id, "avec defaut", { page: "/b", tags: JSON.stringify(["Prioritaire"]) });
    }
    const prio = async (id: string) => {
      const ideas = (await gen.generateWritingIdeas(id, NOW)).filter((i) => i.rule === "tracked-keyword-without-document");
      return Object.fromEntries(ideas.map((i) => [i.subject, i.priority]));
    };
    expect(await prio(custom.id)).toEqual({ "avec cible": "high", "avec defaut": "low" });
    expect(await prio(plain.id)).toEqual({ "avec cible": "low", "avec defaut": "high" });
  });

  it("requête suivie dans deux lieux : une seule idée, avec la ligne du lieu du site même si la ville est plus ancienne", async () => {
    const a = await addSite("a");
    await addKeyword(a.id, "agence web", { page: "/ville", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001, createdAt: new Date("2026-01-01T00:00:00Z") });
    const pays = await addKeyword(a.id, "agence web", { page: "/pays", createdAt: new Date("2026-06-01T00:00:00Z") });

    const loaded = await gen.loadTrackedKeywords(a.id);
    expect(loaded.keywords.map((k) => [k.query, k.page])).toEqual([["agence web", "/pays"]]);
    const ideas = (await gen.generateWritingIdeas(a.id, NOW)).filter((i) => i.rule === "tracked-keyword-without-document");
    expect(ideas.map((i) => [i.subject, i.page])).toEqual([["agence web", "/pays"]]);
    expect(pays.placeKey).toBe(0);
  });

  it("site sans donnée ou inconnu : aucune idée", async () => {
    const a = await addSite("vide");
    expect(await gen.generateWritingIdeas(a.id, NOW)).toEqual([]);
    expect(await gen.generateWritingIdeas("inconnu", NOW)).toEqual([]);
  });
});

describe("idées de mots-clés : relevés non mesurés", () => {
  const releve = (siteId: string, keywordId: string, weekStart: string, position: number | null, depthRead: number | null = null) =>
    db.prisma.seoRankCheck.create({
      data: { siteId, keywordId, device: "desktop", locationCode: LOCATION, languageCode: LANGUAGE, weekStart, checkedAt: new Date(`${weekStart}T06:00:00.000Z`), position, depthRead, results: "[]" },
    });
  const idees = async (siteId: string) =>
    (await gen.generateWritingIdeas(siteId, NOW)).filter((i) => i.rule === "tracked-keyword-without-document").map((i) => i.subject);

  it("page tronquée la dernière semaine : la dernière position mesurée reste", async () => {
    const a = await addSite("a");
    const k = await addKeyword(a.id, "chauffe-eau");
    await releve(a.id, k.id, "2026-10-05", 2);
    await releve(a.id, k.id, "2026-10-12", 2);
    await releve(a.id, k.id, "2026-10-19", null, 18);
    expect((await gen.loadTrackedKeywords(a.id)).keywords[0].position).toBe(2);
  });

  it("relevé mais jamais mesuré, ou mesuré il y a plus de 35 jours : aucune idée ; jamais relevé : idée comme avant", async () => {
    const a = await addSite("a");
    const tronque = await addKeyword(a.id, "robinet");
    const ancien = await addKeyword(a.id, "siphon");
    await addKeyword(a.id, "radiateur");
    await releve(a.id, tronque.id, "2026-10-19", null, 18);
    await releve(a.id, ancien.id, "2026-09-07", 4);
    await releve(a.id, ancien.id, "2026-10-19", null, 18);
    expect(await idees(a.id)).toEqual(["radiateur"]);
  });
});
