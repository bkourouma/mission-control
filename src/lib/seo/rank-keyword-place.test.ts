import { describe, expect, it } from "vitest";
import {
  alreadyTrackedMessage,
  countryPhrase,
  hasOwnPlace,
  keywordPlacePhrase,
  ONE_PLACE_AT_A_TIME,
  trackedConflictMessage,
  type TrackedKeywordPlace,
} from "@/lib/seo/rank-keyword-place";

const CI = { country: "ci", countryLabel: "Côte d'Ivoire", locationCode: 2384 };

describe("lieu d'un mot-clé, en français", () => {
  it("pays du site avec son article ; pays inconnu : « le pays du site »", () => {
    expect(countryPhrase("ci", "Côte d'Ivoire")).toBe("la Côte d'Ivoire");
    expect(countryPhrase("SN", "Sénégal")).toBe("le Sénégal");
    expect(countryPhrase("us", "États-Unis")).toBe("les États-Unis");
    expect(countryPhrase("mg", "Madagascar")).toBe("Madagascar");
    expect(countryPhrase("zz", "ZZ")).toBe("le pays du site");
    expect(countryPhrase("", "")).toBe("le pays du site");
  });

  it("lieu propre = code différent de celui du pays du site", () => {
    expect(hasOwnPlace({ locationCode: null, locationLabel: null }, CI)).toBe(false);
    expect(hasOwnPlace({ locationCode: 2384, locationLabel: "Côte d'Ivoire" }, CI)).toBe(false);
    expect(hasOwnPlace({ locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }, CI)).toBe(true);
  });

  it("phrase du lieu suivi : pays du site, ou libellé de la ville (code à défaut)", () => {
    expect(keywordPlacePhrase({ locationCode: null, locationLabel: null }, CI)).toBe("la Côte d'Ivoire");
    expect(keywordPlacePhrase({ locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }, CI)).toBe("Abidjan, Côte d'Ivoire");
    expect(keywordPlacePhrase({ locationCode: 1001, locationLabel: "  " }, CI)).toBe("Lieu 1001");
  });

  it("message : lieu suivi, puis la limite actuelle si le lieu demandé est différent", () => {
    expect(alreadyTrackedMessage("la Côte d'Ivoire", false)).toBe("Ce mot-clé est déjà suivi pour la Côte d'Ivoire.");
    expect(alreadyTrackedMessage("la Côte d'Ivoire", true)).toBe(
      "Ce mot-clé est déjà suivi pour la Côte d'Ivoire. Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.",
    );
  });
});

describe("trackedConflictMessage (formulaire d'ajout, avant l'envoi)", () => {
  const tracked: TrackedKeywordPlace[] = [
    { query: "agence web", place: "la Côte d'Ivoire", ownPlace: false },
    { query: "agence seo", place: "Abidjan, Côte d'Ivoire", ownPlace: true },
  ];

  it("mot-clé non suivi : aucun refus, quelle que soit la ville", () => {
    expect(trackedConflictMessage("agence immo", "", tracked)).toBeNull();
    expect(trackedConflictMessage("agence immo", "Abidjan", tracked)).toBeNull();
  });

  it("suivi pour la Côte d'Ivoire puis demandé pour Abidjan : refus explicite (constat de production)", () => {
    expect(trackedConflictMessage("agence web", "Abidjan", tracked)).toBe(`Ce mot-clé est déjà suivi pour la Côte d'Ivoire. ${ONE_PLACE_AT_A_TIME}`);
  });

  it("suivi pour Abidjan puis demandé pour tout le pays (ville vide) : refus explicite", () => {
    expect(trackedConflictMessage("agence seo", "", tracked)).toBe(`Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire. ${ONE_PLACE_AT_A_TIME}`);
  });

  it("doublon exact (même lieu) : « déjà suivi pour … », sans renvoi vers la fiche", () => {
    expect(trackedConflictMessage("agence web", "  ", tracked)).toBe("Ce mot-clé est déjà suivi pour la Côte d'Ivoire.");
    expect(trackedConflictMessage("agence seo", "abidjan", tracked)).toBe("Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire.");
    expect(trackedConflictMessage("agence seo", "ABIDJAN, Côte d’Ivoire", tracked)).toBe("Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire.");
  });

  it("suivi pour Abidjan puis demandé pour Bouaké : refus explicite", () => {
    expect(trackedConflictMessage("agence seo", "Bouaké", tracked)).toContain(ONE_PLACE_AT_A_TIME);
  });
});
