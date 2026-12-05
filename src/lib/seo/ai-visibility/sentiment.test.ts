import { describe, expect, it } from "vitest";
import { estimateBrandSentiment, sentenceScore, splitSentences } from "./sentiment";

const site = { domain: "exemple-conseil.ci", brandTerms: ["Exemple Conseil"] };
const tone = (text: string) => estimateBrandSentiment(text, site);

describe("estimateBrandSentiment : français", () => {
  it("positive", () => {
    expect(tone("Exemple Conseil est une référence fiable et recommandée à Abidjan.")).toBe("positive");
  });
  it("négative", () => {
    expect(tone("Exemple Conseil est critiqué pour ses délais et ses tarifs chers.")).toBe("negative");
  });
  it("neutre", () => {
    expect(tone("Exemple Conseil propose des audits et des formations.")).toBe("neutral");
  });
  it("négation : « pas fiable » devient négatif, « pas mauvais » positif", () => {
    expect(tone("Exemple Conseil n'est pas fiable.")).toBe("negative");
    expect(tone("Exemple Conseil n'est pas mauvais.")).toBe("positive");
    expect(tone("Exemple Conseil ne propose pas de bonnes options.")).toBe("negative");
    expect(tone("Exemple Conseil, sans problème majeur.")).toBe("positive");
  });
  it("accents et casse ignorés", () => {
    expect(tone("EXEMPLE CONSEIL : EXCELLENT choix, très recommandé.")).toBe("positive");
  });
  it("« plus » seul reste un comparatif, « ne … plus » nie", () => {
    expect(tone("Exemple Conseil est plus fiable que les autres.")).toBe("positive");
    expect(tone("Exemple Conseil n'est plus fiable depuis la crise.")).toBe("negative");
  });
});

describe("estimateBrandSentiment : anglais", () => {
  it("positive, négative, neutre", () => {
    expect(tone("Exemple Conseil is a reliable and highly recommended firm.")).toBe("positive");
    expect(tone("Exemple Conseil is expensive and slow, customers complain.")).toBe("negative");
    expect(tone("Exemple Conseil offers audits in Abidjan.")).toBe("neutral");
  });
  it("négations anglaises", () => {
    expect(tone("Exemple Conseil is not reliable.")).toBe("negative");
    expect(tone("Exemple Conseil isn't a bad option.")).toBe("positive");
    expect(tone("Exemple Conseil doesn't offer good support.")).toBe("negative");
  });
});

describe("estimateBrandSentiment : portée", () => {
  it("seules les phrases qui mentionnent la marque comptent", () => {
    expect(tone("Le marché est mauvais et lent. Exemple Conseil est fiable. Les concurrents sont chers.")).toBe("positive");
  });
  it("le domaine seul suffit", () => {
    expect(tone("Voir exemple-conseil.ci : excellent guide.")).toBe("positive");
  });
  it("plusieurs phrases : somme nette", () => {
    expect(tone("Exemple Conseil est fiable. Exemple Conseil est cher. Exemple Conseil est critiqué.")).toBe("negative");
    expect(tone("Exemple Conseil est fiable. Exemple Conseil est cher.")).toBe("neutral");
  });
  it("aucune mention → null", () => {
    expect(tone("Des acteurs fiables existent sur le marché.")).toBeNull();
    expect(tone("")).toBeNull();
    expect(tone(null as never)).toBeNull();
  });
});

describe("outils", () => {
  it("coupe les phrases sur la ponctuation et les retours à la ligne, pas dans un domaine", () => {
    expect(splitSentences("Voir exemple.com pour plus. Autre phrase !\nTroisième")).toEqual(["Voir exemple.com pour plus.", "Autre phrase !", "Troisième"]);
  });
  it("score net d'une phrase", () => {
    expect(sentenceScore("très bon et fiable")).toBe(2);
    expect(sentenceScore("pas bon")).toBe(-1);
    expect(sentenceScore("rien de particulier")).toBe(0);
  });
});
