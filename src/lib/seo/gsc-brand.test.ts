import { describe, expect, it } from "vitest";
import {
  BRAND_PARAM,
  BRAND_TERMS_MAX,
  brandModeParam,
  BRAND_FOLD_MAP,
  BRAND_FOLD_STRIPPED,
  foldBrandText,
  isBrandQuery,
  normalizeBrandTerm,
  parseBrandMode,
  parseBrandTerms,
  sanitizeBrandTerms,
  serializeBrandTerms,
  suggestBrandTerms,
  withBrandParam,
} from "./gsc-brand";

describe("mode d'URL", () => {
  it("lit les valeurs connues, tout le reste donne « all »", () => {
    expect(BRAND_PARAM).toBe("marque");
    expect(parseBrandMode("marque")).toBe("brand");
    expect(parseBrandMode("hors-marque")).toBe("nonbrand");
    expect(parseBrandMode("tout")).toBe("all");
    expect(parseBrandMode("n'importe quoi")).toBe("all");
    expect(parseBrandMode(["hors-marque", "marque"])).toBe("nonbrand");
    expect(parseBrandMode(null)).toBe("all");
    expect(parseBrandMode(undefined)).toBe("all");
    expect(parseBrandMode([])).toBe("all");
  });
  it("brandModeParam", () => {
    expect(brandModeParam("all")).toBeNull();
    expect(brandModeParam("brand")).toBe("marque");
    expect(brandModeParam("nonbrand")).toBe("hors-marque");
  });
  it("withBrandParam conserve les autres paramètres et retire le filtre pour « all »", () => {
    expect(withBrandParam("a=1&marque=marque", "nonbrand").toString()).toBe("a=1&marque=hors-marque");
    expect(withBrandParam(new URLSearchParams("a=1&marque=marque&b=2"), "all").toString()).toBe("a=1&b=2");
    expect(withBrandParam("", "brand").toString()).toBe("marque=marque");
    const src = new URLSearchParams("x=1");
    withBrandParam(src, "brand");
    expect(src.toString()).toBe("x=1");
  });
});

describe("pliage et classement", () => {
  it("foldBrandText unifie casse, accents, espaces, tirets, apostrophes", () => {
    for (const v of ["Immo-Topia", "immo topia", "IMMOTOPIA", "immotópia", "immo\u2013topia", "Immo_Topia", "immo.topia", "im mo\ttopia"]) expect(foldBrandText(v)).toBe("immotopia");
    expect(foldBrandText("L'Œuvre Æon")).toBe("loeuvreaeon");
    expect(foldBrandText("d’Alliance `x`")).toBe("dalliancex");
  });
  it("foldBrandText : Latin étendu A, ø, espaces insécables, majuscules hors ASCII", () => {
    expect(foldBrandText("Immotōpia")).toBe("immotopia");
    expect(foldBrandText("ĘCOLE ŁÓDŹ")).toBe("ecolelodz");
    expect(foldBrandText("BJØRN bjørn")).toBe("bjornbjorn");
    expect(foldBrandText("immo topia immo topia")).toBe("immotopiaimmotopia");
    expect(foldBrandText("ŒUVRE ÆON Ā")).toBe("oeuvreaeona");
    expect(foldBrandText("école")).toBe("ecole"); // accent décomposé supprimé
  });
  it("foldBrandText : minuscules ASCII seulement, grec et cyrillique inchangés, définition exportée cohérente", () => {
    expect(foldBrandText("ΑΒΓ Привет")).toBe("ΑΒΓПривет");
    expect(foldBrandText("σοφία")).toBe("σοφία");
    for (const [from, to] of BRAND_FOLD_MAP) expect(foldBrandText(from)).toBe(to);
    for (const ch of BRAND_FOLD_STRIPPED) expect(foldBrandText(ch)).toBe("");
  });
  it("normalizeBrandTerm : minuscules, rognage, espaces compactés, accents gardés", () => {
    expect(normalizeBrandTerm("  Alliance   CONSULTANTS ")).toBe("alliance consultants");
    expect(normalizeBrandTerm("Éclat")).toBe("éclat");
  });
  it("isBrandQuery", () => {
    const terms = ["immotopia"];
    expect(isBrandQuery("IMMOTOPIA", terms)).toBe(true);
    expect(isBrandQuery("immo-topia", terms)).toBe(true);
    expect(isBrandQuery("immo topia avis", terms)).toBe(true);
    expect(isBrandQuery("immotópia", terms)).toBe(true);
    expect(isBrandQuery("location abidjan", terms)).toBe(false);
    expect(isBrandQuery("immotopia", [])).toBe(false);
    expect(isBrandQuery("ab", ["ab"])).toBe(false); // terme trop court ignoré
    expect(isBrandQuery("le ab", ["ab", "le"])).toBe(false);
  });
});

describe("assainissement et stockage", () => {
  it("sanitizeBrandTerms : normalise, retire vides / courts / longs, dédoublonne sur la forme pliée", () => {
    expect(sanitizeBrandTerms([" ImmoTopia ", "immo-topia", "IMMO TOPIA", "", "  ", "ab", "a-b", "x".repeat(61), "Alliance"])).toEqual(["immotopia", "alliance"]);
  });
  it("plafonne à 20 termes", () => {
    const many = Array.from({ length: 30 }, (_, i) => `terme${String.fromCharCode(97 + (i % 26))}${i}`);
    expect(sanitizeBrandTerms(many)).toHaveLength(BRAND_TERMS_MAX);
  });
  it("parseBrandTerms : null, JSON illisible, mauvaise forme, valide", () => {
    expect(parseBrandTerms(null)).toBeNull();
    expect(parseBrandTerms(undefined)).toBeNull();
    expect(parseBrandTerms("{pas du json")).toEqual([]);
    expect(parseBrandTerms('{"a":1}')).toEqual([]);
    expect(parseBrandTerms("[1,2]")).toEqual([]);
    expect(parseBrandTerms('["Alliance","alliance","a"]')).toEqual(["alliance"]);
    expect(parseBrandTerms("[]")).toEqual([]);
  });
  it("serializeBrandTerms : liste vide → null, sinon JSON assaini", () => {
    expect(serializeBrandTerms([])).toBeNull();
    expect(serializeBrandTerms(["a", " "])).toBeNull();
    expect(serializeBrandTerms(["Alliance Consultants", "alliance"])).toBe('["alliance consultants","alliance"]');
  });
});

describe("suggestBrandTerms", () => {
  it("nom et premier libellé du domaine", () => {
    expect(suggestBrandTerms({ name: "ImmoTopia", domain: "immotopia.cloud" })).toEqual(["immotopia"]);
    expect(suggestBrandTerms({ name: "Alliance Consultants", domain: "www.alliance-consultants.net" })).toEqual(["alliance consultants"]);
    expect(suggestBrandTerms({ name: "Mon agence", domain: "https://www.agence-ci.com/accueil" })).toEqual(["mon agence", "agence ci"]);
    expect(suggestBrandTerms({ name: "", domain: "" })).toEqual([]);
  });
});
