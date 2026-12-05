import { describe, expect, it } from "vitest";
import { findBestLocationMatch, locationDisplayLabel, matchLocation, type DataForSeoLocation } from "./locations";

const loc = (code: number, name: string, type: string | null = "City"): DataForSeoLocation => ({ code, name, countryIso: "CI", type });

const CI: DataForSeoLocation[] = [
  loc(2384, "Ivory Coast", "Country"),
  loc(1001, "Abidjan,Abidjan,Ivory Coast", "City"),
  loc(1002, "Abidjan,Lagunes,Ivory Coast", "Region"),
  loc(1003, "Bouaké,Vallée du Bandama,Ivory Coast", "City"),
  loc(1004, "Yamoussoukro,Yamoussoukro,Ivory Coast", "City"),
  loc(1005, "San-Pédro,Bas-Sassandra,Ivory Coast", "City"),
  loc(1006, "Saint-Denis,Nord,Ivory Coast", "City"),
  loc(1007, "Saint-Denis,Sud,Ivory Coast", "City"),
];

describe("matchLocation", () => {
  it("correspondance exacte, sans tenir compte de la casse", () => {
    expect(matchLocation(CI, "yamoussoukro")).toMatchObject({ status: "found", location: { code: 1004 } });
  });

  it("insensible aux accents dans les deux sens", () => {
    expect(matchLocation(CI, "Bouake")).toMatchObject({ status: "found", location: { code: 1003 } });
    expect(matchLocation(CI, "san-pedro")).toMatchObject({ status: "found", location: { code: 1005 } });
    expect(matchLocation([loc(9, "Bouake,X,Y")], "Bouaké")).toMatchObject({ status: "found", location: { code: 9 } });
  });

  it("le type « City » l'emporte sur une région du même nom", () => {
    expect(matchLocation(CI, "Abidjan")).toMatchObject({ status: "found", location: { code: 1001 } });
  });

  it("refuse les correspondances partielles ou trop lâches", () => {
    expect(matchLocation(CI, "Abid")).toEqual({ status: "none" });
    expect(matchLocation(CI, "Coast")).toEqual({ status: "none" });
    expect(matchLocation(CI, "Denis")).toEqual({ status: "none" });
    expect(matchLocation(CI, "Yamoussoukro Abidjan")).toEqual({ status: "none" });
    expect(matchLocation(CI, "")).toEqual({ status: "none" });
    expect(matchLocation(CI, " , ")).toEqual({ status: "none" });
  });

  it("deux villes distinctes de même nom : ambiguïté, levée en précisant la région", () => {
    const m = matchLocation(CI, "Saint-Denis");
    expect(m.status).toBe("ambiguous");
    expect(m.status === "ambiguous" && m.candidates.map((c) => c.code)).toEqual([1006, 1007]);
    expect(matchLocation(CI, "Saint-Denis, Sud")).toMatchObject({ status: "found", location: { code: 1007 } });
  });

  it("sans ville du même nom, un lieu d'un autre type est accepté ; deux du même type : ambiguïté", () => {
    expect(matchLocation([loc(1, "Lagunes,Ivory Coast", "Region")], "Lagunes")).toMatchObject({ status: "found" });
    expect(matchLocation([loc(1, "Nord,Ivory Coast", "Region"), loc(2, "Nord,Ivory Coast", "Department")], "Nord").status).toBe("ambiguous");
  });
});

describe("findBestLocationMatch", () => {
  it("renvoie le lieu, ou null si introuvable ou ambigu", () => {
    expect(findBestLocationMatch(CI, "Bouaké")?.code).toBe(1003);
    expect(findBestLocationMatch(CI, "Korhogo")).toBeNull();
    expect(findBestLocationMatch(CI, "Saint-Denis")).toBeNull();
  });
});

describe("locationDisplayLabel", () => {
  it("« Ville, Pays » avec le nom français du pays, doublons fusionnés", () => {
    expect(locationDisplayLabel(CI[1], "Côte d'Ivoire")).toBe("Abidjan, Côte d'Ivoire");
    expect(locationDisplayLabel(CI[3], "Côte d'Ivoire")).toBe("Bouaké, Vallée du Bandama, Côte d'Ivoire");
  });
  it("sans nom de pays fourni : le nom renvoyé par DataForSEO", () => {
    expect(locationDisplayLabel(CI[1])).toBe("Abidjan, Ivory Coast");
    expect(locationDisplayLabel({ name: "Ivory Coast" })).toBe("Ivory Coast");
  });
});
