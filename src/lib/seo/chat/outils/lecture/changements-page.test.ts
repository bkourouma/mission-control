import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { annotationsProches, cheminNormalise, lireChangementsPageClassee, pageAffichee, placesGagnees } from "./changements-page";
import { creerBaseTest, donneesDe, echecDe, lancerComplet, type BaseTest } from "./test-utils";

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

interface AnnotationSortie {
  date: string;
  libelle: string | null;
  pr?: number;
  depot?: string;
  pageTouchee: string;
}
interface ElementSortie {
  motCleId: string;
  motCle: string;
  appareil: string;
  codeLieu: number;
  lieu: string | null;
  date: string;
  pageAvant: string | null;
  pageApres: string | null;
  positionAvant: number | null;
  positionApres: number | null;
  placesGagnees: number | null;
  annotationsProches: AnnotationSortie[];
}
interface Sortie {
  site: { id: string };
  periode: { depuis: string; jusqua: string };
  total: number;
  parAppareil: { desktop: number; mobile: number };
  changements: { total: number; affiches: number; tronque: boolean; elements: ElementSortie[] };
  note: string;
  sortieReduite?: true;
}

describe("aides pures", () => {
  it("normalise les chemins (sans domaine, sans slash final, sans paramètres)", () => {
    expect(cheminNormalise("https://www.a.test/tarifs/")).toBe("/tarifs");
    expect(cheminNormalise("https://a.test/tarifs?x=1#y")).toBe("/tarifs");
    expect(cheminNormalise("/tarifs/")).toBe("/tarifs");
    expect(cheminNormalise("https://a.test")).toBe("/");
    expect(cheminNormalise("tarifs")).toBeNull();
    expect(cheminNormalise(null)).toBeNull();
    expect(cheminNormalise("")).toBeNull();
  });
  it("affiche le chemin pour le domaine du site, l'adresse complète pour un autre domaine", () => {
    expect(pageAffichee("https://www.a.test/x?y=1", "a.test", 100)).toBe("/x?y=1");
    expect(pageAffichee("https://autre.test/x", "a.test", 100)).toBe("https://autre.test/x");
    expect(pageAffichee(null, "a.test", 100)).toBeNull();
  });
  it("ne calcule pas de places gagnées quand une position est inconnue", () => {
    expect(placesGagnees(10, 4)).toBe(6);
    expect(placesGagnees(4, 10)).toBe(-6);
    expect(placesGagnees(null, 4)).toBeNull();
    expect(placesGagnees(4, null)).toBeNull();
  });
});

describe("lire_changements_page_classee (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let motA: string;
  let motSansChangement: string;
  let motB: string;

  async function motCle(siteId: string, query: string, extra: { locationCode?: number; locationLabel?: string } = {}): Promise<string> {
    const k = await base.prisma.seoKeyword.create({
      data: { siteId, seoSiteId: siteId, siteDomain: "x.test", query, status: "TRACKED", reason: SECRET, locationCode: extra.locationCode ?? null, locationLabel: extra.locationLabel ?? null, placeKey: extra.locationCode ?? 0 },
    });
    return k.id;
  }
  async function changement(siteId: string, motCleId: string, o: { appareil?: string; codeLieu?: number; date: string; avant: string; apres: string; pa?: number | null; pp?: number | null }) {
    await base.prisma.rankedPageChange.create({
      data: { siteId, motCleId, appareil: o.appareil ?? "mobile", codeLieu: o.codeLieu ?? 2384, date: o.date, pageAvant: o.avant, pageApres: o.apres, positionAvant: o.pa === undefined ? 8 : o.pa, positionApres: o.pp === undefined ? 5 : o.pp },
    });
  }
  async function annotation(siteId: string | null, o: { date: string; ref: string | null; label?: string; type?: string; detail?: string | null }) {
    await base.prisma.seoChartAnnotation.create({
      data: { siteId, date: o.date, type: o.type ?? "deploy", label: o.label ?? "PR", source: "autopilot", ref: o.ref, detail: o.detail === undefined ? null : o.detail },
    });
  }
  const detail = (pages: string[], probables: string[] = [], pr = 12) =>
    JSON.stringify({ pr, depot: "org/repo", mergedAt: "2026-12-01T10:00:00.000Z", commit: "abc", pages, pagesProbables: probables, fichiers: [`src/${SECRET}`], nombreFichiers: 1, origine: "FUSION" });
  const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, motCle: null, depuis: null, limite: null, ...surcharge });

  beforeAll(async () => {
    base = await creerBaseTest("changements-page");
    siteA = (await base.prisma.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    siteB = (await base.prisma.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    motA = await motCle(siteA, "assurance auto", { locationCode: 2384, locationLabel: "Côte d'Ivoire" });
    motSansChangement = await motCle(siteA, "assurance vie");
    motB = await motCle(siteB, "autre site");
    // Relevés réels de « assurance vie » : sans URL puis une URL (passage non classé → URL) : AUCUN changement n'existe.
    await base.prisma.seoRankCheck.create({ data: { siteId: siteA, keywordId: motSansChangement, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-12-01", position: null, url: null, results: `[[1,"x.test","${SECRET}"]]` } });
    await base.prisma.seoRankCheck.create({ data: { siteId: siteA, keywordId: motSansChangement, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-12-07", position: 9, url: "https://alpha.test/vie", results: "[]" } });

    // Changements de A (date d'horloge de test : 2026-12-12).
    await changement(siteA, motA, { date: "2026-12-07", avant: "https://alpha.test/ancienne", apres: "https://alpha.test/nouvelle", pa: 8, pp: 5 });
    await changement(siteA, motA, { appareil: "desktop", date: "2026-12-07", avant: "https://alpha.test/ancienne/", apres: "https://alpha.test/nouvelle", pa: null, pp: 12 });
    await changement(siteA, motA, { date: "2026-11-23", avant: "https://alpha.test/premiere", apres: "https://alpha.test/ancienne", pa: 3, pp: 9 });
    await changement(siteA, motA, { date: "2026-08-03", avant: "https://alpha.test/a", apres: "https://alpha.test/b", pa: 3, pp: 9 });
    await changement(siteB, motB, { date: "2026-12-07", avant: "https://beta.test/x", apres: "https://beta.test/y" });

    // Mises en ligne de A autour du 07/12 (fenêtre : 30/11 à 13/12).
    await annotation(siteA, { date: "2026-12-04", ref: "pr:org/repo#12", label: "PR n°12 : refonte de la page", detail: detail(["https://alpha.test/nouvelle"]) });
    await annotation(siteA, { date: "2026-12-09", ref: "pr:org/repo#13", label: "PR n°13 : probable", detail: detail([], ["/ancienne"], 13) });
    await annotation(siteA, { date: "2026-12-05", ref: "pr:org/repo#14", label: "PR n°14 : autre page", detail: detail(["https://alpha.test/sans-rapport"], ["/contact"], 14) });
    await annotation(siteA, { date: "2026-12-06", ref: "pr:org/repo#15", label: "PR n°15 : detail cassé", detail: "{{ pas du json" });
    await annotation(siteA, { date: "2026-12-06", ref: "pr:org/repo#16", label: "PR n°16 : sans detail", detail: null });
    await annotation(siteA, { date: "2026-11-20", ref: "pr:org/repo#17", label: "PR n°17 : trop ancienne", detail: detail(["https://alpha.test/nouvelle"], [], 17) });
    await annotation(siteA, { date: "2026-12-06", ref: null, type: "deploy", label: "Mise en ligne manuelle", detail: detail(["https://alpha.test/nouvelle"], [], 18) });
    await annotation(siteA, { date: "2026-12-06", ref: "auto:deploiement:x", label: "Mise en ligne vérifiée", detail: detail(["https://alpha.test/nouvelle"], [], 19) });
    await annotation(siteA, { date: "2026-12-06", ref: "pr:org/repo#20", type: "content", label: "Contenu, pas une mise en ligne", detail: detail(["https://alpha.test/nouvelle"], [], 20) });
    // Autre site et annotation globale : jamais rapprochées d'un changement de A.
    await annotation(siteB, { date: "2026-12-05", ref: "pr:org/repo#21", label: "PR n°21 : site B", detail: detail(["https://alpha.test/nouvelle"], [], 21) });
    await annotation(null, { date: "2026-12-05", ref: "pr:org/repo#22", label: "PR n°22 : globale", detail: detail(["https://alpha.test/nouvelle"], [], 22) });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  it("liste les changements récents (28 jours par défaut), plus récents d'abord, avec positions et places gagnées", async () => {
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees(), base.contexte());
    expect(d.total).toBe(3);
    expect(d.parAppareil).toEqual({ desktop: 1, mobile: 2 });
    expect(d.periode).toEqual({ depuis: "2026-11-14", jusqua: "2026-12-12" });
    const noms = d.changements.elements.map((c) => `${c.date}|${c.appareil}`);
    expect(noms).toEqual(["2026-12-07|desktop", "2026-12-07|mobile", "2026-11-23|mobile"]);
    expect(d.changements.elements[1]).toMatchObject({
      motCleId: motA,
      motCle: "assurance auto",
      codeLieu: 2384,
      lieu: "Côte d'Ivoire",
      pageAvant: "/ancienne",
      pageApres: "/nouvelle",
      positionAvant: 8,
      positionApres: 5,
      placesGagnees: 3,
    });
    // Position inconnue (hors top 100) : rien n'est calculé.
    expect(d.changements.elements[0]).toMatchObject({ positionAvant: null, positionApres: 12, placesGagnees: null });
    expect(d.changements.elements[2]).toMatchObject({ placesGagnees: -6 });
    expect(d.note).toContain("JAMAIS une preuve de cause");
  });

  it("depuis élargit la période ; un changement hors période n'apparaît pas ; borné à 365 jours", async () => {
    const large = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ depuis: "2026-01-01" }), base.contexte());
    expect(large.total).toBe(4);
    const tropAncien = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ depuis: "2000-01-01" }), base.contexte());
    expect(tropAncien.periode.depuis).toBe("2025-12-12");
    const recent = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ depuis: "2026-12-08" }), base.contexte());
    expect(recent.total).toBe(0);
    expect(recent.changements.elements).toEqual([]);
    expect((await echecDe(lireChangementsPageClassee, entrees({ depuis: "2026-02-30" }), base.contexte())).code).toBe("ENTREES_INVALIDES");
  });

  it("rapproche seulement les mises en ligne de PR du site, dans la fenêtre et qui touchent la page", async () => {
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees(), base.contexte());
    const mobile = d.changements.elements.find((c) => c.date === "2026-12-07" && c.appareil === "mobile");
    // PR n°12 (4/12, page « nouvelle », pagesApres) à 3 jours, PR n°13 (9/12, page probable « ancienne » = page avant) à 2 jours : les plus proches d'abord.
    expect(mobile?.annotationsProches.map((a) => [a.date, a.pr, a.depot, a.pageTouchee])).toEqual([
      ["2026-12-09", 13, "org/repo", "/ancienne"],
      ["2026-12-04", 12, "org/repo", "/nouvelle"],
    ]);
    expect(mobile?.annotationsProches[1]?.libelle).toBe("PR n°12 : refonte de la page");
    // Écartées : page non liée (#14), detail cassé (#15), sans detail (#16), trop ancienne (#17), sans ref PR, ref non PR, type content, autre site, annotation globale.
    const autres = JSON.stringify(d).match(/PR n°(1[4-9]|2\d)/g);
    expect(autres).toBeNull();
    expect(JSON.stringify(d)).not.toContain("Mise en ligne manuelle");
    expect(JSON.stringify(d)).not.toContain("Mise en ligne vérifiée");
    // Changement de la semaine du 23/11 : aucune mise en ligne dans [16/11 ; 29/11] qui touche ses pages sauf la #17 (20/11, page « nouvelle » : non liée à ses pages).
    const ancien = d.changements.elements.find((c) => c.date === "2026-11-23");
    expect(ancien?.annotationsProches).toEqual([]);
  });

  it("au plus 3 mises en ligne par changement, les plus proches en date", async () => {
    const site = (await base.prisma.site.create({ data: { name: "Trois", domain: "trois.test", scopeValue: "trois.test" } })).id;
    const id = await motCle(site, "trois");
    await changement(site, id, { date: "2026-12-07", avant: "https://trois.test/a", apres: "https://trois.test/b" });
    const jours = ["2026-11-30", "2026-12-03", "2026-12-06", "2026-12-08", "2026-12-13"];
    for (const [i, date] of jours.entries()) await annotation(site, { date, ref: `pr:o/r#${i + 1}`, label: `PR ${i + 1}`, detail: detail(["https://trois.test/b"], [], i + 1) });
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ siteId: site }), base.contexte());
    expect(d.changements.elements[0]?.annotationsProches.map((a) => a.date)).toEqual(["2026-12-06", "2026-12-08", "2026-12-03"]);
  });

  it("l'aide annotationsProches fait une seule requête d'annotations pour tous les changements", async () => {
    const ctx = base.contexte();
    let appels = 0;
    const proxy = new Proxy(ctx.prisma.seoChartAnnotation, {
      get(cible, prop, receveur) {
        if (prop === "findMany") return (...args: Parameters<typeof cible.findMany>) => ((appels += 1), cible.findMany(...args));
        return Reflect.get(cible, prop, receveur) as unknown;
      },
    });
    const prismaEspion = new Proxy(ctx.prisma, { get: (c, p, r) => (p === "seoChartAnnotation" ? proxy : (Reflect.get(c, p, r) as unknown)) });
    const resultat = await annotationsProches(prismaEspion, siteA, [
      { date: "2026-12-07", pageAvant: "https://alpha.test/ancienne", pageApres: "https://alpha.test/nouvelle" },
      { date: "2026-11-23", pageAvant: "https://alpha.test/premiere", pageApres: "https://alpha.test/ancienne" },
      { date: "date-invalide", pageAvant: "x", pageApres: "y" },
    ]);
    expect(appels).toBe(1);
    expect(resultat).toHaveLength(3);
    expect(resultat[0]?.length).toBe(2);
    expect(resultat[2]).toEqual([]);
    expect(await annotationsProches(prismaEspion, siteA, [])).toEqual([]);
  });

  it("filtre par texte exact (insensible à la casse), refuse un texte inconnu ou d'un autre site", async () => {
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ motCle: "  Assurance   AUTO " }), base.contexte());
    expect(d.total).toBe(3);
    expect((await echecDe(lireChangementsPageClassee, entrees({ motCle: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    expect((await echecDe(lireChangementsPageClassee, entrees({ motCle: "autre site" }), base.contexte())).code).toBe("INTROUVABLE");
  });

  it("pas de faux changement : un mot-clé qui passe de non classé à une URL n'en a aucun", async () => {
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ motCle: "assurance vie" }), base.contexte());
    expect(d.total).toBe(0);
    expect(d.changements).toMatchObject({ total: 0, affiches: 0, tronque: false, elements: [] });
    expect(await base.prisma.rankedPageChange.count({ where: { motCleId: motSansChangement } })).toBe(0);
  });

  it("portée par site : l'autre site n'apparaît pas, site inconnu refusé, conversation rattachée à un autre site refusée", async () => {
    const a = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ depuis: "2026-01-01" }), base.contexte());
    expect(a.changements.elements.every((c) => c.motCleId === motA)).toBe(true);
    const b = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ siteId: siteB }), base.contexte());
    expect(b.changements.elements.map((c) => [c.motCle, c.pageApres])).toEqual([["autre site", "/y"]]);
    expect((await echecDe(lireChangementsPageClassee, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    const refus = await lancerComplet(lireChangementsPageClassee, entrees({ siteId: siteA }), base.contexte({ siteId: siteB }));
    expect(refus.ok).toBe(false);
    if (!refus.ok) expect(refus.code).toBe("NON_AUTORISE");
  });

  it("borne la limite : 0 et 26 sont refusés, 1 est appliquée", async () => {
    expect(lireChangementsPageClassee.schema.safeParse(entrees({ limite: 0 })).success).toBe(false);
    expect(lireChangementsPageClassee.schema.safeParse(entrees({ limite: 26 })).success).toBe(false);
    expect(lireChangementsPageClassee.schema.safeParse(entrees({ limite: 25 })).success).toBe(true);
    expect(lireChangementsPageClassee.schema.safeParse(entrees({ depuis: "hier" })).success).toBe(false);
    expect(lireChangementsPageClassee.schema.safeParse({ motCle: null, depuis: null, limite: null }).success).toBe(false); // siteId obligatoire
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ limite: 1 }), base.contexte());
    expect(d.changements).toMatchObject({ total: 3, affiches: 1, tronque: true });
    expect(d.total).toBe(3);
  });

  it("la sortie reste valide et sous 12 000 caractères avec des textes démesurés, sans secret", async () => {
    const site = (await base.prisma.site.create({ data: { name: "Enorme", domain: "enorme.test", scopeValue: "enorme.test" } })).id;
    for (let i = 0; i < 25; i += 1) {
      const id = await motCle(site, `mot ${i} ${"très long ".repeat(60)}`);
      const longue = (n: string) => `https://enorme.test/${"segment-long/".repeat(60)}${n}?${"q=1&".repeat(50)}`;
      await changement(site, id, { date: "2026-12-07", avant: longue("a"), apres: longue("b") });
      for (let j = 0; j < 4; j += 1) {
        await annotation(site, { date: `2026-12-0${3 + j}`, ref: `pr:${"depot-long".repeat(30)}#${i * 10 + j}`, label: `PR ${"libellé démesuré ".repeat(40)} ${SECRET}`, detail: detail([longue("b")], [], i * 10 + j) });
      }
    }
    const r = await lancerComplet(lireChangementsPageClassee, entrees({ siteId: site, limite: 25 }), base.contexte());
    expect(r.ok).toBe(true);
    expect(r.texteModele.length).toBeLessThan(12_000);
    expect(r.texteModele).not.toContain(SECRET);
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ siteId: site, limite: 25 }), base.contexte());
    expect(JSON.stringify(d).length).toBeLessThanOrEqual(12_000);
    expect(() => JSON.parse(JSON.stringify(d))).not.toThrow();
    expect(d.sortieReduite).toBe(true);
    expect(d.total).toBe(25);
    expect(d.changements.elements.length).toBeGreaterThan(0);
    expect(d.changements.tronque).toBe(d.changements.elements.length < 25);
  }, 60_000);

  it("ne fuit aucun secret de la base (champs non exposés)", async () => {
    const d = await donneesDe<Sortie>(lireChangementsPageClassee, entrees({ depuis: "2026-01-01" }), base.contexte());
    const texte = JSON.stringify(d);
    expect(texte).not.toContain(SECRET);
    expect(texte).not.toContain("fichiers");
  });
});
