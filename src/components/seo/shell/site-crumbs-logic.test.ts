import { describe, expect, it } from "vitest";
import { siteCrumbs } from "./site-crumbs-logic";

const site = { id: "abc", name: "Démo" };
const labels = (path: string) => siteCrumbs(site, path).map((c) => c.label);

describe("siteCrumbs", () => {
  it("Projets › site › section", () => {
    expect(labels("/seo/abc")).toEqual(["Projets", "Démo", "Vue d'ensemble"]);
    expect(labels("/seo/abc/search-console")).toEqual(["Projets", "Démo", "Search Console"]);
    expect(labels("/seo/abc/positions")).toEqual(["Projets", "Démo", "Positions"]);
  });

  it("ajoute le sous-onglet et rend alors la section cliquable", () => {
    expect(labels("/seo/abc/audit/vitesse")).toEqual(["Projets", "Démo", "Audit", "Vitesse"]);
    expect(siteCrumbs(site, "/seo/abc/audit/vitesse")[2]).toEqual({ label: "Audit", href: "/seo/abc/audit" });
    expect(labels("/seo/abc/redaction/fiche-site")).toEqual(["Projets", "Démo", "Rédaction", "Fiche du site"]);
  });

  it("chemin sans section reconnue : Projets › site", () => {
    expect(labels("/seo/autre")).toEqual(["Projets", "Démo"]);
  });
});
