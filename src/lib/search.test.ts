import { describe, expect, it } from "vitest";
import { attachPrevious, formatCtr, formatPosition, matchProperty, normalizeHost, pagePath, positionGain, searchRangeOf, searchWindow } from "@/lib/search";

describe("période de Search Console", () => {
  it("finit avant-hier (délai de Google) et se compte en journées entières, dans le fuseau du Pacifique", () => {
    // 2 oct. 05:00 UTC = 1er oct. 22:00 à Los Angeles → « aujourd'hui » = 1er oct. → dernière journée complète = 29 sept.
    const w = searchWindow("7d", Date.UTC(2026, 9, 2, 5));
    expect(w).toEqual({ start: "2026-09-23", end: "2026-09-29", prevStart: "2026-09-16", prevEnd: "2026-09-22", days: 7 });
  });

  it("la période précédente a la même durée et touche la nôtre sans la chevaucher", () => {
    for (const range of ["7d", "30d", "90d"] as const) {
      const w = searchWindow(range, Date.UTC(2026, 9, 15, 12));
      const span = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1;
      expect(span(w.start, w.end), range).toBe(w.days);
      expect(span(w.prevStart, w.prevEnd), range).toBe(w.days);
      expect(Date.parse(w.start) - Date.parse(w.prevEnd), range).toBe(86_400_000);
    }
  });

  it("n'a pas de données à l'heure : 24 h devient 7 jours", () => {
    expect(searchRangeOf("24h")).toBe("7d");
    expect(searchRangeOf("30d")).toBe("30d");
  });
});

describe("trouver la propriété d'un site", () => {
  const prop = (siteUrl: string, permissionLevel = "siteOwner") => ({ siteUrl, permissionLevel });

  it("normalise un domaine ou une adresse", () => {
    expect(normalizeHost("https://www.Exemple.com/page?x=1")).toBe("exemple.com");
    expect(normalizeHost("sc-domain:exemple.com")).toBe("exemple.com");
    expect(normalizeHost("exemple.com:8080")).toBe("exemple.com");
    expect(normalizeHost("  WWW.exemple.com ")).toBe("exemple.com");
  });

  it("propriété « domaine » : trouvée pour le domaine et ses sous-domaines", () => {
    const list = [prop("sc-domain:exemple.com")];
    expect(matchProperty(list, "exemple.com")).toBe("sc-domain:exemple.com");
    expect(matchProperty(list, "www.exemple.com")).toBe("sc-domain:exemple.com");
    expect(matchProperty(list, "blog.exemple.com")).toBe("sc-domain:exemple.com");
  });

  it("propriété « préfixe d'URL » : seulement son adresse, www ignoré", () => {
    const list = [prop("https://www.exemple.com/")];
    expect(matchProperty(list, "exemple.com")).toBe("https://www.exemple.com/");
    expect(matchProperty(list, "blog.exemple.com")).toBeNull();
  });

  it("ne confond pas deux domaines qui se terminent pareil", () => {
    expect(matchProperty([prop("sc-domain:exemple.com")], "monexemple.com")).toBeNull();
    expect(matchProperty([prop("sc-domain:exemple.com")], "exemple.com.evil.org")).toBeNull();
  });

  it("préfère domaine exact > domaine parent > https > http", () => {
    expect(matchProperty([prop("http://exemple.com/"), prop("https://exemple.com/")], "exemple.com")).toBe("https://exemple.com/");
    expect(matchProperty([prop("https://exemple.com/"), prop("sc-domain:exemple.com")], "exemple.com")).toBe("sc-domain:exemple.com");
    expect(matchProperty([prop("sc-domain:exemple.com"), prop("sc-domain:blog.exemple.com")], "blog.exemple.com")).toBe("sc-domain:blog.exemple.com");
  });

  it("ignore une propriété non vérifiée (aucun droit de lecture) et un domaine vide", () => {
    expect(matchProperty([prop("sc-domain:exemple.com", "siteUnverifiedUser")], "exemple.com")).toBeNull();
    expect(matchProperty([prop("sc-domain:exemple.com")], "")).toBeNull();
    expect(matchProperty([], "exemple.com")).toBeNull();
  });
});

describe("évolution et affichage", () => {
  it("gain de places : positif = on a monté", () => {
    expect(positionGain(3.2, 5.7)).toBe(2.5);
    expect(positionGain(8, 6)).toBe(-2);
    expect(positionGain(4, 4)).toBe(0);
    expect(positionGain(4, null)).toBeNull();
    expect(positionGain(4, 0)).toBeNull();
  });

  it("formate la position et le CTR à la française", () => {
    expect(formatPosition(4.27)).toBe("4,3");
    expect(formatPosition(1)).toBe("1,0");
    expect(formatPosition(0)).toBe("—");
    expect(formatCtr(0.0234)).toBe("2,3 %");
    expect(formatCtr(0)).toBe("0,0 %");
  });

  it("rattache la période précédente par clé, casse ignorée ; absent = null", () => {
    const t = (clicks: number, position: number) => ({ clicks, impressions: clicks * 10, ctr: 0.1, position });
    const rows = attachPrevious([{ key: "Immobilier Abidjan", ...t(5, 3) }, { key: "nouveau mot", ...t(1, 9) }], [{ key: "immobilier abidjan", ...t(2, 6) }]);
    expect(rows[0].prev).toEqual({ clicks: 2, impressions: 20, ctr: 0.1, position: 6 });
    expect(rows[1].prev).toBeNull();
  });

  it("raccourcit une page à son chemin", () => {
    expect(pagePath("https://exemple.com/tarifs?plan=pro")).toBe("/tarifs?plan=pro");
    expect(pagePath("https://exemple.com")).toBe("/");
    expect(pagePath("pas une url")).toBe("pas une url");
  });
});
