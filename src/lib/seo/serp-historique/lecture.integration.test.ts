import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Lecture du top 10 d'un mot-clé contre une VRAIE base SQLite temporaire (migrations réelles). Aucun réseau. */

let dir: string;
let db: typeof import("@/lib/db");
let lec: typeof import("./lecture");

const NOW = new Date("2026-11-12T10:00:00Z"); // jeudi ; lundi de la semaine : 2026-11-09
const LIEU = 2384;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-lecture-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  lec = await import("./lecture");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.serpCheck.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoSerpTop10Settings.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.siteCompetitor.deleteMany();
  await p.site.deleteMany();
});

const jours = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

async function seed() {
  await db.prisma.site.create({ data: { id: "s1", name: "S1", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  await db.prisma.site.create({ data: { id: "s2", name: "S2", domain: "autre.com", scopeValue: "autre.com", country: "ci", language: "fr" } });
  await db.prisma.seoKeyword.create({ data: { id: "k1", siteId: "s1", seoSiteId: "s1", siteDomain: "exemple.com", query: "audit seo", status: "TRACKED", locationCode: LIEU, locationLabel: "Côte d'Ivoire" } });
}

const serpResults = (domaines: string[]) =>
  JSON.stringify(domaines.map((d, i) => ({ position: i + 1, domain: d, url: `https://${d}/`, title: `Titre ${d}`, snippet: `Extrait ${d}`, rangAbsolu: i + 1 })));

function addSerp(over: { checkedAt: Date; appareil?: string; codeLieu?: number; domaines?: string[]; results?: string; blocs?: string; ownPosition?: number | null }) {
  return db.prisma.serpCheck.create({
    data: {
      keywordId: "k1",
      country: "ci",
      checkedAt: over.checkedAt,
      appareil: over.appareil ?? "desktop",
      codeLieu: over.codeLieu ?? LIEU,
      siteId: "s1",
      ownPosition: over.ownPosition === undefined ? 3 : over.ownPosition,
      ownUrl: "https://exemple.com/a",
      results: over.results ?? serpResults(over.domaines ?? ["a.com", "b.com", "exemple.com"]),
      blocs: over.blocs ?? JSON.stringify([{ type: "people_also_ask", rang: 2, domaines: ["q.com"] }]),
    },
  });
}

function addRang(over: { checkedAt: Date; device?: string; locationCode?: number; domaines?: string[]; source?: string; features?: string; results?: string; position?: number | null }) {
  const d = over.checkedAt;
  const dow = (d.getUTCDay() + 6) % 7;
  const lundi = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow)).toISOString().slice(0, 10);
  return db.prisma.seoRankCheck.create({
    data: {
      siteId: "s1",
      keywordId: "k1",
      device: over.device ?? "desktop",
      locationCode: over.locationCode ?? LIEU,
      languageCode: "fr",
      weekStart: lundi,
      checkedAt: d,
      position: over.position === undefined ? 5 : over.position,
      url: "https://exemple.com/b",
      features: over.features ?? JSON.stringify(["people_also_ask"]),
      featureHolders: JSON.stringify({ people_also_ask: ["q.com"] }),
      source: over.source ?? "dataforseo",
      results: over.results ?? JSON.stringify((over.domaines ?? ["a.com", "c.com"]).map((x, i) => [i + 1, x, `https://${x}/`])),
    },
  });
}

const lire = (extra: Partial<Parameters<typeof lec.lireTop10MotCle>[0]> = {}) =>
  lec.lireTop10MotCle({ siteId: "s1", motCleId: "k1", prisma: db.prisma, now: NOW, ...extra });

describe("lireTop10MotCle", () => {
  it("relevé complet récent + historique réduit plus ancien (SeoRankCheck seul)", async () => {
    await seed();
    await addSerp({ checkedAt: jours(1) });
    await addRang({ checkedAt: jours(15) });
    const l = (await lire())!;
    expect(l.releves.map((r) => r.detail)).toEqual(["complet", "reduit"]);
    expect(l.releves[0]!.top10[0]).toMatchObject({ domaine: "a.com", titre: "Titre a.com", extrait: "Extrait a.com" });
    expect(l.releves[0]!.positionSite).toBe(3);
    expect(l.releves[1]!.top10[0]).toMatchObject({ domaine: "a.com", titre: null, extrait: null });
    expect(l.releves[1]!.blocs).toEqual([{ type: "people_also_ask", rang: null, domaines: ["q.com"] }]);
    expect(l.releves[1]!.positionSite).toBe(5);
    expect(l.donneesPartielles).toBe(true);
    expect(l.motCle).toEqual({ id: "k1", requete: "audit seo", codeLieu: LIEU, libelleLieu: "Côte d'Ivoire" });
  });

  it("un SeoRankCheck couvert par un relevé complet de la même semaine, appareil et lieu n'est pas doublé", async () => {
    await seed();
    await addSerp({ checkedAt: jours(1) });
    await addRang({ checkedAt: jours(2) }); // même semaine (lundi 09/11), même appareil et lieu
    await addRang({ checkedAt: jours(2), device: "mobile" }); // autre appareil : gardé
    const l = (await lire())!;
    expect(l.releves.map((r) => `${r.appareil}:${r.detail}`).sort()).toEqual(["desktop:complet", "mobile:reduit"]);
  });

  it("mot-clé d'un autre site, mot-clé ou site inconnu : null", async () => {
    await seed();
    expect(await lire({ siteId: "s2" })).toBeNull();
    expect(await lire({ motCleId: "inconnu" })).toBeNull();
    expect(await lire({ siteId: "inconnu" })).toBeNull();
  });

  it("filtre d'appareil", async () => {
    await seed();
    await addSerp({ checkedAt: jours(1), appareil: "desktop" });
    await addSerp({ checkedAt: jours(1), appareil: "mobile" });
    await addRang({ checkedAt: jours(20), device: "mobile" });
    expect((await lire())!.releves).toHaveLength(3);
    const m = (await lire({ appareil: "mobile" }))!;
    expect(m.releves).toHaveLength(2);
    expect(m.releves.every((r) => r.appareil === "mobile")).toBe(true);
    // appareil invalide : ignoré, aucune exception
    expect((await lire({ appareil: "tablette" as never }))!.releves).toHaveLength(3);
  });

  it("ligne héritée Serper (codeLieu 0) : « reduit », masquée si un SeoRankCheck desktop existe la même semaine", async () => {
    await seed();
    await addSerp({ checkedAt: jours(30), codeLieu: 0, results: JSON.stringify([{ position: 1, domain: "old.com", url: "https://old.com/", title: "Ancien" }]), blocs: "[]" });
    let l = (await lire({ semaines: 8 }))!;
    expect(l.releves).toHaveLength(1);
    expect(l.releves[0]).toMatchObject({ detail: "reduit", appareil: "desktop", codeLieu: 0 });
    expect(l.releves[0]!.top10[0]).toMatchObject({ domaine: "old.com", extrait: null });
    expect(l.releves[0]!.blocs).toEqual([]);
    await addRang({ checkedAt: jours(29) }); // même semaine que J-30 (lundi 12/10 ; J-30 = 13/10, J-29 = 14/10)
    l = (await lire())!;
    expect(l.releves).toHaveLength(1);
    expect(l.releves[0]!.top10[0]!.domaine).toBe("a.com");
    // un SeoRankCheck mobile ne masque pas la ligne héritée
    await db.prisma.seoRankCheck.deleteMany();
    await addRang({ checkedAt: jours(29), device: "mobile" });
    expect((await lire())!.releves).toHaveLength(2);
  });

  it("bornes de `semaines` : 0, 100, NaN", async () => {
    await seed();
    await addSerp({ checkedAt: jours(3) });
    await addSerp({ checkedAt: jours(10) });
    await addSerp({ checkedAt: jours(100) });
    await addSerp({ checkedAt: jours(200) });
    const l0 = (await lire({ semaines: 0 }))!;
    expect(l0.semaines).toBe(1);
    expect(l0.releves).toHaveLength(1);
    const l100 = (await lire({ semaines: 100 }))!;
    expect(l100.semaines).toBe(26);
    expect(l100.releves).toHaveLength(3); // 182 jours : J-200 exclu
    const lNaN = (await lire({ semaines: Number.NaN }))!;
    expect(lNaN.semaines).toBe(8);
    expect(lNaN.releves).toHaveLength(2);
    expect((await lire({ semaines: 2.9 }))!.semaines).toBe(2);
  });

  it("JSON corrompu : la ligne est servie avec top 10 et blocs vides", async () => {
    await seed();
    await addSerp({ checkedAt: jours(1), results: "{pas du json", blocs: "<<<" });
    await addRang({ checkedAt: jours(20), results: "oups", features: "x" });
    const l = (await lire())!;
    expect(l.releves).toHaveLength(2);
    for (const r of l.releves) {
      expect(r.top10).toEqual([]);
      expect(r.blocs).toEqual([]);
    }
  });

  it("domaines du site, concurrents et réglage", async () => {
    await seed();
    await db.prisma.siteCompetitor.createMany({ data: [{ siteId: "s1", domain: "Rival.com" }, { siteId: "s1", domain: "www.autre-rival.com" }, { siteId: "s2", domain: "pasmoi.com" }] });
    let l = (await lire())!;
    expect(l.domaineSite).toBe("exemple.com");
    expect(l.domainesSite).toContain("exemple.com");
    expect([...l.concurrents].sort()).toEqual(["autre-rival.com", "rival.com"]);
    expect(l.reglage).toBe("tous");
    await db.prisma.seoSerpTop10Settings.create({ data: { siteId: "s1", mode: "prioritaires_et_chutes" } });
    l = (await lire())!;
    expect(l.reglage).toBe("prioritaires_et_chutes");
    expect(l.releves).toEqual([]);
    expect(l.donneesPartielles).toBe(false);
  });

  it("ordre du plus récent au plus ancien et plafond de 60 relevés", async () => {
    await seed();
    await db.prisma.serpCheck.createMany({
      data: Array.from({ length: 70 }, (_, i) => ({
        keywordId: "k1", country: "ci", checkedAt: new Date(NOW.getTime() - (i + 1) * 3_600_000), appareil: "desktop", codeLieu: LIEU, siteId: "s1", ownPosition: i + 1, results: serpResults(["a.com"]), blocs: "[]",
      })),
    });
    const l = (await lire())!;
    expect(l.releves).toHaveLength(60);
    expect(l.releves[0]!.positionSite).toBe(1);
    expect(l.releves[59]!.positionSite).toBe(60);
    const dates = l.releves.map((r) => r.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it("comparerAvecPrecedent : relevé complet contre relevé réduit (comparaison partielle), null sans précédent", async () => {
    await seed();
    await addSerp({ checkedAt: jours(1), domaines: ["a.com", "b.com", "exemple.com"] });
    await addRang({ checkedAt: jours(15), domaines: ["a.com", "c.com"] });
    const l = (await lire())!;
    const c = lec.comparerAvecPrecedent(l, 0)!;
    expect(c).not.toBeNull();
    expect(c.comparaisonPartielle).toBe(true);
    expect(lec.comparerAvecPrecedent(l, 1)).toBeNull(); // le plus ancien
    expect(lec.comparerAvecPrecedent(l, 9)).toBeNull(); // index invalide
  });
});
