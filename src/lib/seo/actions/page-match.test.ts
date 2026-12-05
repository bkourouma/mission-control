import { describe, expect, it } from "vitest";
import { contentWords, matchExistingPage, pageLabel, pathOf, type KnownPage } from "./page-match";

const audit = (url: string, title: string | null = null, h1: string | null = null): KnownPage => ({ url, title, h1, source: "audit" });

describe("contentWords", () => {
  it("retire accents, mots vides et pluriel simple", () => {
    expect(contentWords("Les écoles de Plomberie à Lyon")).toEqual(["ecole", "plomberie", "lyon"]);
  });
});

describe("pathOf", () => {
  it("chemin sans « / » final, « / » pour l'accueil", () => {
    expect(pathOf("https://exemple.com/tarifs/")).toBe("/tarifs");
    expect(pathOf("https://exemple.com")).toBe("/");
  });
});

describe("matchExistingPage", () => {
  const pages = [
    audit("https://exemple.com/", "Exemple : accueil", "Plomberie et chauffage"),
    audit("https://exemple.com/plomberie-lyon", "Plombier à Lyon", "Plomberie à Lyon"),
    audit("https://exemple.com/chauffage", "Chauffage", "Chauffage au gaz"),
  ];
  it("page d'audit qui contient tous les mots : correspondance sûre", () => {
    const m = matchExistingPage("plomberie lyon", pages);
    expect(m?.level).toBe("sure");
    expect(m?.page.url).toBe("https://exemple.com/plomberie-lyon");
  });
  it("n'utilise jamais l'accueil d'après l'audit", () => {
    expect(matchExistingPage("plomberie et chauffage", [pages[0]!])).toBeNull();
  });
  it("une partie des mots seulement : correspondance proche", () => {
    expect(matchExistingPage("depannage plomberie lyon urgence paris", pages)).toBeNull();
    const near = matchExistingPage("plomberie lyon paris", pages);
    expect(near?.level).toBe("proche");
  });
  it("aucun mot en commun : aucune page", () => {
    expect(matchExistingPage("formation cm1", pages)).toBeNull();
  });
  it("page classée d'après les relevés : sûre ; l'accueil classé : seulement proche", () => {
    expect(matchExistingPage("peinture", [{ url: "https://exemple.com/deco", source: "ranked" }])?.level).toBe("sure");
    expect(matchExistingPage("peinture", [{ url: "https://exemple.com/", source: "ranked" }])?.level).toBe("proche");
  });
  it("la page classée passe avant la page d'audit", () => {
    const m = matchExistingPage("plomberie lyon", [...pages, { url: "https://exemple.com/autre-page", source: "ranked" }]);
    expect(m?.page.url).toBe("https://exemple.com/autre-page");
  });
  it("mot-clé vide : aucune page", () => {
    expect(matchExistingPage("  ", pages)).toBeNull();
  });
});

describe("pageLabel", () => {
  it("chemin pour une page du site, adresse entière sinon", () => {
    expect(pageLabel("https://www.exemple.com/tarifs", "exemple.com")).toBe("/tarifs");
    expect(pageLabel("https://autre.com/x", "exemple.com")).toBe("https://autre.com/x");
  });
});
