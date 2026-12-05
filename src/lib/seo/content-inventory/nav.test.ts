import { describe, expect, it } from "vitest";
import { CONTENT_INVENTORY_NAV } from "./nav";

describe("CONTENT_INVENTORY_NAV", () => {
  it("donne le libellé et l'adresse de la page", () => {
    expect(CONTENT_INVENTORY_NAV.label).toBe("Contenus");
    expect(CONTENT_INVENTORY_NAV.href("abc")).toBe("/seo/abc/contenus");
  });
  it("encode l'identifiant du site", () => {
    expect(CONTENT_INVENTORY_NAV.href("a b/c")).toBe("/seo/a%20b%2Fc/contenus");
  });
});
