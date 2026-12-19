import { describe, expect, it } from "vitest";
import { currentGscPage, formerSource, mergeDayTotals, mergeGscRows, pagePrefixOfProperty, remapFormerPage } from "./gsc-former-property";
import type { DayTotal, GscRowData } from "./gsc-import";

const row = (over: Partial<GscRowData> = {}): GscRowData => ({
  siteId: "s1",
  date: "2026-12-18",
  query: "logiciel clinique",
  page: "https://nouveau.exemple/tarifs",
  country: "civ",
  device: "MOBILE",
  clicks: 1,
  impressions: 10,
  ctr: 0.1,
  position: 4,
  ...over,
});

describe("préfixe des pages d'une propriété", () => {
  it("rend l'origine suivie d'une barre pour un préfixe d'URL, quel que soit son chemin", () => {
    expect(pagePrefixOfProperty("https://ancien.exemple/")).toBe("https://ancien.exemple/");
    expect(pagePrefixOfProperty("  https://Ancien.Exemple/blog/ ")).toBe("https://ancien.exemple/");
    expect(pagePrefixOfProperty("http://www.ancien.exemple")).toBe("http://www.ancien.exemple/");
  });

  it("rend null pour une propriété de domaine ou un texte illisible", () => {
    expect(pagePrefixOfProperty("sc-domain:ancien.exemple")).toBeNull();
    expect(pagePrefixOfProperty("ancien.exemple")).toBeNull();
    expect(pagePrefixOfProperty("https://utilisateur:secret@ancien.exemple/")).toBeNull();
    expect(pagePrefixOfProperty(null)).toBeNull();
    expect(pagePrefixOfProperty("")).toBeNull();
  });
});

describe("ancienne propriété à lire en complément", () => {
  it("donne les deux préfixes quand le site a changé de domaine", () => {
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "https://nouveau.exemple/", gscFormerProperty: "https://ancien.exemple/" })).toEqual({
      property: "https://ancien.exemple/",
      oldPrefix: "https://ancien.exemple/",
      newPrefix: "https://nouveau.exemple/",
    });
  });

  it("prend le préfixe de la propriété en vigueur, avec son « www. », et à défaut le domaine du site", () => {
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "https://www.nouveau.exemple/", gscFormerProperty: "https://ancien.exemple/" })?.newPrefix).toBe(
      "https://www.nouveau.exemple/",
    );
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "sc-domain:nouveau.exemple", gscFormerProperty: "https://ancien.exemple/" })?.newPrefix).toBe(
      "https://nouveau.exemple/",
    );
  });

  it("rend null sans ancienne propriété, pour une propriété de domaine, ou quand les deux portent le même hôte", () => {
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "https://nouveau.exemple/", gscFormerProperty: null })).toBeNull();
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "https://nouveau.exemple/", gscFormerProperty: "  " })).toBeNull();
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "https://nouveau.exemple/", gscFormerProperty: "sc-domain:ancien.exemple" })).toBeNull();
    // Même hôte des deux côtés : les lignes seraient comptées deux fois.
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "https://nouveau.exemple/", gscFormerProperty: "https://www.nouveau.exemple/" })).toBeNull();
    expect(formerSource({ domain: "nouveau.exemple", gscProperty: "sc-domain:nouveau.exemple", gscFormerProperty: "http://nouveau.exemple/" })).toBeNull();
    expect(formerSource({ domain: "", gscProperty: null, gscFormerProperty: "https://ancien.exemple/" })).toBeNull();
  });
});

describe("page ramenée sous l'adresse en vigueur", () => {
  const source = { oldPrefix: "https://ancien.exemple/", newPrefix: "https://nouveau.exemple/" };

  it("ne change que le début de l'adresse", () => {
    expect(remapFormerPage("https://ancien.exemple/", source)).toBe("https://nouveau.exemple/");
    expect(remapFormerPage("https://ancien.exemple/tarifs?a=1#b", source)).toBe("https://nouveau.exemple/tarifs?a=1#b");
  });

  it("laisse telle quelle une adresse qui ne commence pas exactement par l'ancien préfixe", () => {
    for (const page of ["https://ancien.exemple.autre/tarifs", "http://ancien.exemple/tarifs", "https://www.ancien.exemple/tarifs", "https://nouveau.exemple/tarifs"])
      expect(remapFormerPage(page, source)).toBe(page);
  });
});

describe("adresse sous laquelle chercher une page dans les données", () => {
  const moved = { domain: "nouveau.exemple", gscProperty: "https://nouveau.exemple/", gscFormerProperty: "https://ancien.exemple/" };

  it("ramène sous l'adresse en vigueur une adresse enregistrée avant le changement de domaine", () => {
    expect(currentGscPage("https://ancien.exemple/tarifs", moved)).toBe("https://nouveau.exemple/tarifs");
    expect(currentGscPage("https://nouveau.exemple/tarifs", moved)).toBe("https://nouveau.exemple/tarifs");
  });

  it("rend l'adresse telle quelle pour un chemin seul, un autre hôte, ou un site sans ancienne propriété", () => {
    expect(currentGscPage("/tarifs", moved)).toBe("/tarifs");
    expect(currentGscPage("https://autre.exemple/tarifs", moved)).toBe("https://autre.exemple/tarifs");
    expect(currentGscPage("https://ancien.exemple/tarifs", { ...moved, gscFormerProperty: null })).toBe("https://ancien.exemple/tarifs");
  });
});

describe("lignes de deux propriétés réunies", () => {
  it("additionne les lignes de même clé et pondère la position par les impressions", () => {
    const merged = mergeGscRows([row({ clicks: 1, impressions: 10, position: 4 }), row({ clicks: 3, impressions: 30, position: 8 }), row({ query: "autre", clicks: 2, impressions: 5, position: 2 })]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({ query: "logiciel clinique", clicks: 4, impressions: 40, position: 7, ctr: 0.1 });
    expect(merged[1]).toMatchObject({ query: "autre", clicks: 2, impressions: 5, position: 2 });
  });

  it("garde séparées des lignes qui diffèrent par le jour, la page, le pays ou l'appareil, et ne modifie pas ses entrées", () => {
    const a = row();
    const merged = mergeGscRows([a, row({ date: "2026-12-19" }), row({ page: "https://nouveau.exemple/" }), row({ country: "fra" }), row({ device: "DESKTOP" }), row()]);
    expect(merged).toHaveLength(5);
    expect(a).toMatchObject({ clicks: 1, impressions: 10 });
  });

  it("ne divise jamais par zéro quand aucune ligne n'a d'impression", () => {
    const [merged] = mergeGscRows([row({ clicks: 0, impressions: 0, position: 0, ctr: 0 }), row({ clicks: 0, impressions: 0, position: 6, ctr: 0 })]);
    expect(merged).toMatchObject({ clicks: 0, impressions: 0, ctr: 0, position: 6 });
  });
});

describe("totaux par jour de deux propriétés", () => {
  const total = (device: string, clicks: number, impressions: number, position: number): DayTotal => ({ device, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position });

  it("additionne jour par jour et appareil par appareil, et garde ce qu'une seule propriété connaît", () => {
    const merged = mergeDayTotals(
      new Map([
        ["2026-12-18", [total("ALL", 10, 100, 5), total("MOBILE", 6, 60, 4)]],
        ["2026-12-19", [total("ALL", 1, 10, 3)]],
      ]),
      new Map([
        ["2026-12-18", [total("ALL", 30, 300, 9), total("DESKTOP", 2, 20, 7)]],
        ["2026-12-17", [total("ALL", 5, 50, 6)]],
      ]),
    );
    const day = new Map(merged.get("2026-12-18")!.map((t) => [t.device, t]));
    expect(day.get("ALL")).toMatchObject({ clicks: 40, impressions: 400, position: 8, ctr: 0.1 });
    expect(day.get("MOBILE")).toMatchObject({ clicks: 6, impressions: 60, position: 4 });
    expect(day.get("DESKTOP")).toMatchObject({ clicks: 2, impressions: 20, position: 7 });
    expect(merged.get("2026-12-19")).toEqual([total("ALL", 1, 10, 3)]);
    expect(merged.get("2026-12-17")).toEqual([total("ALL", 5, 50, 6)]);
  });
});
