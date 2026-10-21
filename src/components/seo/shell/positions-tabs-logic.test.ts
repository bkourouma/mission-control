import { describe, expect, it } from "vitest";
import { activePositionsTab, carryRankQuery, POSITIONS_TABS } from "./positions-tabs-logic";

describe("POSITIONS_TABS", () => {
  it("cinq sous-onglets dans l'ordre", () => {
    expect(POSITIONS_TABS.map((t) => t.id)).toEqual(["paysage", "vue-ensemble", "pages", "cannibalisation", "elements-serp"]);
    expect(POSITIONS_TABS.map((t) => t.label)).toEqual(["Paysage", "Vue d'ensemble", "Pages", "Cannibalisation", "Éléments SERP"]);
  });
  it("href : Paysage est la racine de Positions, les autres ont leur segment", () => {
    expect(POSITIONS_TABS.map((t) => t.href("abc"))).toEqual([
      "/seo/abc/positions",
      "/seo/abc/positions/vue-ensemble",
      "/seo/abc/positions/pages",
      "/seo/abc/positions/cannibalisation",
      "/seo/abc/positions/elements-serp",
    ]);
  });
  it("href encode l'identifiant du site", () => {
    expect(POSITIONS_TABS[1].href("a b")).toBe("/seo/a%20b/positions/vue-ensemble");
  });
});

describe("activePositionsTab", () => {
  it("racine : paysage, avec ou sans barre finale", () => {
    expect(activePositionsTab("/seo/abc/positions")).toBe("paysage");
    expect(activePositionsTab("/seo/abc/positions/")).toBe("paysage");
  });
  it("chaque segment active son onglet", () => {
    expect(activePositionsTab("/seo/abc/positions/vue-ensemble")).toBe("vue-ensemble");
    expect(activePositionsTab("/seo/abc/positions/pages")).toBe("pages");
    expect(activePositionsTab("/seo/abc/positions/cannibalisation/")).toBe("cannibalisation");
    expect(activePositionsTab("/seo/abc/positions/elements-serp")).toBe("elements-serp");
  });
  it("sous-chemin d'un onglet : l'onglet reste actif", () => {
    expect(activePositionsTab("/seo/abc/positions/pages/detail")).toBe("pages");
  });
  it("segment inconnu sous Positions : paysage", () => {
    expect(activePositionsTab("/seo/abc/positions/inconnu")).toBe("paysage");
  });
  it("hors de Positions : null", () => {
    expect(activePositionsTab("/seo/abc")).toBeNull();
    expect(activePositionsTab("/seo/abc/concurrents")).toBeNull();
    expect(activePositionsTab("/seo/positions")).toBeNull();
    expect(activePositionsTab("/ailleurs/abc/positions")).toBeNull();
    expect(activePositionsTab("")).toBeNull();
  });
});

describe("carryRankQuery", () => {
  it("sans requête : lien inchangé", () => {
    expect(carryRankQuery("/seo/a/positions/pages", "")).toBe("/seo/a/positions/pages");
    expect(carryRankQuery("/seo/a/positions/pages", null)).toBe("/seo/a/positions/pages");
  });
  it("conserve les réglages communs, dans un ordre stable", () => {
    expect(carryRankQuery("/x", "?etiquettes=blog&periode=3m&comparer=0&appareil=mobile&lieu=2384")).toBe(
      "/x?periode=3m&comparer=0&appareil=mobile&lieu=2384&etiquettes=blog",
    );
  });
  it("abandonne les paramètres propres à un onglet et les valeurs vides", () => {
    expect(carryRankQuery("/x", "q=seo&page=2&periode=&appareil=mobile")).toBe("/x?appareil=mobile");
    expect(carryRankQuery("/x", "q=seo")).toBe("/x");
  });
  it("accepte URLSearchParams", () => {
    expect(carryRankQuery("/x", new URLSearchParams("periode=7d"))).toBe("/x?periode=7d");
  });
});
