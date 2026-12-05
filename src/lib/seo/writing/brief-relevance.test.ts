import { describe, expect, it } from "vitest";
import { brandExclusions, coreKeywordStems, offTopicReason, pageRelevance, registrableLabel } from "./brief-relevance";

const KEYWORD = "bulletin scolaire en ligne";

/** Page de soutien scolaire (cas relevé en production) : « scolaire » et « en ligne », jamais « bulletin ». */
const SOUTIEN = {
  title: "Soutien scolaire à Abidjan : cours à domicile et en ligne | Abicours",
  h1: "Le soutien scolaire à Abidjan",
  text:
    "Abicours accompagne les élèves d'Abidjan avec des répétiteurs qualifiés. Nos cours en ligne et à domicile préparent au BEPC 2027 et au BAC. " +
    "Le soutien scolaire aide votre enfant à progresser en mathématiques, en français et en anglais. ".repeat(15),
};

const BULLETIN = {
  title: "Bulletin scolaire en ligne : publier les notes aux parents",
  h1: "Le bulletin scolaire en ligne",
  text: "Le bulletin est calculé à partir des notes saisies. Les parents consultent le bulletin en ligne. ".repeat(10),
};

describe("pageRelevance", () => {
  it("écarte une page qui ne traite pas le mot-clé (« bulletin » absent)", () => {
    const verdict = pageRelevance(SOUTIEN, KEYWORD);
    expect(verdict.relevant).toBe(false);
    expect(verdict.missing).toEqual(["bulletin"]);
  });

  it("retient une page dont le titre porte l'expression exacte", () => {
    expect(pageRelevance(BULLETIN, KEYWORD)).toEqual({ relevant: true, missing: [] });
  });

  it("retient une page qui traite chaque mot dans le titre, le H1 ou de façon notable dans le texte", () => {
    const page = {
      title: "Logiciel de gestion scolaire",
      h1: null,
      text: "Les bulletins sont édités chaque trimestre. Chaque bulletin reste consultable en ligne, et l'accès en ligne est sécurisé. ".repeat(4),
    };
    expect(pageRelevance(page, KEYWORD).relevant).toBe(true);
  });

  it("une seule mention dans le texte n'est pas notable", () => {
    const page = { title: "Logiciel de gestion scolaire", h1: null, text: "Un bulletin. Tout est en ligne, vraiment en ligne." };
    const verdict = pageRelevance(page, KEYWORD);
    expect(verdict.relevant).toBe(false);
    expect(verdict.missing).toEqual(["bulletin"]);
  });

  it("mots centraux tirés des extraits de Google : « prix plombier lyon » n'exige pas « prix » quand Google ne l'affiche guère", () => {
    const page = { title: "Plombier à Lyon : dépannage rapide", h1: null, text: "Notre plombier intervient vite pour une fuite. ".repeat(10) };
    const snippets = ["Plombier Lyon : dépannage 24h/24", "Plombier à Lyon pas cher", "Tarifs d'un plombier à Lyon", "Prix d'un plombier à Lyon en 2026"];
    expect(coreKeywordStems("prix plombier lyon", snippets)).toEqual(["plombier", "lyon"]);
    expect(pageRelevance(page, "prix plombier lyon", snippets).relevant).toBe(true);
    // Sans extrait, le premier mot significatif (« prix ») est central : la page est écartée.
    expect(coreKeywordStems("prix plombier lyon")).toEqual(["prix"]);
    expect(pageRelevance(page, "prix plombier lyon")).toEqual({ relevant: false, missing: ["prix"] });
  });

  it("« bulletin » central quand Google l'affiche : la page de soutien scolaire reste écartée", () => {
    const snippets = ["Bulletin scolaire en ligne : consulter les notes", "Logiciel de bulletins scolaires", "Édition des bulletins en ligne", "Soutien scolaire à Abidjan | Abicours"];
    expect(coreKeywordStems(KEYWORD, snippets)).toContain("bulletin");
    expect(pageRelevance(SOUTIEN, KEYWORD, snippets).relevant).toBe(false);
  });

  it("au moins la moitié des mots significatifs doit être traitée", () => {
    const page = { title: "Bulletin officiel", h1: null, text: "texte" };
    expect(pageRelevance(page, "bulletin scolaire en ligne gratuit")).toEqual({ relevant: false, missing: ["scolaire", "ligne", "gratuit"] });
    expect(pageRelevance({ ...page, title: "Bulletin scolaire officiel" }, "bulletin scolaire en ligne gratuit").relevant).toBe(true);
  });

  it("un mot-clé sans mot significatif ne permet pas de juger : la page est retenue", () => {
    expect(pageRelevance(SOUTIEN, "de la").relevant).toBe(true);
  });

  it("raison lisible", () => {
    expect(offTopicReason(KEYWORD, ["bulletin"])).toBe("Page écartée : elle ne traite pas « bulletin scolaire en ligne » (mot absent ou trop rare : « bulletin »).");
  });
});

describe("registrableLabel", () => {
  it("garde le nom enregistré, sans www ni deuxième niveau courant", () => {
    expect(registrableLabel("www.abicours.com")).toBe("abicours");
    expect(registrableLabel("blog.ecole-digitale.co.ci")).toBe("ecole-digitale");
    expect(registrableLabel("education.gouv.ci")).toBe("education");
    expect(registrableLabel("localhost")).toBeNull();
  });
});

describe("brandExclusions", () => {
  it("marque d'un seul mot, marque à trait d'union et fin de titre qui correspond au domaine", () => {
    const out = brandExclusions(
      [
        { url: "https://www.abicours.com/soutien", title: "Soutien scolaire | Abicours" },
        { url: "https://ecole-digitale.ci/bulletin", title: "Bulletin – École Digitale" },
        { url: "https://exemple.fr/page", title: "Guide complet - Côte d'Ivoire" },
      ],
      KEYWORD,
    );
    expect(out.stems).toContain("abicour");
    expect(out.stems).toContain("ecoledigital");
    expect(out.phrases.map((p) => p.join(" "))).toContain("ecol digital");
    // « Côte d'Ivoire » ne correspond pas au domaine « exemple » : ce n'est pas une marque.
    expect(out.phrases.map((p) => p.join(" "))).not.toContain("cot ivoir");
  });

  it("n'exclut jamais un mot du mot-clé", () => {
    const out = brandExclusions([{ url: "https://bulletin.ci/x", title: "x" }, { url: "https://bulletin-scolaire.com/x", title: "x" }], KEYWORD);
    expect(out.stems).not.toContain("bulletin");
    expect(out.phrases).toEqual([]);
  });
});
