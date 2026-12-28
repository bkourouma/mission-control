import { describe, expect, it } from "vitest";
import { BOTTOM_ENTRIES, DRAWER_GROUPS, isDrawerActive, isNavActive, NAV_ENTRIES, NAV_GROUPS, unreadLabel } from "./nav-config";

describe("navigation principale", () => {
  it("regroupe les entrées", () => {
    expect(NAV_GROUPS.map((g) => [g.title, g.items.map((e) => e.label)])).toEqual([
      ["Au quotidien", ["Accueil", "Boîte globale", "Alertes"]],
      ["Activité", ["Projets", "CRM", "Événements", "Sessions Claude"]],
      ["Visibilité", ["SEO", "YouTube"]],
      ["Réglages", ["Comptes"]],
    ]);
  });

  it("partage les entrées entre la barre du bas et le tiroir", () => {
    expect(BOTTOM_ENTRIES.map((e) => e.short ?? e.label)).toEqual(["Accueil", "Boîte", "SEO", "Alertes"]);
    const drawer = DRAWER_GROUPS.flatMap((g) => g.items);
    expect(drawer.length + BOTTOM_ENTRIES.length).toBe(NAV_ENTRIES.length);
    expect(DRAWER_GROUPS.map((g) => g.id)).toEqual(["activite", "visibilite", "reglages"]);
  });

  it("trouve l'entrée active par segment", () => {
    expect(isNavActive("/", "/")).toBe(true);
    expect(isNavActive("/", "/inbox")).toBe(false);
    expect(isNavActive("/seo", "/seo/abc/audit")).toBe(true);
    expect(isNavActive("/seo", "/sessions")).toBe(false);
    expect(isDrawerActive("/crm/contacts")).toBe(true);
    expect(isDrawerActive("/seo")).toBe(false);
  });

  it("accorde le compteur", () => {
    expect(unreadLabel(1)).toBe("1 message non lu");
    expect(unreadLabel(3)).toBe("3 messages non lus");
  });
});
