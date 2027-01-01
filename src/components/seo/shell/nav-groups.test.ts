import { describe, expect, it } from "vitest";
import { groupNavItems } from "./nav-groups";
import { navItems, type NavItem } from "./nav-items";

const ids = (items: NavItem[]) => items.map((i) => i.id);

describe("groupNavItems", () => {
  it.each([["hors site", null], ["dans un site", "abc"]])("%s : chaque entrée apparaît exactement une fois", (_, siteId) => {
    const items = navItems(siteId);
    const grouped = groupNavItems(items).flatMap((g) => g.items);
    expect(grouped).toHaveLength(items.length);
    expect(new Set(ids(grouped))).toEqual(new Set(ids(items)));
  });

  it("dans un site : groupes et ordre d'affichage", () => {
    expect(groupNavItems(navItems("abc")).map((g) => [g.title, ids(g.items)])).toEqual([
      ["Tous les sites", ["superviseur", "projets", "dossiers", "autopilote", "autopilote-reglages", "bing-tous"]],
      [null, ["vue-ensemble"]],
      ["Analyse", ["search-console", "bing", "trafic", "positions", "concurrents", "backlinks", "visibilite-ia"]],
      ["Contenu", ["mots-cles", "redaction", "contenus", "originalite"]],
      ["Technique", ["audit", "robots"]],
      ["Suivi et actions", ["actions", "alertes", "rapports", "agent", "autopilote-site"]],
      [null, ["parametres"]],
    ]);
  });

  it("hors site : un seul groupe, avec « Nouveau site »", () => {
    const groups = groupNavItems(navItems(null));
    expect(groups.map((g) => g.id)).toEqual(["tous-les-sites"]);
    expect(ids(groups[0].items)).toContain("nouveau");
  });

  it("une entrée non prévue (« Bientôt » comprise) tombe dans « Autres », avant Paramètres", () => {
    const extra: NavItem = { id: "nouveaute", label: "Nouveauté", href: null, section: "soon", disabled: true };
    const groups = groupNavItems([...navItems("abc"), extra]);
    expect(groups.find((g) => g.id === "autres")?.items).toEqual([extra]);
    expect(groups.slice(-2).map((g) => g.id)).toEqual(["autres", "parametres"]);
  });
});
