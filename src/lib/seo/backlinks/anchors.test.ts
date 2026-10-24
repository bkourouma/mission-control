import { describe, expect, it } from "vitest";
import { anchorDistribution, buildAnchorContext, classifyAnchor, topAnchors } from "./anchors";
import { ANCHOR_CATEGORIES, type AnchorItem } from "./types";

const ctx = buildAnchorContext({ name: "Alliance Consultants", domain: "allianceconsultants.net" }, [
  "Audit SEO",
  "audit seo",
  "Cabinet de conseil Abidjan",
  "x",
  "Résidence étudiante",
]);

const item = (anchor: string, backlinks: number | null, referringDomains: number | null = 1): AnchorItem => ({
  anchor,
  backlinks,
  referringDomains,
  firstSeen: null,
  rank: null,
  spamScore: null,
});

describe("buildAnchorContext", () => {
  it("termes de marque sans accent, dédoublonnés", () => {
    expect(ctx.domain).toBe("allianceconsultants.net");
    expect(ctx.brandTerms).toEqual(["alliance consultants", "allianceconsultants"]);
  });
  it("nom avec tirets et accents", () => {
    const c = buildAnchorContext({ name: "Éco-École Digitale", domain: "www.ecole-digitale.ci" }, []);
    expect(c.brandTerms).toEqual(["eco-ecole digitale", "ecoecoledigitale", "ecole-digitale", "ecoledigitale"]);
    expect(c.domain).toBe("ecole-digitale.ci");
  });
  it("écarte les termes de moins de 3 caractères", () => {
    expect(buildAnchorContext({ name: "AB", domain: "ab.io" }, []).brandTerms).toEqual([]);
  });
  it("mots-clés normalisés, dédoublonnés, ≥ 2 caractères, 200 au plus", () => {
    expect(ctx.keywords).toEqual(["audit seo", "cabinet de conseil abidjan", "residence etudiante"]);
    const many = Array.from({ length: 300 }, (_, i) => `mot cle ${i}`);
    expect(buildAnchorContext({ name: "Site", domain: "site.com" }, many).keywords).toHaveLength(200);
  });
});

describe("classifyAnchor", () => {
  it("vide => other", () => {
    expect(classifyAnchor(null, ctx)).toBe("other");
    expect(classifyAnchor(undefined, ctx)).toBe("other");
    expect(classifyAnchor("   ", ctx)).toBe("other");
  });
  it("adresse nue, y compris avec la marque dans l'URL", () => {
    expect(classifyAnchor("https://allianceconsultants.net/audit", ctx)).toBe("naked");
    expect(classifyAnchor("http://exemple.com", ctx)).toBe("naked");
    expect(classifyAnchor("www.exemple.com", ctx)).toBe("naked");
    expect(classifyAnchor("exemple.com", ctx)).toBe("naked");
    expect(classifyAnchor("exemple.com/page?x=1", ctx)).toBe("naked");
    expect(classifyAnchor("allianceconsultants.net", ctx)).toBe("naked");
  });
  it("un texte avec un point n'est pas une adresse", () => {
    expect(classifyAnchor("Voir cet article. Merci", ctx)).not.toBe("naked");
    expect(classifyAnchor("e.g", ctx)).not.toBe("naked");
  });
  it("marque : insensible à la casse et aux accents", () => {
    expect(classifyAnchor("Alliance Consultants", ctx)).toBe("brand");
    expect(classifyAnchor("ALLIANCE CONSULTANTS Abidjan", ctx)).toBe("brand");
    expect(classifyAnchor("allianceconsultants", ctx)).toBe("brand");
    expect(classifyAnchor("Alliance-Consultants", ctx)).toBe("brand");
    const eco = buildAnchorContext({ name: "École Digitale", domain: "ecoledigitale.ci" }, []);
    expect(classifyAnchor("ÉCOLE DIGITALE", eco)).toBe("brand");
    expect(classifyAnchor("ecole digitale", eco)).toBe("brand");
  });
  it("générique, y compris multi-mots et mots vides", () => {
    for (const a of ["cliquez ici", "Cliquer ICI", "en savoir plus", "Lire la suite", "plus d'infos", "site web", "Cette page", "click here", "Read more", "learn more", "Visit website", "ici", "Découvrir", "Télécharger"]) {
      expect(classifyAnchor(a, ctx), a).toBe("generic");
    }
    expect(classifyAnchor("En savoir plus !", ctx)).toBe("generic");
  });
  it("générique ne couvre pas un texte qui contient autre chose", () => {
    expect(classifyAnchor("lire la suite sur le marché immobilier", ctx)).toBe("other");
  });
  it("mot-clé : mot entier, ou ancre de ≥ 2 mots contenue dans un mot-clé", () => {
    expect(classifyAnchor("Notre AUDIT SEO complet", ctx)).toBe("keyword");
    expect(classifyAnchor("residence etudiante", ctx)).toBe("keyword");
    expect(classifyAnchor("Résidence Étudiante", ctx)).toBe("keyword");
    expect(classifyAnchor("cabinet de conseil", ctx)).toBe("keyword");
    expect(classifyAnchor("conseil", ctx)).toBe("other");
    expect(classifyAnchor("audits seo", ctx)).toBe("other");
  });
  it("autre", () => {
    expect(classifyAnchor("Blog immobilier", ctx)).toBe("other");
  });
});

describe("anchorDistribution", () => {
  it("toujours les 5 catégories dans l'ordre, pondérées", () => {
    const d = anchorDistribution(
      [item("Alliance Consultants", 50), item("https://x.com", 20), item("cliquez ici", 10), item("audit seo", 15), item("divers", 5), item("ignoré", null)],
      ctx,
    );
    expect(d.map((s) => s.category)).toEqual([...ANCHOR_CATEGORIES]);
    expect(d.map((s) => s.backlinks)).toEqual([50, 20, 10, 15, 5]);
    expect(d.map((s) => s.percent)).toEqual([50, 20, 10, 15, 5]);
  });
  it("une ancre vide compte dans « autre »", () => {
    const d = anchorDistribution([item("", 4), item("Alliance Consultants", 4)], ctx);
    expect(d.find((s) => s.category === "other")?.percent).toBe(50);
  });
  it("arrondi à 1 décimale", () => {
    const d = anchorDistribution([item("Alliance Consultants", 1), item("divers", 2)], ctx);
    expect(d[0].percent).toBe(33.3);
    expect(d[4].percent).toBe(66.7);
  });
  it("aucun lien => tout à 0", () => {
    for (const items of [[], [item("x y", null)], [item("x y", 0)]]) {
      const d = anchorDistribution(items, ctx);
      expect(d).toHaveLength(5);
      expect(d.every((s) => s.percent === 0 && s.backlinks === 0)).toBe(true);
    }
  });
});

describe("topAnchors", () => {
  const items = [item("b", 5), item("", 99), item("Alliance Consultants", 30, 4), item("  ", 50), item("a", 5), item("sans nombre", null)];
  it("tri décroissant, ancre vide exclue, égalités alphabétiques", () => {
    const top = topAnchors(items, ctx);
    expect(top.map((t) => t.anchor)).toEqual(["Alliance Consultants", "a", "b"]);
    expect(top[0]).toEqual({ anchor: "Alliance Consultants", category: "brand", backlinks: 30, referringDomains: 4 });
  });
  it("limite", () => {
    expect(topAnchors(items, ctx, 1)).toHaveLength(1);
    expect(topAnchors(items, ctx, 0)).toEqual([]);
    expect(topAnchors([], ctx)).toEqual([]);
  });
});
