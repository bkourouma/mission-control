import { describe, expect, it } from "vitest";
import type { SerpOverviewRow } from "@/lib/seo/keywords-research/types";
import { buildSerpRowView, displayUrl, formatSerpNumber, nextSort, rowDomain, sortSerpRows } from "./serp-table-logic";

const row = (p: Partial<SerpOverviewRow> & { position: number }): SerpOverviewRow => ({
  url: null,
  domain: null,
  title: null,
  estimatedTraffic: null,
  keywordsCount: null,
  ...p,
});

describe("formatSerpNumber", () => {
  it("n'affiche jamais 0 pour une donnée inconnue", () => {
    expect(formatSerpNumber(null)).toBe("—");
    expect(formatSerpNumber(Number.NaN)).toBe("—");
    expect(formatSerpNumber(0)).toBe("0");
  });
});

describe("buildSerpRowView", () => {
  it("garde un lien http(s)", () => {
    const v = buildSerpRowView(row({ position: 1, url: "https://www.exemple.fr/page/", title: " Titre " }));
    expect(v.href).toBe("https://www.exemple.fr/page/");
    expect(v.urlText).toBe("exemple.fr/page");
    expect(v.title).toBe("Titre");
    expect(v.domain).toBe("exemple.fr");
  });
  it("refuse javascript: (texte sans lien)", () => {
    const v = buildSerpRowView(row({ position: 2, url: "javascript:alert(1)" }));
    expect(v.href).toBeNull();
    expect(v.urlText).toBe("javascript:alert(1)");
    expect(v.domain).toBeNull();
  });
  it("remplace google.com/goto par le domaine réel", () => {
    const v = buildSerpRowView(
      row({
        position: 3,
        url: "https://www.google.com/goto?url=CAESnwEBxCJF",
        domain: "immotopia.cloud",
        title: "Logiciel agence immobilière Abidjan",
      }),
    );
    expect(v.href).toBe("https://immotopia.cloud");
    expect(v.urlText).toBe("immotopia.cloud");
    expect(v.domain).toBe("immotopia.cloud");
  });
  it("valeurs nulles", () => {
    const v = buildSerpRowView(row({ position: 3 }));
    expect(v).toMatchObject({ title: null, href: null, urlText: null, domain: null, traffic: "—", keywords: "—" });
  });
  it("rejette google.com comme domaine (Recommandation 6)", () => {
    const v = buildSerpRowView(
      row({
        position: 4,
        url: "https://www.google.com/goto?url=CAESnwEBxCJF",
        domain: "google.com",
        title: "ZenAPI Immobilier",
      }),
    );
    expect(v.domain).toBeNull();
    expect(v.urlText).not.toContain("google.com/goto");
  });
});

describe("rowDomain", () => {
  it("préfère le domaine fourni sauf si c'est google.com", () => {
    expect(rowDomain({ domain: "a.fr", url: "https://b.fr" })).toBe("a.fr");
    expect(rowDomain({ domain: "google.com", url: "https://www.google.com/goto?url=123" })).toBeNull();
    expect(rowDomain({ domain: "www.google.ci", url: null })).toBeNull();
  });
});

describe("displayUrl", () => {
  it("retire protocole, www et barre finale", () => {
    expect(displayUrl("http://www.a.fr/")).toBe("a.fr");
  });
});

describe("sortSerpRows", () => {
  const rows = [row({ position: 1, estimatedTraffic: 10 }), row({ position: 2, estimatedTraffic: null }), row({ position: 3, estimatedTraffic: 50 })];
  it("décroissant : inconnus en fin", () => {
    expect(sortSerpRows(rows, "estimatedTraffic", "desc").map((r) => r.position)).toEqual([3, 1, 2]);
  });
  it("croissant : inconnus toujours en fin", () => {
    expect(sortSerpRows(rows, "estimatedTraffic", "asc").map((r) => r.position)).toEqual([1, 3, 2]);
  });
  it("ne modifie pas l'original", () => {
    sortSerpRows(rows, "position", "desc");
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3]);
  });
});

describe("nextSort", () => {
  it("inverse le sens sur la même colonne", () => {
    expect(nextSort({ key: "position", direction: "asc" }, "position")).toEqual({ key: "position", direction: "desc" });
  });
  it("nouvelle colonne chiffrée : décroissant", () => {
    expect(nextSort({ key: "position", direction: "asc" }, "keywordsCount")).toEqual({ key: "keywordsCount", direction: "desc" });
  });
});
