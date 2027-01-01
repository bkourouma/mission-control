import { describe, expect, it } from "vitest";
import { isRail, parseChoice, sidebarContext, sidebarMode } from "./sidebar-mode";

describe("mode de la barre latérale", () => {
  it("distingue le module SEO", () => {
    expect(sidebarContext("/seo")).toBe("seo");
    expect(sidebarContext("/seo/abc")).toBe("seo");
    expect(sidebarContext("/sessions")).toBe("default");
  });

  it("reste automatique sans choix, et respecte le choix sinon", () => {
    expect(sidebarMode(null, "default")).toBe("auto");
    expect(sidebarMode(null, "seo")).toBe("auto-seo");
    expect(sidebarMode("rail", "default")).toBe("rail");
    expect(sidebarMode("expanded", "seo")).toBe("expanded");
  });

  it("dit si la barre est repliée", () => {
    expect(isRail("auto", false)).toBe(true);
    expect(isRail("auto-seo", true)).toBe(false);
    expect(isRail("rail", true)).toBe(true);
    expect(isRail("expanded", false)).toBe(false);
  });

  it("ignore une valeur enregistrée inconnue", () => {
    expect(parseChoice("rail")).toBe("rail");
    expect(parseChoice("x")).toBeNull();
    expect(parseChoice(null)).toBeNull();
  });
});
