import { describe, expect, it } from "vitest";
import { normalizeText } from "./normalize";
import { analyzeSentenceTone, FAR_SENTENCES_MAX, scoreTone, toneFromRaw, type SentenceTone } from "./tone";
import { FAMILIAR_PHRASES, FAMILIAR_WORDS, FORMAL_PHRASES, FORMAL_WORDS, STRONG_SLANG_WORDS } from "./tone-lexicon";
import { countWords, type ToneLevel } from "../types";

function levelOf(text: string): number {
  return analyzeSentenceTone(text).level;
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function toSentences(text: string): { text: string; tone: SentenceTone }[] {
  return splitSentences(text).map((s) => ({ text: s, tone: analyzeSentenceTone(s) }));
}

function paragraphLevel(text: string): number {
  return scoreTone(toSentences(text), 3).score.level;
}

const LEVEL_1 = [
  "Tu vas adorer ce bouquin, franchement !",
  "Franchement, j'ai testé la bagnole du voisin et c'est ouf, un vrai truc de malade !!",
  "Ben je sais pas, mais ça marche nickel sur mon vieux PC :)",
  "Du coup, on a bossé tout le week-end et le boulot est enfin fini.",
  "Ton plombier te dira que c'est un truc vachement simple à régler.",
  "Ben franchement, c'est vachement galère de trouver un bon plombier, non ?",
  "Ouais, c'est carrément nickel, on s'est régalés grave.",
  "T'as vu ce truc ? Il est trop bien, j'te jure.",
  "Je sais pas trop quoi te dire, ça dépend de ton budget...",
];

const LEVEL_2 = [
  "Tu peux préparer cette recette en vingt minutes seulement.",
  "Ce petit resto est vraiment sympa, surtout le midi.",
  "Tu verras, la plage est à dix minutes à pied de l'hôtel.",
  "Pour ton voyage, pense à prendre une assurance annulation.",
  "Cette appli est super pratique.",
  "Le boulot de plombier demande beaucoup de patience.",
  "Mon pote a rénové sa cuisine en deux week-ends.",
];

const LEVEL_3 = [
  "Cette recette se prépare en vingt minutes.",
  "Le tarif comprend le transport et l'hébergement de deux nuits.",
  "La visite dure environ deux heures et commence devant la mairie.",
  "Le sentier longe la rivière avant de rejoindre le village.",
  "Les travaux de rénovation débuteront au mois de mars.",
  "Faites réchauffer le lait avant d'ajouter la farine.",
  "Le studio est situé au deuxième étage d'un immeuble récent.",
  "Vous pouvez consulter votre contrat à tout moment depuis votre espace client.",
];

const LEVEL_4 = [
  "Toutefois, vous pouvez consulter votre dossier à tout moment.",
  "Cependant, vous pouvez modifier votre réservation jusqu'à la veille du départ.",
  "Les modalités de remboursement figurent dans le contrat remis à la souscription.",
  "Il convient de souscrire cette garantie avant votre départ.",
  "Toutefois, la garantie s'applique à l'ensemble des assurés.",
  "L'assuré doit, en outre, déclarer le sinistre dans un délai de cinq jours.",
  "Cependant, la prime est révisée chaque année.",
];

const LEVEL_5 = [
  "Cependant, il convient de vérifier préalablement les modalités de résiliation prévues au contrat.",
  "Lesdites garanties demeurent acquises, moyennant le paiement préalable de la prime, dès lors que les conditions ci-après sont remplies.",
  "Nonobstant les dispositions précédentes, le souscripteur demeure tenu, par conséquent, de régler la prime afférente à l'exercice écoulé.",
  "Eu égard aux circonstances, il appert que lesdits manquements, lesquels ont été constatés ultérieurement, justifient la résiliation.",
  "Le souscripteur s'engage à communiquer, ultérieurement et par écrit, toute modification susceptible d'affecter les déclarations initiales, nonobstant les dispositions contraires.",
  "Dans le cadre de leur mission, les membres de la commission s'engagent solennellement à préserver, au sein de l'institution, les prérogatives de chacun, quoique les circonstances puissent, ultérieurement, requérir davantage de vigilance.",
];

const BLOG_PARAGRAPH = `Franchement, changer un robinet, c'est vachement moins galère que tu l'imagines ! Tu as juste besoin d'une clé à molette, d'un peu de patience et d'une bonne dose de bonne humeur. Moi, j'ai fait ça un dimanche matin, avec mon pote Karim, et on a bouclé le boulot en une heure. Ben oui, c'est pas sorcier ! Avant de commencer, coupe l'eau, sinon tu vas te retrouver avec une belle piscine dans ta cuisine. Ensuite, dévisse l'ancien robinet, nettoie bien le plan de travail, et visse le nouveau sans trop forcer. Voilà, c'est nickel, et tu as économisé une centaine d'euros :)`;

const SALES_PARAGRAPH = `Vous recherchez une assurance voyage adaptée à votre budget ? Nous vous proposons des garanties complètes, ainsi qu'un service client disponible à tout moment. Votre dossier est traité en quelques minutes, et vous recevez votre attestation par courriel. Vous pouvez également modifier votre contrat depuis votre espace personnel. Nos conseillers restent à votre écoute pour répondre à vos questions et vous accompagner dans le choix de la formule la plus adaptée.`;

const TERMS_PARAGRAPH = `Le présent contrat est régi par les dispositions du Code des assurances. Le souscripteur s'engage à déclarer, préalablement à la conclusion du contrat, toutes les circonstances connues de lui qui sont de nature à faire apprécier les risques par l'assureur. Toutefois, l'assureur demeure en droit de résilier le contrat, moyennant un préavis de trente jours, dès lors que les modalités prévues ci-après ne sont pas respectées. Lesdites stipulations s'appliquent à l'ensemble des garanties souscrites, nonobstant toute disposition contraire. Il convient de rappeler que le paiement de la prime incombe au souscripteur, conformément aux conditions particulières.`;

const LITERARY_PARAGRAPH = `Quoique la ville fût endormie, on distinguait encore, au loin, les lueurs d'une fête dont nul ne connaissait l'origine. Il convenait, dès lors, de pénétrer dans la demeure sans éveiller les soupçons de ceux auxquels l'héritage avait été refusé. Le notaire, lequel avait préalablement examiné les titres, s'avéra davantage inquiet qu'il ne l'avait laissé paraître, et la commission, au sein de laquelle siégeaient des personnalités éminentes, exigea que les prérogatives de chacun fussent consignées ci-après.`;

const LONG_SENTENCE =
  "Le souscripteur s'engage à déclarer, préalablement à la conclusion du contrat, toutes les circonstances connues de lui.";

describe("toneFromRaw", () => {
  it("arrondit à l'entier le plus proche", () => {
    expect(toneFromRaw(2.4)).toBe(2);
    expect(toneFromRaw(2.5)).toBe(3);
    expect(toneFromRaw(3.49)).toBe(3);
    expect(toneFromRaw(3.5)).toBe(4);
  });

  it("borne le résultat à 1..5", () => {
    expect(toneFromRaw(-4)).toBe(1);
    expect(toneFromRaw(0.2)).toBe(1);
    expect(toneFromRaw(9)).toBe(5);
  });

  it("retombe sur le niveau neutre pour une valeur non finie", () => {
    expect(toneFromRaw(Number.NaN)).toBe(3);
    expect(toneFromRaw(Number.POSITIVE_INFINITY)).toBe(3);
  });
});

describe("analyzeSentenceTone - niveaux attendus", () => {
  it.each(LEVEL_1)("niveau 1 : %s", (sentence) => {
    expect(levelOf(sentence)).toBe(1);
  });
  it.each(LEVEL_2)("niveau 2 : %s", (sentence) => {
    expect(levelOf(sentence)).toBe(2);
  });
  it.each(LEVEL_3)("niveau 3 : %s", (sentence) => {
    expect(levelOf(sentence)).toBe(3);
  });
  it.each(LEVEL_4)("niveau 4 : %s", (sentence) => {
    expect(levelOf(sentence)).toBe(4);
  });
  it.each(LEVEL_5)("niveau 5 : %s", (sentence) => {
    expect(levelOf(sentence)).toBe(5);
  });

  it("renvoie un raw dans [1, 5] et un niveau cohérent", () => {
    for (const sentence of [...LEVEL_1, ...LEVEL_3, ...LEVEL_5]) {
      const tone = analyzeSentenceTone(sentence);
      expect(tone.raw).toBeGreaterThanOrEqual(1);
      expect(tone.raw).toBeLessThanOrEqual(5);
      expect(tone.level).toBe(toneFromRaw(tone.raw));
    }
  });

  it("compte les mots comme countWords", () => {
    for (const sentence of [...LEVEL_2, ...LEVEL_4]) {
      expect(analyzeSentenceTone(sentence).words).toBe(countWords(sentence));
    }
  });

  it("est déterministe", () => {
    expect(analyzeSentenceTone(LEVEL_5[0])).toEqual(analyzeSentenceTone(LEVEL_5[0]));
  });
});

describe("analyzeSentenceTone - signaux", () => {
  it("le tutoiement abaisse le ton, le vouvoiement le relève", () => {
    const tu = analyzeSentenceTone("Tu peux consulter ton dossier à tout moment.");
    const vous = analyzeSentenceTone("Vous pouvez consulter votre dossier à tout moment.");
    expect(tu.raw).toBeLessThan(3);
    expect(vous.raw).toBeGreaterThan(3);
  });

  it("reconnaît le tutoiement en inversion (peux-tu, dis-toi)", () => {
    expect(analyzeSentenceTone("Peux-tu consulter le dossier avant la réunion ?").raw).toBeLessThan(3);
    expect(analyzeSentenceTone("Dis-toi que la réponse arrivera demain matin.").raw).toBeLessThan(3);
  });

  it("ne prend pas « le ton » (nom) pour un tutoiement", () => {
    expect(analyzeSentenceTone("Le ton de cette lettre reste courtois et mesuré.").raw).toBe(3);
  });

  it("reconnaît t' devant un verbe", () => {
    expect(analyzeSentenceTone("Je t'écris pour confirmer la réservation de demain.").raw).toBeLessThan(3);
  });

  it("compte le tutoiement une seule fois par phrase", () => {
    const one = analyzeSentenceTone("Tu peux réserver la visite avec des amis demain matin au musée.");
    const many = analyzeSentenceTone("Tu peux réserver ta visite avec tes amis demain matin au musée.");
    expect(many.raw).toBeCloseTo(one.raw, 5);
  });

  it("le lexique familier compte par occurrence distincte", () => {
    const once = analyzeSentenceTone("Le bouquin que je lis en ce moment raconte une histoire passionnante.");
    const repeated = analyzeSentenceTone("Le bouquin que je lis, ce bouquin raconte une histoire passionnante.");
    expect(repeated.raw).toBeCloseTo(once.raw, 5);
  });

  it("plafonne le lexique familier à -2,5", () => {
    const prefix = "Néanmoins, toutefois, cependant, ainsi,";
    const three = analyzeSentenceTone(`${prefix} ce truc, ce machin et ce bidule sont dans le salon de ma tante Odile.`);
    const six = analyzeSentenceTone(
      `${prefix} ce truc, ce machin, ce bidule, ce bouquin, ce boulot et cette bouffe sont dans le salon de ma tante Odile.`,
    );
    // Sans plafond, trois mots familiers de plus retireraient 2,7 points.
    expect(Math.abs(six.raw - three.raw)).toBeLessThan(0.7);
  });

  it("l'argot fort pèse plus que le familier simple", () => {
    const slang = analyzeSentenceTone("La bagnole de mon voisin a coûté une fortune à réparer.");
    const familiar = analyzeSentenceTone("Le bouquin de mon voisin a coûté une fortune à réparer.");
    expect(slang.raw).toBeLessThan(familiar.raw);
  });

  it("reconnaît les pluriels du lexique", () => {
    expect(analyzeSentenceTone("Ces bouquins prennent beaucoup de place dans le salon.").raw).toBeLessThan(3);
  });

  it("« il y a » et « il faut » ne sont pas des contractions orales", () => {
    expect(analyzeSentenceTone("Il y a une pharmacie à côté de la gare routière.").raw).toBeGreaterThanOrEqual(2.7);
    expect(analyzeSentenceTone("Il faut apporter une pièce d'identité au guichet.").raw).toBeGreaterThanOrEqual(3);
  });

  it("« y a » et « faut » sans « il » sont familiers", () => {
    expect(analyzeSentenceTone("Y a une pharmacie à côté de la gare routière.").raw).toBeLessThan(2.6);
    expect(analyzeSentenceTone("Faut apporter une pièce d'identité au guichet.").raw).toBeLessThan(2.6);
  });

  it("« c'est » n'est pas une contraction familière", () => {
    expect(analyzeSentenceTone("C'est un établissement agréable situé au centre-ville de Nantes.").raw).toBe(3);
  });

  it("la négation sans « ne » abaisse le ton", () => {
    const written = analyzeSentenceTone("La visite ne dure pas plus de deux heures dans le musée.");
    const spoken = analyzeSentenceTone("La visite dure pas plus de deux heures dans le musée.");
    expect(spoken.raw).toBeLessThan(written.raw);
  });

  it("le lexique soutenu relève le ton, plafonné à +2,5", () => {
    const plain = analyzeSentenceTone("La garantie couvre les dommages causés aux bagages du voyageur.");
    const formal = analyzeSentenceTone("Néanmoins, la garantie couvre les dommages causés aux bagages du voyageur.");
    const many = analyzeSentenceTone(
      "Néanmoins, toutefois, cependant, ainsi, davantage, moyennant, lesdits, ledit, préalablement, nonobstant, la garantie couvre les bagages.",
    );
    expect(formal.raw - plain.raw).toBeCloseTo(0.8, 5);
    expect(many.raw).toBeLessThanOrEqual(5);
    expect(many.level).toBe(5);
  });

  it("cherche les expressions soutenues sur le texte normalisé", () => {
    const plain = analyzeSentenceTone("La garantie couvre les dommages causés aux bagages du voyageur.");
    const withPhrase = analyzeSentenceTone("En outre, la garantie couvre les dommages causés aux bagages du voyageur.");
    const accent = analyzeSentenceTone("Dès lors, la garantie couvre les dommages causés aux bagages du voyageur.");
    expect(withPhrase.raw - plain.raw).toBeCloseTo(0.8, 5);
    expect(accent.raw - plain.raw).toBeCloseTo(0.8, 5);
  });

  it("les phrases longues relèvent le ton, les phrases brèves l'abaissent", () => {
    const short = analyzeSentenceTone("Le train part à midi.");
    const medium = analyzeSentenceTone("Le train part à midi et arrive à la gare du Nord vers quinze heures.");
    const long = analyzeSentenceTone(
      "Le train part à midi de la gare de Lyon, traverse la Bourgogne, s'arrête dans plusieurs villes moyennes puis arrive à la gare du Nord vers quinze heures trente environ.",
    );
    expect(short.raw).toBeLessThan(medium.raw);
    expect(long.raw).toBeGreaterThan(medium.raw);
  });

  it("les subordonnées relèvent le ton", () => {
    const simple = analyzeSentenceTone("Le guide présente le château aux visiteurs venus de loin.");
    const subordinate = analyzeSentenceTone("Le guide présente le château que les visiteurs, qui viennent de loin, admirent.");
    expect(subordinate.raw).toBeGreaterThan(simple.raw);
  });

  it("compte « où » parmi les subordonnants", () => {
    const simple = analyzeSentenceTone("Le village est calme, avec des ruelles étroites et fleuries toute l'année.");
    const where = analyzeSentenceTone("Le village est calme, avec des ruelles étroites où pousse une glycine qui fleurit.");
    expect(where.raw).toBeGreaterThan(simple.raw);
  });

  it("des mots longs relèvent le ton, des mots très courts l'abaissent", () => {
    const longWords = analyzeSentenceTone(
      "Cette administration communique extraordinairement rarement concernant ses investissements internationaux.",
    );
    const shortWords = analyzeSentenceTone("Il a vu un ami et il a dit oui à un pot en fin de jour.");
    expect(longWords.raw).toBeGreaterThan(3);
    expect(shortWords.raw).toBeLessThan(3);
  });
});

describe("analyzeSentenceTone - ponctuation, majuscules, émoticônes", () => {
  const BASE = "La visite commence devant la mairie à dix heures précises";

  it("chaque point d'exclamation abaisse le ton, plafonné à -1,0", () => {
    const base = analyzeSentenceTone(`${BASE}.`);
    const one = analyzeSentenceTone(`${BASE} !`);
    const three = analyzeSentenceTone(`${BASE} !!!`);
    expect(base.raw - one.raw).toBeCloseTo(0.5, 5);
    expect(base.raw - three.raw).toBeCloseTo(1.0 + 0.4, 5);
  });

  it("« ?! » et les points de suspension abaissent légèrement le ton", () => {
    const base = analyzeSentenceTone(`${BASE}.`);
    expect(base.raw - analyzeSentenceTone(`${BASE} ??`).raw).toBeCloseTo(0.4, 5);
    expect(base.raw - analyzeSentenceTone(`${BASE}...`).raw).toBeCloseTo(0.4, 5);
    expect(base.raw - analyzeSentenceTone(`${BASE}…`).raw).toBeCloseTo(0.4, 5);
  });

  it("un émoji ou une émoticône abaisse d'un niveau", () => {
    const base = analyzeSentenceTone(`${BASE}.`);
    for (const mark of ["😀", ":)", ":-)", ":D", ";)", "xD", ":("]) {
      const tone = analyzeSentenceTone(`${BASE} ${mark}`);
      expect(base.raw - tone.raw).toBeCloseTo(1.0, 5);
    }
  });

  it("ne confond pas une heure avec une émoticône", () => {
    const tone = analyzeSentenceTone("Rendez-vous à 10:30 devant la mairie pour le départ de la visite guidée.");
    expect(tone.raw).toBeGreaterThanOrEqual(3);
  });

  it("un mot long tout en majuscules abaisse légèrement le ton", () => {
    const base = analyzeSentenceTone("Réservez maintenant votre séjour au meilleur prix garanti.");
    const shout = analyzeSentenceTone("Réservez MAINTENANT votre séjour au meilleur prix garanti.");
    expect(base.raw - shout.raw).toBeCloseTo(0.4, 5);
  });

  it("les sigles courts en majuscules ne comptent pas", () => {
    const tone = analyzeSentenceTone("Le paiement de la TVA et de la CAF est géré par le service comptable.");
    expect(tone.level).toBe(3);
    expect(tone.raw).toBeGreaterThanOrEqual(2.7);
  });

  it("une phrase entièrement en majuscules (titre) n'est pas pénalisée", () => {
    expect(analyzeSentenceTone("CONDITIONS GÉNÉRALES DE VENTE ET DE LIVRAISON").raw).toBe(3);
  });

  it("gère les apostrophes typographiques et les espaces insécables", () => {
    const straight = analyzeSentenceTone("Toutefois, l'assuré s'engage à déclarer le sinistre dans les cinq jours.");
    const typographic = analyzeSentenceTone("Toutefois, l’assuré s’engage à déclarer le sinistre dans les cinq jours.");
    expect(typographic.raw).toBeCloseTo(straight.raw, 5);
    expect(typographic.words).toBe(straight.words);
  });

  it("ignore les accents et la casse du lexique", () => {
    const lower = analyzeSentenceTone("néanmoins, la garantie couvre les dommages causés aux bagages du voyageur.");
    const unaccented = analyzeSentenceTone("neanmoins, la garantie couvre les dommages causes aux bagages du voyageur.");
    const capitalized = analyzeSentenceTone("Néanmoins, la garantie couvre les dommages causés aux bagages du voyageur.");
    expect(lower.raw).toBeCloseTo(unaccented.raw, 5);
    expect(capitalized.raw).toBeCloseTo(lower.raw, 5);
  });
});

describe("analyzeSentenceTone - phrases courtes et vides", () => {
  it("une phrase vide vaut 3 sans mot", () => {
    expect(analyzeSentenceTone("")).toEqual({ raw: 3, level: 3, words: 0 });
    expect(analyzeSentenceTone("   \n\t ")).toEqual({ raw: 3, level: 3, words: 0 });
    expect(analyzeSentenceTone("... !!! ???")).toEqual({ raw: 3, level: 3, words: 0 });
  });

  it("une phrase de moins de 3 mots vaut 3", () => {
    expect(analyzeSentenceTone("Bonjour")).toEqual({ raw: 3, level: 3, words: 1 });
    expect(analyzeSentenceTone("Salut !")).toEqual({ raw: 3, level: 3, words: 1 });
    expect(analyzeSentenceTone("Tu viens ?")).toEqual({ raw: 3, level: 3, words: 2 });
    expect(analyzeSentenceTone("Super pratique !").raw).toBe(3);
    expect(analyzeSentenceTone("Néanmoins, toutefois").level).toBe(3);
  });

  it("un marqueur fort suffit même sur une phrase courte", () => {
    expect(analyzeSentenceTone("Ok :)").raw).toBe(2);
    expect(analyzeSentenceTone("Top 😀").raw).toBe(2);
    expect(analyzeSentenceTone("Ma bagnole").raw).toBeCloseTo(1.7, 5);
    expect(analyzeSentenceTone("Ma bagnole").level).toBe(2);
  });

  it("le raw reste borné pour une phrase surchargée", () => {
    const extreme = analyzeSentenceTone(
      "Mdr t'as vu cette bagnole de ouf, ce taf de meuf, ce fric, ce bordel, ce keuf relou !!! :) 😀 GÉNIAL ouais ben bof...",
    );
    expect(extreme.raw).toBe(1);
    const solemn = analyzeSentenceTone(
      "Néanmoins, toutefois, cependant, ainsi, lesdits, ledit, moyennant, nonobstant, préalablement, ultérieurement, en outre, par conséquent, lesquels, auxquels, vous êtes priés de signer ci-après.",
    );
    expect(solemn.raw).toBeLessThanOrEqual(5);
    expect(solemn.level).toBe(5);
  });
});

describe("paragraphes réalistes", () => {
  it("un blog décontracté tutoyant tombe à 2 ou moins", () => {
    expect(paragraphLevel(BLOG_PARAGRAPH)).toBeLessThanOrEqual(2);
  });

  it("une page de vente au vouvoiement tombe à 3 ou 4", () => {
    const level = paragraphLevel(SALES_PARAGRAPH);
    expect(level).toBeGreaterThanOrEqual(3);
    expect(level).toBeLessThanOrEqual(4);
  });

  it("des conditions générales sont à 4 ou plus", () => {
    expect(paragraphLevel(TERMS_PARAGRAPH)).toBeGreaterThanOrEqual(4);
  });

  it("un extrait littéraire ou institutionnel est à 4 ou plus", () => {
    expect(paragraphLevel(LITERARY_PARAGRAPH)).toBeGreaterThanOrEqual(4);
  });

  it("classe les registres dans l'ordre attendu", () => {
    const blog = paragraphLevel(BLOG_PARAGRAPH);
    const sales = paragraphLevel(SALES_PARAGRAPH);
    const terms = paragraphLevel(TERMS_PARAGRAPH);
    expect(blog).toBeLessThan(sales);
    expect(sales).toBeLessThanOrEqual(terms);
  });
});

describe("scoreTone", () => {
  const TEXT = [
    "Tu vas adorer ce bouquin, franchement !",
    "La visite commence devant la mairie à dix heures.",
    "Lesdites garanties demeurent acquises, moyennant le paiement préalable de la prime, dès lors que les conditions ci-après sont remplies.",
    "Ben je sais pas, mais ça marche nickel sur mon vieux PC :)",
    "Les travaux de rénovation débuteront au mois de mars.",
  ];

  function build(texts: string[]) {
    return texts.map((text) => ({ text, tone: analyzeSentenceTone(text) }));
  }

  it("renvoie le niveau neutre pour un texte vide", () => {
    const { score, farIndexes } = scoreTone([], 3);
    expect(score.level).toBe(3);
    expect(score.label).toBe("Neutre");
    expect(score.targetLevel).toBe(3);
    expect(score.farSentences).toEqual([]);
    expect(farIndexes).toEqual([]);
  });

  it("renvoie le niveau neutre quand aucune phrase n'a de mot", () => {
    const { score } = scoreTone(build(["", "!!!"]), 4);
    expect(score.level).toBe(3);
    expect(score.farSentences).toEqual([]);
  });

  it("calcule le niveau moyen pondéré par le nombre de mots", () => {
    const a: SentenceTone = { raw: 1, level: 1, words: 2 };
    const b: SentenceTone = { raw: 5, level: 5, words: 8 };
    const { score } = scoreTone(
      [
        { text: "a", tone: a },
        { text: "b", tone: b },
      ],
      3,
    );
    expect(score.level).toBe(4);
    expect(score.label).toBe("Soutenu");
  });

  it("trie les phrases éloignées par écart décroissant", () => {
    const { score } = scoreTone(build(TEXT), 3);
    const distances = score.farSentences.map((s) => s.distance);
    expect(distances).toEqual([...distances].sort((x, y) => y - x));
    expect(score.farSentences[0].distance).toBe(2);
    expect(score.farSentences.every((s) => s.distance >= 1)).toBe(true);
  });

  it("aligne farIndexes sur farSentences", () => {
    const sentences = build(TEXT);
    const { score, farIndexes } = scoreTone(sentences, 3);
    expect(farIndexes).toHaveLength(score.farSentences.length);
    farIndexes.forEach((index, position) => {
      expect(sentences[index].text).toBe(score.farSentences[position].text);
      expect(sentences[index].tone.level).toBe(score.farSentences[position].level);
    });
  });

  it("n'inclut pas les phrases au ton visé", () => {
    const { farIndexes } = scoreTone(build(TEXT), 3);
    expect(farIndexes).not.toContain(1);
    expect(farIndexes).not.toContain(4);
  });

  it("limite à 5 phrases éloignées", () => {
    const many = build(Array.from({ length: 12 }, (_, i) => `Tu vas adorer ce bouquin numéro ${i + 1}, franchement !`));
    const { score, farIndexes } = scoreTone(many, 5);
    expect(FAR_SENTENCES_MAX).toBe(5);
    expect(score.farSentences).toHaveLength(5);
    expect(farIndexes).toHaveLength(5);
  });

  it("départage à écart égal par l'écart brut puis par l'ordre d'apparition", () => {
    const sentences = [
      { text: "premier", tone: { raw: 1.4, level: 1 as ToneLevel, words: 5 } },
      { text: "deuxième", tone: { raw: 1.0, level: 1 as ToneLevel, words: 5 } },
      { text: "troisième", tone: { raw: 1.4, level: 1 as ToneLevel, words: 5 } },
    ];
    const { farIndexes } = scoreTone(sentences, 3);
    expect(farIndexes).toEqual([1, 0, 2]);
  });

  it("ignore les phrases de moins de 3 mots", () => {
    const sentences = build(["Ma bagnole", "Ok :)", "Tu vas adorer ce bouquin, franchement !"]);
    const { score, farIndexes } = scoreTone(sentences, 4);
    expect(farIndexes).toEqual([2]);
    expect(score.farSentences).toHaveLength(1);
  });

  it("une cible différente donne des phrases éloignées différentes", () => {
    const sentences = build(TEXT);
    const low = scoreTone(sentences, 2);
    const high = scoreTone(sentences, 5);
    expect(low.score.targetLevel).toBe(2);
    expect(high.score.targetLevel).toBe(5);
    expect(low.farIndexes).not.toEqual(high.farIndexes);
    expect(low.farIndexes).toContain(2);
    expect(high.farIndexes).toContain(0);
    expect(high.farIndexes).not.toContain(2);
    expect(low.score.level).toBe(high.score.level);
  });

  it("distance et niveau de chaque phrase éloignée sont cohérents avec la cible", () => {
    const { score } = scoreTone(build(TEXT), 5);
    for (const sentence of score.farSentences) {
      expect(sentence.distance).toBe(Math.abs(sentence.level - 5));
    }
  });
});

describe("lexiques", () => {
  const all = [...FAMILIAR_WORDS, ...STRONG_SLANG_WORDS, ...FORMAL_WORDS, ...FAMILIAR_PHRASES, ...FORMAL_PHRASES];

  it("toutes les entrées sont déjà normalisées", () => {
    for (const entry of all) expect(normalizeText(entry)).toBe(entry);
  });

  it("l'argot fort est inclus dans le lexique familier", () => {
    for (const word of STRONG_SLANG_WORDS) expect(FAMILIAR_WORDS.has(word)).toBe(true);
  });

  it("aucun mot n'est à la fois familier et soutenu", () => {
    for (const word of FORMAL_WORDS) expect(FAMILIAR_WORDS.has(word)).toBe(false);
  });

  it("a des tailles raisonnables", () => {
    expect(FAMILIAR_WORDS.size).toBeGreaterThanOrEqual(80);
    expect(STRONG_SLANG_WORDS.size).toBeGreaterThanOrEqual(25);
    expect(FORMAL_WORDS.size + FORMAL_PHRASES.length).toBeGreaterThanOrEqual(100);
  });
});

describe("performance", () => {
  it("analyse environ 3 000 mots rapidement", () => {
    const text = Array.from({ length: 150 }, () => LONG_SENTENCE).join(" ");
    const start = Date.now();
    for (const sentence of splitSentences(text)) analyzeSentenceTone(sentence);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe("analyzeSentenceTone - français standard et vocabulaire de référencement (non-régression)", () => {
  const neutres = [
    "Pour optimiser vos chances d'être indemnisé, déclarez le sinistre rapidement.",
    "Ainsi, vous pouvez comparer les offres en ligne.",
    "Votre dispositif de sécurité est à jour.",
    "Cette boîte de vitesses est très fiable.",
    "Nous couvrons davantage de risques que la moyenne du marché.",
    "En cas de litige, contactez le service client dans un délai de trente jours.",
    "Afin de gagner du temps, remplissez le formulaire en ligne.",
    "Le pigeon voyageur est un oiseau domestiqué depuis l'Antiquité.",
  ];
  for (const phrase of neutres) {
    it(`reste neutre (niveau 3) : ${phrase}`, () => {
      expect(analyzeSentenceTone(phrase).level).toBe(3);
    });
  }
});
