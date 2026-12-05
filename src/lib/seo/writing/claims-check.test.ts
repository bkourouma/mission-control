import { describe, expect, it } from "vitest";
import { findUnsourcedClaims, MAX_CLAIMS } from "./claims-check";

const kinds = (html: string, sources: { titre: string; url: string }[] = []) => findUnsourcedClaims(html, sources).map((c) => [c.kind, c.excerpt]);

describe("findUnsourcedClaims", () => {
  it("repère un pourcentage", () => {
    expect(kinds("<p>Le marché a progressé de 35 % en un an.</p>")).toEqual([["pourcentage", "35 %"]]);
    expect(kinds("<p>Environ 12,5 pour cent des foyers.</p>")).toEqual([["pourcentage", "12,5 pour cent"]]);
  });

  it("repère des montants", () => {
    expect(kinds("<p>Le contrat coûte 1 500 € par an.</p>")[0][0]).toBe("montant");
    expect(kinds("<p>Comptez 25 000 FCFA par mois.</p>")[0][0]).toBe("montant");
    expect(kinds("<p>Comptez 25 000 F CFA par mois.</p>")[0][0]).toBe("montant");
    expect(kinds("<p>Une prime de $ 300 est versée.</p>")[0][0]).toBe("montant");
    expect(kinds("<p>Le secteur pèse 3 millions de clients.</p>")).toEqual([["montant", "3 millions"]]);
    expect(kinds("<p>Une facture de 40 euros.</p>")[0][0]).toBe("montant");
  });

  it("repère des dates", () => {
    expect(kinds("<p>La loi date de 2019.</p>")).toEqual([["date", "2019"]]);
    expect(kinds("<p>Elle est entrée en vigueur le 12 mars 2025.</p>")[0][0]).toBe("date");
    expect(kinds("<p>Rendez-vous le 1er mai pour la suite.</p>")[0][0]).toBe("date");
    expect(kinds("<p>Signé le 12/03/2025 par les parties.</p>")).toEqual([["date", "12/03/2025"]]);
  });

  it("repère un nombre significatif mais ignore les petits nombres d'énumération", () => {
    expect(kinds("<p>Plus de 250 agences sont ouvertes.</p>")).toEqual([["nombre", "250"]]);
    expect(kinds("<p>La note moyenne est de 4,5 sur 5.</p>")).toEqual([["nombre", "4,5"]]);
    expect(kinds("<p>Voici 3 conseils pour choisir.</p>")).toEqual([]);
    expect(kinds("<p>Suivez ces 5 étapes simples.</p>")).toEqual([]);
  });

  it("ignore les numéros de liste, les titres et les jetons alphanumériques", () => {
    expect(kinds("<ol><li>1. Comparez les offres</li><li>2) Lisez le contrat</li></ol>")).toEqual([]);
    expect(kinds("<h2>Les 10 chiffres de 2025 : 40 %</h2><p>Texte sans chiffre.</p>")).toEqual([]);
    expect(kinds("<p>Le marché du B2B et la 4G progressent.</p>")).toEqual([]);
    expect(kinds("<p>Depuis le COVID-19, les usages changent.</p>")).toEqual([]);
    expect(kinds("<p>Voir https://exemple.org/page/2025/12345 pour le détail.</p>")).toEqual([]);
  });

  it("considère sourcée une phrase avec un lien web", () => {
    expect(kinds('<p>Le marché a progressé de <a href="https://insee.fr/etude">35 %</a> en un an.</p>')).toEqual([]);
    expect(kinds('<p>Le marché a progressé de 35 % selon <a href="https://insee.fr/etude">cette étude</a>.</p>')).toEqual([]);
  });

  it("un lien interne relatif ne source pas la phrase", () => {
    expect(kinds('<p>Le marché a progressé de 35 % selon <a href="/etude">notre étude</a>.</p>')).toHaveLength(1);
  });

  it("considère sourcée une phrase qui cite le titre ou le domaine d'une source fournie", () => {
    const sources = [
      { titre: "Rapport annuel de l'Autorité", url: "https://autorite.example/rapport" },
      { titre: "", url: "https://www.insee.fr/fr/statistiques" },
    ];
    expect(kinds("<p>Selon le rapport annuel de l’autorité, 35 % des contrats changent.</p>", sources)).toEqual([]);
    expect(kinds("<p>Selon insee.fr, la population atteint 68 millions d'habitants.</p>", sources)).toEqual([]);
    expect(kinds("<p>Selon une étude, 35 % des contrats changent.</p>", sources)).toHaveLength(1);
  });

  it("une seule affirmation par phrase, avec le bon numéro de bloc", () => {
    const claims = findUnsourcedClaims("<h2>Titre</h2><p>Texte simple.</p><p>En 2024, 40 % des clients ont payé 3 000 €. Une seconde phrase sans chiffre.</p>");
    expect(claims).toHaveLength(1);
    expect(claims[0]).toMatchObject({ kind: "pourcentage", blockIndex: 2, excerpt: "40 %" });
    expect(claims[0].sentence).toBe("En 2024, 40 % des clients ont payé 3 000 €.");
  });

  it("borne le nombre de résultats", () => {
    const html = Array.from({ length: 50 }, (_, i) => `<p>Phrase ${i} avec ${20 + i} agences.</p>`).join("");
    expect(findUnsourcedClaims(html)).toHaveLength(MAX_CLAIMS);
  });

  it("contenu vide ou sans chiffre", () => {
    expect(findUnsourcedClaims("")).toEqual([]);
    expect(findUnsourcedClaims("<p>Aucun chiffre ici.</p>")).toEqual([]);
  });
});
