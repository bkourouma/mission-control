import { describe, expect, it } from "vitest";
import { activeItemId, navItems, switchSitePath } from "./nav-items";

describe("navItems", () => {
  it("hors site : Projets et Nouveau site", () => {
    expect(navItems(null).map((i) => i.id)).toEqual(["projets", "dossiers", "nouveau"]);
  });

  it("dans un site : retour aux projets, pages du site, puis entrées « Bientôt » sans lien", () => {
    const items = navItems("abc");
    expect(items.map((i) => i.id)).toEqual([
      "projets", "dossiers", "vue-ensemble", "search-console", "trafic", "positions", "concurrents", "agent", "parametres",
      "audit", "mots-cles", "rapports",
    ]);
    expect(items.find((i) => i.id === "trafic")?.href).toBe("/seo/abc/trafic");
    const soon = items.filter((i) => i.section === "soon");
    expect(soon).toHaveLength(3);
    expect(soon.every((i) => i.disabled && i.href === null)).toBe(true);
    expect(soon.map((i) => i.id)).toEqual(["audit", "mots-cles", "rapports"]);
  });

  it("Concurrents : entrée de site activée, juste après Positions", () => {
    const items = navItems("abc");
    const ids = items.map((i) => i.id);
    expect(ids.indexOf("concurrents")).toBe(ids.indexOf("positions") + 1);
    expect(items.find((i) => i.id === "concurrents")).toMatchObject({ href: "/seo/abc/concurrents", section: "site", disabled: false, label: "Concurrents" });
  });
});

describe("activeItemId", () => {
  const items = navItems("abc");
  it("vue d'ensemble : chemin exact, avec ou sans barre finale", () => {
    expect(activeItemId(items, "/seo/abc")).toBe("vue-ensemble");
    expect(activeItemId(items, "/seo/abc/")).toBe("vue-ensemble");
  });
  it("vue d'ensemble : sous-chemin sans entrée plus précise", () => {
    expect(activeItemId(items, "/seo/abc/page-inconnue")).toBe("vue-ensemble");
  });
  it("les autres entrées : préfixe", () => {
    expect(activeItemId(items, "/seo/abc/search-console")).toBe("search-console");
    expect(activeItemId(items, "/seo/abc/positions/detail")).toBe("positions");
    expect(activeItemId(items, "/seo/abc/parametres")).toBe("parametres");
    expect(activeItemId(items, "/seo/abc/positions/vue-ensemble")).toBe("positions");
    expect(activeItemId(items, "/seo/abc/concurrents")).toBe("concurrents");
    expect(activeItemId(items, "/seo/abc/concurrents/exemple.fr")).toBe("concurrents");
  });
  it("Projets n'est jamais actif dans un site", () => {
    expect(activeItemId(items, "/seo/abc")).not.toBe("projets");
  });
  it("Dossiers : /seo/dossiers active l'entrée dossiers, jamais Projets", () => {
    expect(activeItemId(items, "/seo/dossiers")).toBe("dossiers");
    expect(activeItemId(items, "/seo/dossiers/")).toBe("dossiers");
    expect(activeItemId(navItems(null), "/seo/dossiers")).toBe("dossiers");
    expect(navItems(null).find((i) => i.id === "dossiers")).toMatchObject({ href: "/seo/dossiers", section: "global", label: "Dossiers" });
  });
  it("Dossiers vient juste après Projets", () => {
    expect(navItems("abc").slice(0, 2).map((i) => i.id)).toEqual(["projets", "dossiers"]);
  });
  it("hors site : chemins exacts", () => {
    const out = navItems(null);
    expect(activeItemId(out, "/seo")).toBe("projets");
    expect(activeItemId(out, "/seo/nouveau")).toBe("nouveau");
    expect(activeItemId(out, "/ailleurs")).toBeNull();
  });
});

describe("switchSitePath", () => {
  it("garde le reste du chemin", () => {
    expect(switchSitePath("/seo/abc/trafic", "xyz")).toBe("/seo/xyz/trafic");
    expect(switchSitePath("/seo/abc", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/abc/", "xyz")).toBe("/seo/xyz");
  });
  it("sans site dans le chemin, ouvre la vue d'ensemble", () => {
    expect(switchSitePath("/seo", "xyz")).toBe("/seo/xyz");
    expect(switchSitePath("/seo/nouveau", "xyz")).toBe("/seo/xyz");
  });
  it("encode l'identifiant", () => {
    expect(switchSitePath("/seo/abc/agent", "a b")).toBe("/seo/a%20b/agent");
  });
});
