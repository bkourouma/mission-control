import { describe, expect, it } from "vitest";
import {
  addedPlacesNotice,
  alreadyTrackedMessage,
  anotherPlaceNotice,
  ownPlaceLabel,
  sitePlaceName,
  countryPhrase,
  EACH_PLACE_COUNTS,
  hasOwnPlace,
  keywordPlacePhrase,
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

  it("message « déjà suivi » : le lieu suivi, sans renvoi vers la fiche", () => {
    expect(alreadyTrackedMessage("la Côte d'Ivoire")).toBe("Ce mot-clé est déjà suivi pour la Côte d'Ivoire.");
  });
});

describe("addedPlacesNotice (lieu de plus pour un mot-clé déjà suivi ailleurs)", () => {
  it("aucun : pas de notice", () => {
    expect(addedPlacesNotice([])).toBeUndefined();
  });

  it("un seul : lieu ajouté, lieux qui restent suivis, rappel du coût", () => {
    expect(addedPlacesNotice([{ query: "agence web", place: "Abidjan, Côte d'Ivoire", others: ["la Côte d'Ivoire"] }])).toBe(
      `« agence web » est ajouté pour Abidjan, Côte d'Ivoire ; il reste suivi pour la Côte d'Ivoire. ${EACH_PLACE_COUNTS}`,
    );
    expect(addedPlacesNotice([{ query: "agence web", place: "Bouaké, Côte d'Ivoire", others: ["la Côte d'Ivoire", "Abidjan, Côte d'Ivoire"] }])).toContain(
      "il reste suivi pour la Côte d'Ivoire et Abidjan, Côte d'Ivoire.",
    );
  });

  it("plusieurs : un compte, les premiers cités, puis « et N autres »", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ query: `mot ${i}`, place: "Abidjan, Côte d'Ivoire", others: ["la Côte d'Ivoire"] }));
    const text = addedPlacesNotice(many)!;
    expect(text.startsWith("7 mots-clés déjà suivis dans un autre lieu sont ajoutés pour un lieu de plus (« mot 0 » pour Abidjan, Côte d'Ivoire,")).toBe(true);
    expect(text).toContain("et 2 autres) ; les autres lieux restent suivis.");
    expect(text.endsWith(EACH_PLACE_COUNTS)).toBe(true);
    expect(addedPlacesNotice(many.slice(0, 2))).toContain("(« mot 0 » pour Abidjan, Côte d'Ivoire et « mot 1 » pour Abidjan, Côte d'Ivoire)");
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

  it("suivi pour la Côte d'Ivoire puis demandé pour Abidjan : accepté (un lieu de plus, décision H70)", () => {
    expect(trackedConflictMessage("agence web", "Abidjan", tracked)).toBeNull();
  });

  it("suivi pour Abidjan puis demandé pour tout le pays (ville vide) : accepté", () => {
    expect(trackedConflictMessage("agence seo", "", tracked)).toBeNull();
  });

  it("suivi pour Abidjan puis demandé pour Bouaké : accepté", () => {
    expect(trackedConflictMessage("agence seo", "Bouaké", tracked)).toBeNull();
  });

  it("même lieu : « déjà suivi pour … »", () => {
    expect(trackedConflictMessage("agence web", "  ", tracked)).toBe("Ce mot-clé est déjà suivi pour la Côte d'Ivoire.");
    expect(trackedConflictMessage("agence seo", "abidjan", tracked)).toBe("Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire.");
    expect(trackedConflictMessage("agence seo", "ABIDJAN, Côte d’Ivoire", tracked)).toBe("Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire.");
  });

  it("requête suivie dans deux lieux : refus seulement pour l'un des deux", () => {
    const both: TrackedKeywordPlace[] = [...tracked, { query: "agence web", place: "Abidjan, Côte d'Ivoire", ownPlace: true }];
    expect(trackedConflictMessage("agence web", "", both)).toBe("Ce mot-clé est déjà suivi pour la Côte d'Ivoire.");
    expect(trackedConflictMessage("agence web", "Abidjan", both)).toBe("Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire.");
    expect(trackedConflictMessage("agence web", "Bouaké", both)).toBeNull();
  });
});

describe("avis avant l'envoi : un lieu de plus (anotherPlaceNotice)", () => {
  const tracked: TrackedKeywordPlace[] = [
    { query: "agence web", place: "la Côte d'Ivoire", ownPlace: false },
    { query: "agence seo", place: "Abidjan, Côte d'Ivoire", ownPlace: true },
  ];

  it("suivi dans une ville, ajouté SANS ville : annonce le suivi de plus au lieu du site, compté et facturé", () => {
    expect(anotherPlaceNotice("agence seo", "", tracked, "la Côte d'Ivoire")).toBe(
      `« agence seo » est déjà suivi pour Abidjan, Côte d'Ivoire : l'ajouter pour la Côte d'Ivoire crée un suivi de plus. ${EACH_PLACE_COUNTS}`,
    );
    // Lieu du site inconnu de l'écran : formule neutre.
    expect(anotherPlaceNotice("agence seo", " ", tracked)).toContain("l'ajouter pour le pays du site crée un suivi de plus.");
  });

  it("suivi au lieu du site, ajouté pour une ville : annonce le suivi de plus pour cette ville", () => {
    expect(anotherPlaceNotice("agence web", "Abidjan", tracked, "la Côte d'Ivoire")).toBe(
      `« agence web » est déjà suivi pour la Côte d'Ivoire : l'ajouter pour Abidjan crée un suivi de plus. ${EACH_PLACE_COUNTS}`,
    );
  });

  it("même lieu (refus affiché à la place), requête inconnue ou champ vide : aucun avis", () => {
    expect(anotherPlaceNotice("agence web", "", tracked, "la Côte d'Ivoire")).toBeNull();
    expect(anotherPlaceNotice("agence seo", "abidjan", tracked, "la Côte d'Ivoire")).toBeNull();
    expect(anotherPlaceNotice("agence immo", "Abidjan", tracked, "la Côte d'Ivoire")).toBeNull();
    expect(anotherPlaceNotice("", "", tracked, "la Côte d'Ivoire")).toBeNull();
  });

  it("suivi dans deux lieux, demandé pour un troisième : les deux lieux sont cités", () => {
    const both: TrackedKeywordPlace[] = [...tracked, { query: "agence web", place: "Abidjan, Côte d'Ivoire", ownPlace: true }];
    expect(anotherPlaceNotice("agence web", "Bouaké", both, "la Côte d'Ivoire")).toContain("déjà suivi pour la Côte d'Ivoire et Abidjan, Côte d'Ivoire : l'ajouter pour Bouaké");
  });
});

describe("libellé du lieu propre et nom du lieu du site", () => {
  it("lieu propre : son libellé ; lieu du site ou code du pays du site : null", () => {
    expect(ownPlaceLabel({ locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }, CI)).toBe("Abidjan, Côte d'Ivoire");
    expect(ownPlaceLabel({ locationCode: 1001, locationLabel: null }, CI)).toBe("Lieu 1001");
    expect(ownPlaceLabel({ locationCode: null, locationLabel: null }, CI)).toBeNull();
    expect(ownPlaceLabel({ locationCode: 2384, locationLabel: "Côte d'Ivoire" }, CI)).toBeNull();
  });

  it("nom du lieu du site sans article ; pays inconnu : « Pays du site »", () => {
    expect(sitePlaceName(CI)).toBe("Côte d'Ivoire");
    expect(sitePlaceName({ country: "zz", countryLabel: "ZZ" })).toBe("Pays du site");
  });
});
