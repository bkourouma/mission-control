import { describe, expect, it } from "vitest";
import { buildInsights, sortAndCap } from "./assemble";
import {
  auditGapRule,
  brandDropRule,
  ctrDropRule,
  isBrandQuery,
  missingSourcesRule,
  normalizeText,
  pagePath,
  resolveBrandTerms,
  top10ExitRule,
  topNoClickRule,
} from "./rules";
import type { InsightCandidate, InsightLinks, InsightsInput } from "./types";

const links: InsightLinks = {
  queries: "/q",
  pages: "/p",
  searchConsole: "/sc",
  positions: "/pos",
  audit: "/audit",
  settings: "/param",
};
const totals = (clicks: number, impressions: number, position: number) => ({ clicks, impressions, positionSum: position * impressions });

describe("règle 1 : clics de marque", () => {
  it("signale -90 % (412 → 41), critique, lien vers les requêtes", () => {
    const r = brandDropRule({ clicksPrevious: 412, clicksCurrent: 41 }, links)!;
    expect(r.title).toBe("Les recherches sur votre marque ont perdu 90 % de leurs clics (412 → 41)");
    expect(r).toMatchObject({ severity: "critical", figure: "-90 %", href: "/q", id: "brand-clicks-drop" });
  });
  it("gravité warning entre 30 et 50 %, rien en dessous de 30 % ni sous 20 clics de départ", () => {
    expect(brandDropRule({ clicksPrevious: 100, clicksCurrent: 65 }, links)?.severity).toBe("warning");
    expect(brandDropRule({ clicksPrevious: 100, clicksCurrent: 71 }, links)).toBeNull();
    expect(brandDropRule({ clicksPrevious: 19, clicksCurrent: 0 }, links)).toBeNull();
    expect(brandDropRule(null, links)).toBeNull();
  });
});

describe("termes de marque", () => {
  it("lit le JSON, ignore les accents et la casse", () => {
    const terms = resolveBrandTerms('["Immo Topia","ÉCOLE"]', "Autre");
    expect(terms).toEqual(["immo topia", "ecole"]);
    expect(isBrandQuery("avis École Digitale", terms)).toBe(true);
    expect(isBrandQuery("syndic abidjan", terms)).toBe(false);
  });
  it("brandTerms illisible, vide ou null : repli sur le nom du site", () => {
    expect(resolveBrandTerms("{pas du json", "Immo Topia")).toEqual(["immo topia"]);
    expect(resolveBrandTerms("[]", "Clinique Pro")).toEqual(["clinique pro"]);
    expect(resolveBrandTerms(null, "Éco")).toEqual(["eco"]);
    expect(resolveBrandTerms('"texte"', "Site")).toEqual(["site"]);
    expect(normalizeText("Été")).toBe("ete");
  });
});

describe("règle 2 : pages très haut sans clic", () => {
  it("cas ImmoTopia : /en en position 1,5 avec 32 impressions", () => {
    const r = topNoClickRule([{ page: "https://immotopia.cloud/en", clicks: 0, impressions: 32, position: 1.5 }], links)!;
    expect(r.title).toBe("La page /en apparaît en position 1,5 (32 impressions) sans aucun clic");
    expect(r).toMatchObject({ figure: "1 page", href: "/p", severity: "warning" });
    expect(r.action).toMatch(/titre et la description/);
  });
  it("liste les 3 pires, chiffre = nombre de pages", () => {
    const pages = [1, 2, 3, 4].map((n) => ({ page: `https://x.fr/p${n}`, clicks: 0, impressions: 20 + n * 10, position: 2 }));
    const r = topNoClickRule(pages, links)!;
    expect(r.figure).toBe("4 pages");
    expect(r.title).toContain("/p4");
    expect(r.title).not.toContain("/p1 ");
  });
  it("ignore clic, position > 3 ou impressions < 20", () => {
    expect(topNoClickRule([{ page: "https://x.fr/a", clicks: 1, impressions: 50, position: 2 }], links)).toBeNull();
    expect(topNoClickRule([{ page: "https://x.fr/a", clicks: 0, impressions: 50, position: 3.4 }], links)).toBeNull();
    expect(topNoClickRule([{ page: "https://x.fr/a", clicks: 0, impressions: 19, position: 1 }], links)).toBeNull();
    expect(topNoClickRule(null, links)).toBeNull();
  });
  it("chemin de page", () => {
    expect(pagePath("https://x.fr/")).toBe("/");
    expect(pagePath("/déjà")).toBe("/déjà");
  });
});

describe("règle 3 : taux de clic à position stable", () => {
  it("signale -40 % de taux de clic, position stable", () => {
    const r = ctrDropRule({ previous: totals(100, 1000, 5), current: totals(60, 1000, 5.4) }, links)!;
    expect(r.figure).toBe("-40 %");
    expect(r.href).toBe("/sc");
  });
  it("rien si la position bouge d'une place, si le recul est < 25 % ou si < 500 impressions", () => {
    expect(ctrDropRule({ previous: totals(100, 1000, 5), current: totals(60, 1000, 6.2) }, links)).toBeNull();
    expect(ctrDropRule({ previous: totals(100, 1000, 5), current: totals(80, 1000, 5) }, links)).toBeNull();
    expect(ctrDropRule({ previous: totals(10, 100, 5), current: totals(1, 100, 5) }, links)).toBeNull();
    expect(ctrDropRule(null, links)).toBeNull();
  });
});

describe("règle 4 : sorties du top 10", () => {
  it("page passée de 8 à 14, et mot-clé suivi sorti", () => {
    const r = top10ExitRule(
      [{ page: "https://x.fr/guide", previousPosition: 8, position: 14, previousImpressions: 200 }],
      [{ query: "syndic abidjan", previousPosition: 6, position: null }],
      links,
    )!;
    expect(r.figure).toBe("1 page et 1 mot-clé suivi");
    expect(r.title).toContain("/guide");
    expect(r.href).toBe("/p");
  });
  it("mots-clés seuls : lien Positions", () => {
    const r = top10ExitRule(null, [{ query: "a", previousPosition: 3, position: 12 }], links)!;
    expect(r.href).toBe("/pos");
    expect(r.title).toMatch(/n'est plus/);
  });
  it("rien si encore dans le top 10 ou trop peu d'impressions", () => {
    expect(top10ExitRule([{ page: "https://x.fr/a", previousPosition: 8, position: 9, previousImpressions: 500 }], [], links)).toBeNull();
    expect(top10ExitRule([{ page: "https://x.fr/a", previousPosition: 8, position: 20, previousImpressions: 49 }], [{ query: "k", previousPosition: 11, position: null }], links)).toBeNull();
  });
});

describe("règle 5 : optimisation malgré la santé", () => {
  it("santé 100 avec 237 avertissements", () => {
    const r = auditGapRule({ healthScore: 100, optimizationScore: 58, warningCount: 237, errorCount: 0, finishedOn: "2026-12-01" }, links)!;
    expect(r.title).toBe("Santé 100 / 100, mais 237 avertissements restent à traiter (optimisation 58 / 100)");
    expect(r.period).toBe("Dernier audit réussi, le 1er décembre 2026");
    expect(r.href).toBe("/audit");
  });
  it("optimisation basse sans avertissement ; audit ancien sans score d'optimisation", () => {
    expect(auditGapRule({ healthScore: 100, optimizationScore: 60, warningCount: 0, errorCount: 0, finishedOn: null }, links)?.title).toContain("n'est que de 60 / 100");
    expect(auditGapRule({ healthScore: 100, optimizationScore: null, warningCount: 3, errorCount: 0, finishedOn: null }, links)?.title).toBe("Santé 100 / 100, mais 3 avertissements restent à traiter");
  });
  it("rien si santé < 99,5, ou si tout est bon", () => {
    expect(auditGapRule({ healthScore: 80, optimizationScore: 40, warningCount: 50, errorCount: 0, finishedOn: null }, links)).toBeNull();
    expect(auditGapRule({ healthScore: 100, optimizationScore: 90, warningCount: 0, errorCount: 0, finishedOn: null }, links)).toBeNull();
    expect(auditGapRule(null, links)).toBeNull();
  });
});

describe("règle 6 : sources non reliées", () => {
  it("Search Console absente = warning, une seule carte qui liste tout", () => {
    const r = missingSourcesRule({ gsc: false, ga4: false, umami: true }, links)!;
    expect(r.severity).toBe("warning");
    expect(r.title).toContain("Google Search Console et Google Analytics 4");
    expect(r.href).toBe("/param");
  });
  it("Search Console reliée = info ; tout relié = rien", () => {
    expect(missingSourcesRule({ gsc: true, ga4: false, umami: false }, links)?.severity).toBe("info");
    expect(missingSourcesRule({ gsc: true, ga4: true, umami: true }, links)).toBeNull();
  });
});

describe("assemblage", () => {
  const base: InsightsInput = {
    brand: { clicksPrevious: 412, clicksCurrent: 41 },
    topNoClick: [{ page: "https://x.fr/en", clicks: 0, impressions: 32, position: 1.5 }],
    siteTotals: { previous: totals(100, 1000, 5), current: totals(60, 1000, 5) },
    pageExits: [{ page: "https://x.fr/a", previousPosition: 5, position: 15, previousImpressions: 90 }],
    keywordExits: [],
    audit: { healthScore: 100, optimizationScore: 58, warningCount: 237, errorCount: 0, finishedOn: "2026-12-01" },
    sources: { gsc: true, ga4: false, umami: true },
    links,
  };
  it("trie par gravité puis ampleur, 6 au plus", () => {
    const list = buildInsights(base);
    expect(list).toHaveLength(6);
    expect(list[0].id).toBe("brand-clicks-drop");
    expect(list[5].id).toBe("sources-missing");
    expect(list.every((i) => !("magnitude" in i))).toBe(true);
  });
  it("moins de 3 : on affiche ce qu'il y a ; aucun : liste vide", () => {
    expect(buildInsights({ ...base, brand: null, topNoClick: null, siteTotals: null, pageExits: null, audit: null })).toHaveLength(1);
    expect(buildInsights({ ...base, brand: null, topNoClick: null, siteTotals: null, pageExits: null, audit: null, sources: { gsc: true, ga4: true, umami: true } })).toEqual([]);
  });
  it("coupe à 6 même avec plus de candidats", () => {
    const c = (n: number): InsightCandidate => ({ id: `r${n}`, severity: "warning", title: "", figure: "", period: "", action: "", href: "", hrefLabel: "", magnitude: n });
    const out = sortAndCap([1, 2, 3, 4, 5, 6, 7, 8].map(c));
    expect(out.map((i) => i.id)).toEqual(["r8", "r7", "r6", "r5", "r4", "r3"]);
  });
});

describe("top10ExitRule : exemples et appareil", () => {
  it("dit combien d'autres ne sont pas cités, et sur quel appareil", () => {
    const k = (query: string) => ({ query, previousPosition: 8, position: 11, device: "desktop" as const });
    const title = top10ExitRule(null, ["a", "b", "c", "d", "e"].map(k), links)!.title;
    expect(title).toContain("sur ordinateur)");
    expect(title).toMatch(/et 2 autres$/);
    expect(top10ExitRule(null, [{ ...k("a"), device: "mobile" }], links)!.title).toMatch(/sur mobile\)$/);
  });
});
