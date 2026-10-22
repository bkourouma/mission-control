import { describe, expect, it } from "vitest";
import { countWords } from "../types";
import { STOPWORDS } from "./stopwords";
import { contentLemmas, isStopword, lemmatize, tokenizeWords, wordLemmas } from "./text";

const TEXTE_ASSURANCE = `L’assurance voyage est une protection indispensable avant de partir à l’étranger.
Elle couvre les frais médicaux, le rapatriement et l’annulation du séjour lorsque des événements imprévus
surviennent. Les voyageurs réguliers comparent plusieurs contrats d’assurances afin de choisir la garantie
la plus adaptée à leur destination. Aujourd’hui, de nombreuses compagnies proposent des formules complètes,
avec une assistance disponible jour et nuit.

Avant de souscrire, il faut vérifier les plafonds de remboursement, les exclusions et les délais de carence.
Un vol annulé, un bagage perdu ou une hospitalisation peuvent coûter très cher : c’est pourquoi les conseillers
recommandent de lire attentivement les conditions générales. Les directrices et les directeurs d’agences de
voyages rappellent que les sports à risque, comme la plongée ou le ski hors-piste, nécessitent souvent une
option supplémentaire.

Pour obtenir un devis, il suffit de renseigner les dates du séjour, le pays de destination et le nombre de
personnes. Les prix varient selon l’âge, la durée du voyage et le niveau de couverture. Une assurance
annulation bien choisie protège le budget familial et permet de voyager l’esprit tranquille, qu’il s’agisse
d’un week-end en Europe ou d’un tour du monde de plusieurs mois.`;

const TEXTE_PLOMBERIE = `Une fuite d’eau sous l’évier est l’un des problèmes les plus fréquents de la plomberie domestique.
Les tuyaux anciens, les joints usés et les robinets mal serrés laissent s’échapper l’eau goutte à goutte,
parfois pendant des semaines. Le plombier intervient d’abord pour repérer l’origine exacte de la fuite,
puis il remplace la pièce défectueuse avant de tester l’installation.

Les travaux de rénovation d’une salle de bains demandent une préparation soignée. Il faut couper l’arrivée
d’eau, vidanger les canalisations et protéger les murs. Les chauffe-eaux électriques, les ballons à
accumulation et les chaudières à condensation nécessitent un entretien annuel pour garder un bon rendement.
Une plombière expérimentée conseille aussi de détartrer régulièrement les robinets afin d’éviter les
obstructions.

En cas d’urgence, un dépannage rapide limite les dégâts des eaux. Les artisans qualifiés établissent un devis
gratuit, détaillent le prix de la main-d’œuvre et des pièces, puis garantissent leurs interventions.
Pour une installation neuve, les professionnels recommandent des tuyaux en cuivre ou en multicouche, plus
durables et plus faciles à raccorder dans les maisons comme dans les appartements.`;

describe("tokenizeWords", () => {
  it("renvoie une liste vide pour un texte vide", () => {
    expect(tokenizeWords("")).toEqual([]);
    expect(tokenizeWords("   ...  !!")).toEqual([]);
  });

  it("donne les positions UTF-16 de chaque mot", () => {
    const tokens = tokenizeWords("Un chat, deux chiens.");
    expect(tokens.map((t) => t.text)).toEqual(["Un", "chat", "deux", "chiens"]);
    expect(tokens[1]).toEqual({ start: 3, end: 7, text: "chat" });
    for (const t of tokens) expect("Un chat, deux chiens.".slice(t.start, t.end)).toBe(t.text);
  });

  it("garde les élisions et les traits d'union dans un seul mot", () => {
    expect(tokenizeWords("l'homme").map((t) => t.text)).toEqual(["l'homme"]);
    expect(tokenizeWords("d’une peut-être").map((t) => t.text)).toEqual(["d’une", "peut-être"]);
  });

  it("garde les nombres et les accents", () => {
    expect(tokenizeWords("Été 2026 à Noël").map((t) => t.text)).toEqual(["Été", "2026", "à", "Noël"]);
  });

  it("est stable d'un appel à l'autre (pas d'état partagé)", () => {
    expect(tokenizeWords("un deux")).toHaveLength(2);
    expect(tokenizeWords("un deux")).toHaveLength(2);
  });

  it("a la même parité que countWords", () => {
    const textes = [
      "",
      "Bonjour",
      "l'homme peut-être là",
      "L’assurance d’un voyage — qu'il aime ! 12,5 % de remise",
      "Aujourd’hui, e-commerce 2026 : œuvre spéciale ici",
      TEXTE_ASSURANCE,
      TEXTE_PLOMBERIE,
    ];
    for (const t of textes) expect(tokenizeWords(t).length).toBe(countWords(t));
  });
});

describe("isStopword", () => {
  it("reconnaît les mots vides normalisés", () => {
    for (const w of ["le", "des", "est", "nous", "qu", "l", "ca", "etre"]) {
      expect(isStopword(w)).toBe(true);
    }
  });

  it("ne retient aucun mot porteur de sens", () => {
    for (const w of ["prix", "service", "voyage", "faire", "ete", "assurance", "eau"]) {
      expect(isStopword(w)).toBe(false);
    }
  });

  it("contient uniquement des formes normalisées (minuscules, sans accent)", () => {
    for (const w of STOPWORDS) expect(w).toMatch(/^[a-z]+$/);
    expect(STOPWORDS.size).toBeGreaterThan(150);
  });
});

describe("lemmatize", () => {
  it("laisse inchangés les fragments de moins de 4 lettres et ceux avec chiffre", () => {
    expect(lemmatize("les")).toBe("les");
    expect(lemmatize("eaux")).toBe("eau");
    expect(lemmatize("a1bs")).toBe("a1bs");
    expect(lemmatize("2026")).toBe("2026");
    expect(lemmatize("")).toBe("");
  });

  const paires: Array<[string, string[]]> = [
    ["assurance", ["assurances"]],
    ["voyage", ["voyages"]],
    ["vendeur", ["vendeuse", "vendeuses", "vendeurs"]],
    ["directeur", ["directrice", "directrices", "directeurs"]],
    ["actif", ["active", "actives", "actifs"]],
    ["national", ["nationale", "nationales", "nationaux", "nationals"]],
    ["cheval", ["chevaux"]],
    ["bateau", ["bateaux"]],
    ["travail", ["travaux"]],
    ["naturel", ["naturelle", "naturelles", "naturels"]],
    ["premier", ["premiere", "premieres", "premiers"]],
    ["grand", ["grande", "grandes", "grands"]],
    ["important", ["importante", "importantes", "importants"]],
    ["prix", ["prix"]],
    ["pays", ["pays"]],
    ["corps", ["corps"]],
    ["photo", ["photos"]],
    ["tuyau", ["tuyaux"]],
    ["local", ["locale", "locaux", "locales"]],
    ["eau", ["eaux"]],
  ];

  for (const [singulier, autres] of paires) {
    it(`donne le même lemme pour ${singulier} et ${autres.join(", ")}`, () => {
      const lemme = lemmatize(singulier);
      for (const forme of autres) expect(lemmatize(forme)).toBe(lemme);
    });
  }

  it("applique les lemmes attendus", () => {
    expect(lemmatize("bateaux")).toBe("bateau");
    expect(lemmatize("travaux")).toBe("travail");
    expect(lemmatize("vitraux")).toBe("vitrail");
    expect(lemmatize("coraux")).toBe("corail");
    expect(lemmatize("emaux")).toBe("email");
    expect(lemmatize("chevaux")).toBe("cheval");
    expect(lemmatize("vendeuses")).toBe("vendeur");
    expect(lemmatize("directrices")).toBe("directeur");
    expect(lemmatize("ancienne")).toBe("ancien");
    expect(lemmatize("bonne")).toBe("bon");
    expect(lemmatize("chere")).toBe("cher");
    expect(lemmatize("petite")).toBe("petite");
    expect(lemmatize("heureux")).toBe("heureux");
    expect(lemmatize("agendas")).toBe("agenda");
  });

  it("évite les faux positifs courants", () => {
    for (const mot of [
      "pays", "corps", "temps", "prix", "tapis", "virus", "souris", "mois", "voix", "choix",
      "cas", "repas", "gras", "bois", "dos", "pris", "cours", "acces", "francais", "taux", "faux",
      "heureux", "bus", "gaz", "plus", "alors",
    ]) {
      expect(lemmatize(mot)).toBe(mot);
    }
  });

  it("est idempotente pour les lemmes courants", () => {
    for (const mot of ["assurances", "vendeuses", "nationaux", "travaux", "photos", "importantes", "bateaux"]) {
      const une = lemmatize(mot);
      expect(lemmatize(une)).toBe(une);
    }
  });

  it("reste cohérente quand la mémoïsation est saturée", () => {
    for (let i = 0; i < 20_500; i++) lemmatize(`mot${String.fromCharCode(97 + (i % 26))}${"x".repeat(i % 7)}s`);
    expect(lemmatize("assurances")).toBe("assurance");
  });
});

describe("wordLemmas", () => {
  it("retire l'élision et normalise", () => {
    expect(wordLemmas("l'Assurance")).toEqual(["assurance"]);
    expect(wordLemmas("L’ASSURANCE")).toEqual(["assurance"]);
    expect(wordLemmas("d’une")).toEqual([]);
    expect(wordLemmas("qu'il")).toEqual([]);
    expect(wordLemmas("jusqu’à")).toEqual([]);
  });

  it("découpe aux traits d'union et écarte les lettres isolées", () => {
    expect(wordLemmas("e-commerce")).toEqual(["commerce"]);
    expect(wordLemmas("peut-être")).toEqual([]);
    expect(wordLemmas("week-end")).toEqual(["week", "end"]);
    expect(wordLemmas("main-d’œuvre")).toEqual(["main", "oeuvre"]);
  });

  it("gère accents, majuscules et nombres", () => {
    expect(wordLemmas("ÉVÉNEMENTS")).toEqual(["evenement"]);
    expect(wordLemmas("2026")).toEqual(["2026"]);
    expect(wordLemmas("5")).toEqual(["5"]);
    expect(wordLemmas("Prix")).toEqual(["prix"]);
  });

  it("conserve « aujourd'hui » d'un bloc, avec les deux apostrophes", () => {
    expect(wordLemmas("aujourd'hui")).toEqual(["aujourdhui"]);
    expect(wordLemmas("Aujourd’hui")).toEqual(["aujourdhui"]);
  });

  it("renvoie une copie : la modifier n'altère pas les appels suivants", () => {
    const a = wordLemmas("assurance");
    a.push("intrus");
    expect(wordLemmas("assurance")).toEqual(["assurance"]);
  });

  it("renvoie une liste vide pour un mot vide ou une ponctuation", () => {
    expect(wordLemmas("")).toEqual([]);
    expect(wordLemmas("'")).toEqual([]);
    expect(wordLemmas("le")).toEqual([]);
  });
});

describe("contentLemmas", () => {
  it("renvoie les lemmes dans l'ordre sans mot vide", () => {
    expect(contentLemmas("L'assurance des voyageurs est utile")).toEqual(["assurance", "voyageur", "utile"]);
    expect(contentLemmas("")).toEqual([]);
    expect(contentLemmas("le la les")).toEqual([]);
  });

  it("traite les espaces insécables comme des séparateurs", () => {
    expect(contentLemmas("assurance voyage maison")).toEqual(["assurance", "voyage", "maison"]);
  });

  function verifier(texte: string, attendus: string[]) {
    const lemmes = contentLemmas(texte);
    expect(lemmes.length).toBeGreaterThan(80);
    for (const attendu of attendus) expect(lemmes).toContain(attendu);
    for (const lemme of lemmes) {
      for (const partie of lemme.split(/['-]/)) expect(STOPWORDS.has(partie)).toBe(false);
    }
  }

  it("traite un texte réaliste sur l'assurance voyage (plus de 150 mots)", () => {
    expect(countWords(TEXTE_ASSURANCE)).toBeGreaterThan(150);
    verifier(TEXTE_ASSURANCE, [
      "assurance", "voyage", "protection", "etranger", "frais", "rapatriement", "annulation",
      "voyageur", "contrat", "garantie", "aujourdhui", "directeur", "pays", "prix", "devis",
      "week", "piste",
    ]);
    const lemmes = contentLemmas(TEXTE_ASSURANCE);
    expect(lemmes).not.toContain("l");
    expect(lemmes).not.toContain("d");
    expect(lemmes).not.toContain("assurances");
    expect(lemmes.filter((l) => l === "assurance").length).toBeGreaterThanOrEqual(3);
  });

  it("traite un texte réaliste de plomberie (plus de 150 mots)", () => {
    expect(countWords(TEXTE_PLOMBERIE)).toBeGreaterThan(150);
    verifier(TEXTE_PLOMBERIE, [
      "fuite", "eau", "plomberie", "tuyau", "joint", "robinet", "plombier", "travail",
      "renovation", "canalisation", "chaudier", "depannage", "devis", "prix", "cuivre",
      "installation",
    ]);
    const lemmes = contentLemmas(TEXTE_PLOMBERIE);
    expect(lemmes).not.toContain("tuyaux");
    expect(lemmes).not.toContain("travaux");
    expect(lemmes).not.toContain("peut");
  });

  it("tient 3 000 mots rapidement une fois les mémoïsations chaudes (moins de 25 ms, marge de charge)", () => {
    const base = `${TEXTE_ASSURANCE} ${TEXTE_PLOMBERIE}`;
    const nombre = countWords(base);
    const texte = Array.from({ length: Math.ceil(3000 / nombre) }, () => base).join(" ");
    expect(countWords(texte)).toBeGreaterThanOrEqual(3000);
    contentLemmas(texte);
    const meilleur = Math.min(
      ...Array.from({ length: 5 }, () => {
        const debut = performance.now();
        contentLemmas(texte);
        return performance.now() - debut;
      }),
    );
    expect(meilleur).toBeLessThan(25);
  });
});
