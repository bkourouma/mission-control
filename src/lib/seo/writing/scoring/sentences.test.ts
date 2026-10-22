import { describe, expect, it } from "vitest";
import { splitSentences } from "./sentences";

function split(text: string): string[] {
  return splitSentences(text).map((s) => text.slice(s.start, s.end));
}

describe("splitSentences : cas de base", () => {
  it("texte vide ou blanc : aucune phrase", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("   \n  ")).toEqual([]);
  });

  it("une seule phrase sans ponctuation", () => {
    const text = "  Une assurance voyage protège les départs à l'étranger  ";
    expect(split(text)).toEqual(["Une assurance voyage protège les départs à l'étranger"]);
    const [span] = splitSentences(text);
    expect(span.start).toBe(2);
  });

  it("découpe trois phrases simples avec positions exactes", () => {
    const text = "Le plombier arrive demain. Il apportera un joint neuf ! Faut-il couper l'eau ?";
    const spans = splitSentences(text);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual([
      "Le plombier arrive demain.",
      "Il apportera un joint neuf !",
      "Faut-il couper l'eau ?",
    ]);
    expect(spans[1].start).toBe(text.indexOf("Il apportera"));
  });

  it("n'a jamais de chevauchement et reste dans l'ordre", () => {
    const text = "Un. Deux ! Trois ? Quatre… Cinq. 6. Sept";
    const spans = splitSentences(text);
    for (let i = 1; i < spans.length; i++) expect(spans[i].start).toBeGreaterThanOrEqual(spans[i - 1].end);
    for (const s of spans) expect(s.end).toBeGreaterThan(s.start);
  });
});

describe("splitSentences : terminateurs", () => {
  it("suites de terminateurs", () => {
    expect(split("Vraiment ?! Oui !!! Bon... D'accord…? Soit.")).toEqual([
      "Vraiment ?!",
      "Oui !!!",
      "Bon...",
      "D'accord…?",
      "Soit.",
    ]);
  });

  it("espace insécable avant la ponctuation haute et après le point", () => {
    const text = "Quoi ? Pas possible ! Si. Il revient.";
    expect(split(text)).toEqual(["Quoi ?", "Pas possible !", "Si.", "Il revient."]);
  });

  it("minuscule après le terminateur : pas de frontière", () => {
    expect(split("Il y a du sel, du poivre, etc. et de l'huile. Servez chaud.")).toEqual([
      "Il y a du sel, du poivre, etc. et de l'huile.",
      "Servez chaud.",
    ]);
    expect(split("Quoi ? dit-il. Rien.")).toEqual(["Quoi ? dit-il.", "Rien."]);
    expect(split("Il hésita… puis partit.")).toEqual(["Il hésita… puis partit."]);
  });

  it("etc. suivi d'une majuscule ou d'un chiffre termine la phrase", () => {
    expect(split("Prévoyez farine, sucre, etc. Ensuite, mélangez.")).toEqual([
      "Prévoyez farine, sucre, etc.",
      "Ensuite, mélangez.",
    ]);
    expect(split("Achetez des pommes, etc. 3 kilos suffisent.")).toEqual([
      "Achetez des pommes, etc.",
      "3 kilos suffisent.",
    ]);
  });

  it("chiffre, guillemet ou parenthèse ouvrants après le point : frontière", () => {
    expect(split("C'est fait. 2 jours plus tard. « Allô » dit-il. (Fin.) [Note]")).toEqual([
      "C'est fait.",
      "2 jours plus tard.",
      "« Allô » dit-il.",
      "(Fin.)",
      "[Note]",
    ]);
  });

  it("tiret de dialogue après le point : frontière", () => {
    expect(split("Il entre. — Bonjour. – Salut.")).toEqual(["Il entre.", "— Bonjour.", "– Salut."]);
  });

  it("deux-points et point-virgule ne coupent pas", () => {
    expect(split("Voici la liste : farine ; sucre ; œufs. Fin.")).toEqual(["Voici la liste : farine ; sucre ; œufs.", "Fin."]);
  });

  it("le texte se termine par un terminateur sans espace", () => {
    expect(split("Un. Deux.")).toEqual(["Un.", "Deux."]);
  });

  it("points de suspension seuls en fin : span écarté", () => {
    expect(split("Quoi ? Pas possible ! … ")).toEqual(["Quoi ?", "Pas possible !"]);
    expect(split("…")).toEqual([]);
    expect(split("—")).toEqual([]);
  });
});

describe("splitSentences : abréviations", () => {
  it("M. Martin et Cie.", () => {
    const text =
      "M. Martin habite au 12 rue de la Paix. Il travaille chez Dupont & Cie. depuis 3,5 ans. Quoi ? Pas possible ! … ";
    expect(split(text)).toEqual([
      "M. Martin habite au 12 rue de la Paix.",
      "Il travaille chez Dupont & Cie. depuis 3,5 ans.",
      "Quoi ?",
      "Pas possible !",
    ]);
  });

  it("titres et civilités, même suivis d'une majuscule", () => {
    expect(split("Mme. Durand et Mlle. Petit ont vu le Dr. Bernard et le Pr. Lemoine. MM. Leroy sont partis.")).toEqual([
      "Mme. Durand et Mlle. Petit ont vu le Dr. Bernard et le Pr. Lemoine.",
      "MM. Leroy sont partis.",
    ]);
    expect(split("Voir Mgr. Dupuis, St. Pierre, Ste. Anne et Me. Lopez. Fin.")).toEqual([
      "Voir Mgr. Dupuis, St. Pierre, Ste. Anne et Me. Lopez.",
      "Fin.",
    ]);
  });

  it("comparaison insensible à la casse et aux accents", () => {
    expect(split("Voir tél. Dupont, réf. Martin, éd. Gallimard et sté. Durand. Fin.")).toEqual([
      "Voir tél. Dupont, réf. Martin, éd. Gallimard et sté. Durand.",
      "Fin.",
    ]);
    expect(split("Le MAX. Dupont arrive.")).toEqual(["Le MAX. Dupont arrive."]);
  });

  it("abréviations de références", () => {
    expect(split("Voir fig. 3, p. 12, pp. 15-20 et vol. 2 (cf. Dupont, art. 5, chap. 2, sect. 4).")).toEqual([
      "Voir fig. 3, p. 12, pp. 15-20 et vol. 2 (cf. Dupont, art. 5, chap. 2, sect. 4).",
    ]);
    expect(split("Livraison no. 4 et n° 5, env. 10 min. Environ.")).toEqual([
      "Livraison no. 4 et n° 5, env. 10 min. Environ.",
    ]);
  });

  it("J.-C., av. et apr.", () => {
    expect(split("Rome fut fondée en 753 av. J.-C. Dupont, puis Auguste apr. J.-C. Jules est parti.")).toEqual([
      "Rome fut fondée en 753 av. J.-C. Dupont, puis Auguste apr. J.-C. Jules est parti.",
    ]);
  });

  it("sigles à points et initiales", () => {
    expect(split("Il a vécu aux U.S.A. Ensuite il a pris la S.N.C.F. Dubois est content.")).toEqual([
      "Il a vécu aux U.S.A. Ensuite il a pris la S.N.C.F. Dubois est content.",
    ]);
    expect(split("La société S.A.R.L. Martin ferme. Rendez-vous à 10 h a.m. Venez.")).toEqual([
      "La société S.A.R.L. Martin ferme.",
      "Rendez-vous à 10 h a.m. Venez.",
    ]);
    expect(split("Contactez J. Dupont demain. Merci.")).toEqual(["Contactez J. Dupont demain.", "Merci."]);
  });

  it("une abréviation ne coupe pas, mais un mot normal oui", () => {
    expect(split("Il part en avion. Elle reste.")).toEqual(["Il part en avion.", "Elle reste."]);
    expect(split("Pensez à l'arrêt. Il est beau.")).toEqual(["Pensez à l'arrêt.", "Il est beau."]);
  });
});

describe("splitSentences : nombres, adresses et ordinaux", () => {
  it("décimaux et dates ne coupent pas", () => {
    expect(split("Le prix passe de 3.5 à 4.2 euros. Le 12.05.2026, il paie 1 234,56 € et 3,5 millions. Fin.")).toEqual([
      "Le prix passe de 3.5 à 4.2 euros.",
      "Le 12.05.2026, il paie 1 234,56 € et 3,5 millions.",
      "Fin.",
    ]);
  });

  it("une date ou un nombre en fin de phrase coupe", () => {
    expect(split("Départ le 12.05.2026. Retour le 20.05.2026. Bon voyage.")).toEqual([
      "Départ le 12.05.2026.",
      "Retour le 20.05.2026.",
      "Bon voyage.",
    ]);
  });

  it("ordinal en tête de phrase", () => {
    expect(split("1. Titre de la section")).toEqual(["1. Titre de la section"]);
    expect(split("Étapes : 1. Préparer 2. Cuire.")).toEqual(["Étapes : 1.", "Préparer 2.", "Cuire."]);
  });

  it("adresses web et courriels", () => {
    expect(
      split("Visitez www.exemple.fr pour tout savoir. Écrivez à nom@site.fr ou sur https://exemple.fr/devis?id=1.5 dès maintenant."),
    ).toEqual([
      "Visitez www.exemple.fr pour tout savoir.",
      "Écrivez à nom@site.fr ou sur https://exemple.fr/devis?id=1.5 dès maintenant.",
    ]);
  });

  it("adresse en fin de phrase suivie d'une majuscule", () => {
    expect(split("Rendez-vous sur www.exemple.fr. Merci.")).toEqual(["Rendez-vous sur www.exemple.fr.", "Merci."]);
  });
});

describe("splitSentences : guillemets et dialogues", () => {
  it("guillemets français : fermant après le point", () => {
    expect(split("« Bonjour. » Il sourit.")).toEqual(["« Bonjour. »", "Il sourit."]);
    expect(split("« Bonjour. » Il sourit.")).toEqual(["« Bonjour. »", "Il sourit."]);
  });

  it("guillemets français : incise, une seule phrase", () => {
    expect(split("« Bonjour ! » dit-il.")).toEqual(["« Bonjour ! » dit-il."]);
    expect(split("« Bonjour ! » dit-il en riant.")).toEqual(["« Bonjour ! » dit-il en riant."]);
  });

  it("guillemets droits et typographiques", () => {
    expect(split('Il dit "oui." Elle répond “non.” Il rit.')).toEqual(['Il dit "oui."', "Elle répond “non.”", "Il rit."]);
    expect(split("Elle a dit : « Venez demain. » Ils sont venus.")).toEqual([
      "Elle a dit : « Venez demain. »",
      "Ils sont venus.",
    ]);
  });

  it("parenthèse fermante après le point", () => {
    expect(split("Il est parti (sans prévenir.) Elle est restée.")).toEqual([
      "Il est parti (sans prévenir.)",
      "Elle est restée.",
    ]);
    expect(split("Le tarif est fixe (voir ci-dessous). Appelez-nous.")).toEqual([
      "Le tarif est fixe (voir ci-dessous).",
      "Appelez-nous.",
    ]);
  });

  it("dialogue avec tirets", () => {
    expect(split("— Tu viens ? — Oui, j'arrive. — Alors dépêche-toi !")).toEqual([
      "— Tu viens ?",
      "— Oui, j'arrive.",
      "— Alors dépêche-toi !",
    ]);
  });

  it("apostrophe typographique et accents", () => {
    expect(split("L’hôtel était complet. Éléonore a dû chercher ailleurs. À Nice ?")).toEqual([
      "L’hôtel était complet.",
      "Éléonore a dû chercher ailleurs.",
      "À Nice ?",
    ]);
  });
});

describe("splitSentences : sauts de ligne", () => {
  it("un saut de ligne est toujours une frontière", () => {
    const text = "Première ligne sans point\nseconde ligne en minuscule.\n\nTroisième.";
    expect(split(text)).toEqual(["Première ligne sans point", "seconde ligne en minuscule.", "Troisième."]);
  });

  it("positions exactes avec \\n et espaces de bord", () => {
    const text = "  Un.  \n  Deux. Trois.  ";
    const spans = splitSentences(text);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(["Un.", "Deux.", "Trois."]);
    expect(spans[1].start).toBe(text.indexOf("Deux"));
  });

  it("gère les fins de ligne \\r", () => {
    expect(split("Un.\r\nDeux.")).toEqual(["Un.", "Deux."]);
  });
});

describe("splitSentences : textes réalistes et performance", () => {
  const paragraphe =
    "L'assurance voyage couvre les frais médicaux à l'étranger, mais pas toujours l'annulation. Avant de partir, vérifiez les plafonds (env. 150 000 €) et la franchise. " +
    "Mme. Lefèvre, conseillère chez Dupont & Cie., rappelle qu'il faut conserver les factures. Pourquoi ? Parce que le remboursement en dépend ! " +
    "Le contrat n° 4521 a été signé le 12.05.2026 ; il prend effet le lendemain. Pour plus d'informations, écrivez à contact@assurance-exemple.fr. ";

  it("découpe un paragraphe réaliste en 7 phrases", () => {
    const sentences = split(paragraphe);
    expect(sentences).toHaveLength(7);
    expect(sentences[1]).toContain("(env. 150 000 €)");
    expect(sentences[2]).toContain("Cie.");
    expect(sentences[5]).toContain("12.05.2026 ; il prend effet le lendemain.");
    expect(sentences[6]).toMatch(/contact@assurance-exemple\.fr\.$/);
  });

  it("3 000 mots en quelques millisecondes (moins de 100 ms, marge de charge)", () => {
    const text = paragraphe.repeat(50);
    expect(text.split(/\s+/).length).toBeGreaterThan(3000);
    splitSentences(text); // échauffement
    const begin = performance.now();
    const spans = splitSentences(text);
    const elapsed = performance.now() - begin;
    expect(spans.length).toBe(7 * 50);
    expect(elapsed).toBeLessThan(100); // 3 ms visées au repos ; grande marge pour la suite complète lancée en parallèle
  });
});

describe("splitSentences : suites de terminateurs (durée linéaire)", () => {
  // Régression : le parcours des terminateurs séparés par des espaces était quadratique (plusieurs secondes).
  const cases: [string, string][] = [
    ["point espace x 20 000", ". ".repeat(20_000)],
    ["points de suspension x 10 000", "... ".repeat(10_000)],
    ["?! x 10 000", "?! ".repeat(10_000)],
    ["suite avec une phrase à la fin", `${". ".repeat(20_000)}Voici une vraie phrase.`],
    ["suite avec une minuscule à la fin", `${". ".repeat(20_000)}et la suite continue`],
  ];

  for (const [name, text] of cases) {
    it(`reste sous 500 ms : ${name}`, () => {
      const begin = performance.now();
      const spans = splitSentences(text);
      const elapsed = performance.now() - begin;
      expect(elapsed).toBeLessThan(500);
      for (const span of spans) expect(span.end).toBeGreaterThan(span.start);
    });
  }

  it("garde la phrase qui suit une longue suite de terminateurs", () => {
    const text = `${". ".repeat(5000)}Voici une vraie phrase.`;
    const spans = splitSentences(text);
    expect(spans.map((s) => text.slice(s.start, s.end))).toContain("Voici une vraie phrase.");
  });

  it("donne le même découpage qu'avant sur une suite courte", () => {
    const text = "Bonjour. . . Quoi ? ! Oui... . Merci.";
    const spans = splitSentences(text).map((s) => text.slice(s.start, s.end));
    expect(spans.some((t) => t.includes("Bonjour"))).toBe(true);
    expect(spans.some((t) => t.includes("Merci."))).toBe(true);
  });
});
