import { describe, expect, it } from "vitest";
import { EMPTY_WRITING_PROFILE, type SiteWritingProfile } from "@/lib/seo/writing/types";
import {
  addAvoidWords,
  avoidCountText,
  charCounter,
  dedupeWords,
  fieldCounter,
  formToProfile,
  isProfileDirty,
  profileToForm,
  removeAvoidWord,
  savedMessage,
  splitAvoidInput,
  validateProfile,
} from "./profile-logic";

const SAVED: SiteWritingProfile = {
  activity: "Boutique de running",
  audience: "Coureurs débutants",
  tone: 4,
  avoidWords: ["pas cher", "incroyable"],
  instructions: "Toujours vouvoyer.",
};

describe("conversion fiche et formulaire", () => {
  it("aller-retour sans perte", () => {
    // L'auteur est toujours envoyé (chaîne vide = effacer côté serveur).
    expect(formToProfile(profileToForm(SAVED))).toEqual({ ...SAVED, authorName: "", authorBio: "" });
  });
  it("nettoie les espaces et les doublons", () => {
    const form = { ...profileToForm(SAVED), activity: "  A  ", avoidWords: ["Gratuit", "gratuit", "  ", "offre  spéciale"] };
    expect(formToProfile(form)).toMatchObject({ activity: "A", avoidWords: ["Gratuit", "offre spéciale"] });
  });
  it("ne partage pas le tableau d'origine", () => {
    const form = profileToForm(SAVED);
    form.avoidWords.push("x");
    expect(SAVED.avoidWords).toHaveLength(2);
  });
});

describe("mots à éviter", () => {
  it("découpe par virgules, points-virgules et sauts de ligne", () => {
    expect(splitAvoidInput("a, b;c\nd\r\n  ,, e ")).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("ajoute sans doublon, casse ignorée", () => {
    const r = addAvoidWords(["Pas cher"], "pas cher, luxe, Luxe");
    expect(r.words).toEqual(["Pas cher", "luxe"]);
    expect(r.notice).toBeNull();
  });
  it("refuse les mots trop longs", () => {
    const long = "x".repeat(61);
    const r = addAvoidWords([], `${long}, ok`);
    expect(r.words).toEqual(["ok"]);
    expect(r.notice).toBe("Un mot à éviter ne peut pas dépasser 60 caractères.");
    expect(addAvoidWords([], `${long},${long}y`).notice).toBe("2 mots dépassent 60 caractères et n'ont pas été ajoutés.");
    expect(addAvoidWords([], "x".repeat(60)).words).toHaveLength(1);
  });
  it("limite à 50 mots", () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `mot${i}`);
    const r = addAvoidWords(fifty, "encore");
    expect(r.words).toHaveLength(50);
    expect(r.notice).toBe("Vous pouvez indiquer 50 mots à éviter au plus.");
    const many = addAvoidWords([], fifty.join(",") + ",mot-51");
    expect(many.words).toHaveLength(50);
    expect(many.notice).not.toBeNull();
  });
  it("retire un mot et compte", () => {
    expect(removeAvoidWord(["a", "b"], "a")).toEqual(["b"]);
    expect(avoidCountText(3)).toBe("3 / 50");
    expect(dedupeWords(["A", "a", "b"])).toEqual(["A", "b"]);
  });
});

describe("compteurs", () => {
  it("caractères restants et dépassement", () => {
    expect(charCounter("abc", 10)).toMatchObject({ used: 3, remaining: 7, over: false, text: "3 / 10", announce: "7 caractères restants" });
    expect(charCounter("abcdefghij", 10).announce).toBe("0 caractère restant");
    expect(charCounter("a".repeat(12), 10)).toMatchObject({ remaining: -2, over: true, announce: "2 caractères en trop" });
    expect(charCounter("a".repeat(11), 10).announce).toBe("1 caractère en trop");
  });
  it("limites par champ", () => {
    const form = { ...profileToForm(EMPTY_WRITING_PROFILE), instructions: "abc" };
    expect(fieldCounter(form, "instructions")).toMatchObject({ limit: 2000, remaining: 1997 });
    expect(fieldCounter(form, "activity").limit).toBe(500);
    expect(fieldCounter(form, "audience").limit).toBe(500);
  });
});

describe("validateProfile", () => {
  it("accepte une fiche vide", () => {
    const r = validateProfile(profileToForm(EMPTY_WRITING_PROFILE));
    expect(r.ok).toBe(true);
  });
  it("messages français par champ", () => {
    const form = { ...profileToForm(SAVED), activity: "a".repeat(501), instructions: "b".repeat(2001), avoidWords: ["z".repeat(61)] };
    const r = validateProfile(form);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.activity).toBe("L'activité ne peut pas dépasser 500 caractères.");
      expect(r.errors.instructions).toBe("Les consignes ne peuvent pas dépasser 2000 caractères.");
      expect(r.errors.avoidWords).toBe("Un mot à éviter ne peut pas dépasser 60 caractères.");
      expect(r.errors.audience).toBeUndefined();
    }
  });
});

describe("modifications non enregistrées", () => {
  it("identique : pas de modification", () => {
    expect(isProfileDirty(profileToForm(SAVED), SAVED)).toBe(false);
  });
  it("espaces de bord ignorés", () => {
    expect(isProfileDirty({ ...profileToForm(SAVED), activity: " Boutique de running " }, SAVED)).toBe(false);
  });
  it("détecte un changement de texte, de ton ou de mots", () => {
    expect(isProfileDirty({ ...profileToForm(SAVED), audience: "Autre" }, SAVED)).toBe(true);
    expect(isProfileDirty({ ...profileToForm(SAVED), tone: 2 }, SAVED)).toBe(true);
    expect(isProfileDirty({ ...profileToForm(SAVED), avoidWords: ["pas cher"] }, SAVED)).toBe(true);
    expect(isProfileDirty({ ...profileToForm(SAVED), avoidWords: ["incroyable", "pas cher"] }, SAVED)).toBe(true);
  });
});

describe("savedMessage", () => {
  it("heure sur deux chiffres", () => {
    expect(savedMessage(new Date(2026, 9, 22, 14, 32))).toBe("Fiche enregistrée à 14:32");
    expect(savedMessage(new Date(2026, 9, 22, 9, 5))).toBe("Fiche enregistrée à 09:05");
  });
});

describe("auteur par défaut", () => {
  it("lit et envoie l'auteur, chaîne vide pour effacer", () => {
    const withAuthor = { ...SAVED, authorName: "Awa Koné", authorBio: "Courtière." };
    expect(profileToForm(withAuthor)).toMatchObject({ authorName: "Awa Koné", authorBio: "Courtière." });
    const cleared = formToProfile({ ...profileToForm(withAuthor), authorName: "  ", authorBio: "" });
    expect(cleared.authorName).toBe("");
    expect(cleared.authorBio).toBe("");
  });
  it("compteurs bornés par PUBLICATION_LIMITS, validation et modifications", () => {
    const form = profileToForm(SAVED);
    expect(fieldCounter(form, "authorName").limit).toBe(120);
    expect(fieldCounter(form, "authorBio").limit).toBe(1000);
    const bad = validateProfile({ ...form, authorName: "x".repeat(121) });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.authorName).toContain("120");
    expect(isProfileDirty({ ...form, authorName: "Awa" }, SAVED)).toBe(true);
    expect(isProfileDirty({ ...form, authorBio: "  " }, SAVED)).toBe(false);
  });
});
