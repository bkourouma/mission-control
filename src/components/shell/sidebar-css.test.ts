import { describe, expect, it } from "vitest";
import { BOOT_SCRIPT, SIDEBAR_CSS } from "./sidebar-css";

function boot(stored: Record<string, string> | "refused") {
  const attributes: Record<string, string> = {};
  const storage = {
    getItem(key: string) {
      if (stored === "refused") throw new Error("refusé");
      return stored[key] ?? null;
    },
  };
  const doc = { documentElement: { setAttribute: (name: string, value: string) => void (attributes[name] = value) } };
  new Function("localStorage", "document", BOOT_SCRIPT)(storage, doc);
  return attributes;
}

describe("repli posé avant le premier affichage", () => {
  it("pose les choix mémorisés sur <html>", () => {
    expect(boot({ "mc.sidebar.default": "rail", "mc.sidebar.seo": "expanded" })).toEqual({
      "data-mc-sidebar-default": "rail",
      "data-mc-sidebar-seo": "expanded",
    });
    expect(boot({ "mc.sidebar.seo": "n'importe quoi" })).toEqual({});
    expect(boot("refused")).toEqual({});
  });

  it("replie selon le choix, sinon selon la largeur", () => {
    expect(SIDEBAR_CSS).toContain('html[data-mc-sidebar-default="rail"] .mc-sidebar[data-context="default"]{width:4rem}');
    expect(SIDEBAR_CSS).toContain('@media not all and (min-width: 96rem){html:not([data-mc-sidebar-seo]) .mc-sidebar[data-context="seo"]{width:4rem}');
  });
});
