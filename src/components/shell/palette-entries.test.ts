import { describe, expect, it } from "vitest";
import { filterCommandItems } from "@/components/ui/command";
import { currentSiteId, paletteEntries } from "./palette-entries";

const sites = [{ id: "s1", name: "Démo Immobilier", domain: "demo-immo.example" }];
const search = (query: string, pathname = "/") => filterCommandItems(paletteEntries({ pathname, sites }), query).map((e) => e.href ?? e.theme);

describe("recherche rapide", () => {
  it("ne prend pas les pages du module pour des sites", () => {
    expect(currentSiteId("/seo/s1/audit")).toBe("s1");
    for (const page of ["superviseur", "nouveau", "dossiers", "autopilote", "bing", "operations"]) expect(currentSiteId(`/seo/${page}`)).toBeNull();
    expect(currentSiteId("/seo")).toBeNull();
    expect(currentSiteId("/crm/s1")).toBeNull();
  });

  it("trouve sans accents et par mots-clés", () => {
    expect(search("evenements")).toContain("/events");
    expect(search("mail")).toContain("/inbox");
    expect(search("clients")).toContain("/crm");
    expect(search("demo-immo")).toEqual(["/seo/s1"]);
    expect(search("theme clair")).toEqual(["light"]);
  });

  it("ajoute les sections et sous-onglets du site ouvert seulement", () => {
    expect(search("cannibalisation")).toEqual([]);
    expect(search("cannibalisation", "/seo/s1")).toEqual(["/seo/s1/positions/cannibalisation"]);
    expect(search("optimiser", "/seo/s1/audit")).toEqual(["/seo/s1/redaction/optimiser"]);
  });

  it("donne des identifiants uniques et une cible à chaque entrée", () => {
    const entries = paletteEntries({ pathname: "/seo/s1", sites });
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    expect(entries.every((e) => e.href || e.theme)).toBe(true);
  });
});
