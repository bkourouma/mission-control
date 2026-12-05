import { describe, expect, it, vi } from "vitest";
import { createLocationsCache } from "@/lib/dataforseo/locations-cache";
import type { DataForSeoLocation } from "@/lib/dataforseo/locations";
import { HttpError } from "@/lib/http";
import { CITY_COUNTRY_UNKNOWN_MESSAGE, CITY_NOT_CONFIGURED_MESSAGE, countryLabelFor, resolveCityPlace } from "./keyword-location";

const LIST: DataForSeoLocation[] = [
  { code: 1001, name: "Abidjan,Abidjan,Ivory Coast", countryIso: "CI", type: "City" },
  { code: 1003, name: "Bouaké,Vallée du Bandama,Ivory Coast", countryIso: "CI", type: "City" },
];

function fake(list: DataForSeoLocation[] = LIST) {
  const listFn = vi.fn<(iso?: string) => Promise<DataForSeoLocation[]>>(async () => list);
  return { client: { locations: { list: listFn } }, list: listFn, cache: createLocationsCache({ now: () => 0 }) };
}

const fails = async (p: Promise<unknown>) => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  return err as HttpError;
};

describe("resolveCityPlace", () => {
  it("ville vide : null, sans aucun appel", async () => {
    const f = fake();
    expect(await resolveCityPlace("ci", "  ", f)).toBeNull();
    expect(await resolveCityPlace("ci", null, f)).toBeNull();
    expect(f.list).not.toHaveBeenCalled();
  });

  it("résout la ville (accents ignorés) : code et libellé lisible", async () => {
    const f = fake();
    expect(await resolveCityPlace("ci", " bouake ", f)).toEqual({ locationCode: 1003, locationLabel: "Bouaké, Vallée du Bandama, Côte d'Ivoire" });
    expect(f.list).toHaveBeenCalledWith("CI");
  });

  it("deux résolutions : un seul appel à DataForSEO", async () => {
    const f = fake();
    await resolveCityPlace("ci", "Abidjan", f);
    expect(await resolveCityPlace("ci", "Bouaké", f)).toMatchObject({ locationCode: 1003 });
    expect(f.list).toHaveBeenCalledTimes(1);
  });

  it("ville introuvable : 400 avec message clair", async () => {
    const err = await fails(resolveCityPlace("ci", "Atlantis", fake()));
    expect(err.status).toBe(400);
    expect(err.message).toBe("Ville « Atlantis » introuvable dans le pays du site (Côte d'Ivoire) : vérifiez l'orthographe.");
  });

  it("ville ambiguë : 400 qui demande de préciser", async () => {
    const f = fake([
      { code: 1, name: "Saint-Denis,Nord,Ivory Coast", countryIso: "CI", type: "City" },
      { code: 2, name: "Saint-Denis,Sud,Ivory Coast", countryIso: "CI", type: "City" },
    ]);
    const err = await fails(resolveCityPlace("ci", "Saint-Denis", f));
    expect(err.status).toBe(400);
    expect(err.message).toContain("Plusieurs lieux");
    expect(err.message).toContain("Saint-Denis, Nord, Côte d'Ivoire");
  });

  it("pays du site inconnu (zz, vide, invalide) : 400 avec le message prévu, sans appel à DataForSEO", async () => {
    for (const country of ["zz", "ZZ", "", "  ", "civ", "1"]) {
      const f = fake();
      const err = await fails(resolveCityPlace(country, "Abidjan", f));
      expect(err.status).toBe(400);
      expect(err.message).toBe("Le pays de ce site n'est pas renseigné : indiquez-le dans les paramètres avant de choisir une ville.");
      expect(err.message).toBe(CITY_COUNTRY_UNKNOWN_MESSAGE);
      expect(f.list).not.toHaveBeenCalled();
    }
    // Sans ville, le pays n'a aucune importance.
    expect(await resolveCityPlace("zz", "", fake())).toBeNull();
  });

  it("DataForSEO non configuré : 503 avec le message prévu", async () => {
    const err = await fails(resolveCityPlace("ci", "Abidjan", { client: null }));
    expect(err.status).toBe(503);
    expect(err.message).toBe(CITY_NOT_CONFIGURED_MESSAGE);
  });

  it("DataForSEO injoignable : 502, rien n'est mis en cache", async () => {
    const f = fake();
    f.list.mockRejectedValueOnce(new Error("boom"));
    expect((await fails(resolveCityPlace("ci", "Abidjan", f))).status).toBe(502);
    expect(await resolveCityPlace("ci", "Abidjan", f)).toMatchObject({ locationCode: 1001 });
  });

  it("nom trop long : 400", async () => {
    expect((await fails(resolveCityPlace("ci", "a".repeat(121), fake()))).status).toBe(400);
  });
});

describe("countryLabelFor", () => {
  it("nom français du pays, apostrophe droite ; code en repli", () => {
    expect(countryLabelFor("ci")).toBe("Côte d'Ivoire");
    expect(countryLabelFor("fr")).toBe("France");
    expect(countryLabelFor("zz")).toBe("ZZ");
    expect(countryLabelFor("xyz")).toBe("XYZ");
  });
});
