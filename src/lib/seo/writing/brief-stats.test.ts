import { describe, expect, it } from "vitest";
import {
  WORDS_PER_OUTLINE_ITEM,
  alignWordCountToOutline,
  averageReadability,
  computeWordCountRange,
  extractTerms,
  prudentWordCountRange,
  kandelMolesIndex,
  matchTopicsToPages,
  mostFrequentHeadings,
  quantile,
} from "./brief-stats";
import { scoreContent } from "./scoring";
import { DEFAULT_WORD_COUNT, countWords, emptyBrief, readabilityLevel } from "./types";

/* Textes écrits à la main : deux extrêmes de lisibilité, puis quatre pages sur le référencement. */

const FACILE = `Le chat dort sur le lit. Il fait chaud ce matin. Je bois du thé et je mange du pain. Mon fils joue dans le jardin avec son chien. Il court, il saute, il rit. Ma mère lit un livre près de la fenêtre. Le soleil brille, le ciel est bleu. Nous allons à la plage cet après-midi. Papa prend la voiture et nous partons vers dix heures. Sur la route, je vois des vaches et des champs verts. Mon frère chante une chanson. Quand nous arrivons, l'eau est belle. Je mets mon maillot et je cours vers la mer. Le sable est doux sous mes pieds. C'est un très bon jour pour toute la famille.`;

const DIFFICILE = `L'établissement progressif d'une méthodologie d'optimisation sémantique nécessite, indépendamment des contraintes organisationnelles inhérentes à chaque entreprise, une compréhension approfondie des mécanismes algorithmiques déterminant le positionnement des contenus informationnels au sein des résultats proposés par les moteurs de recherche contemporains, de sorte que les responsables de la communication institutionnelle doivent impérativement coordonner l'ensemble des interventions rédactionnelles, techniques et stratégiques, afin d'harmoniser durablement la cohérence terminologique de leurs publications numériques avec les attentes spécifiques manifestées par les internautes, lesquelles évoluent continuellement en fonction des transformations socioéconomiques et des innovations technologiques considérables observées dans l'environnement concurrentiel international, ce qui suppose une surveillance méthodique, une documentation rigoureuse et une évaluation périodique des performances.`;

const PAGE_A = `Le référencement naturel regroupe l'ensemble des techniques qui améliorent la visibilité d'un site dans les résultats d'un moteur de recherche. Pour progresser, il faut d'abord choisir les bons mots-clés, ceux que vos clients tapent réellement. Ensuite, un contenu de qualité répond à la question de l'internaute avec des titres clairs et des paragraphes utiles. Les liens entrants venus de sites sérieux renforcent la confiance accordée à votre site. Enfin, la vitesse de chargement et l'affichage sur mobile comptent aussi beaucoup. Un audit technique régulier permet de repérer les erreurs, de corriger les pages cassées et de suivre vos positions mois après mois sans perdre de temps.`;

const PAGE_B = `Un bon référencement naturel commence par une recherche de mots-clés sérieuse. On étudie le volume de recherche, la concurrence et l'intention de l'internaute avant de rédiger. Le contenu de qualité reste la base : il doit être original, précis et mis à jour souvent. Les moteurs de recherche valorisent aussi les liens entrants issus de sites reconnus, car ils servent de recommandations. Pensez enfin à l'expérience sur mobile et à la vitesse du site, deux critères que Google mesure de près. Pour suivre vos résultats, utilisez la Search Console et comparez vos positions chaque semaine. Un tableau de bord simple suffit pour décider quelles pages retravailler en priorité cette année.`;

const PAGE_C = `Pourquoi faire appel à une agence spécialisée ? Parce que le référencement naturel demande du temps et de la méthode. L'agence commence par un audit technique complet, puis elle propose une liste de mots-clés adaptés à votre activité. Elle rédige ou corrige le contenu de qualité de vos pages, optimise les balises titre et prépare une stratégie de liens entrants. Chaque mois, un rapport présente les positions obtenues dans les moteurs de recherche et les visites générées. Les clients apprécient surtout la transparence : ils voient quelles actions ont été menées et quels résultats en découlent. Comptez plusieurs mois avant d'observer une hausse durable du trafic, car la patience reste indispensable dans ce métier exigeant.`;

const PAGE_D = `La vitesse de chargement d'un site influence l'expérience des visiteurs et le référencement naturel. Une page lente fait fuir les internautes, qui retournent aussitôt aux résultats du moteur de recherche. Pour accélérer votre site, compressez les images, limitez les scripts inutiles et activez le cache du navigateur. Un hébergement de qualité change aussi beaucoup de choses. Testez régulièrement vos pages sur mobile, car la majorité des visites provient désormais d'un téléphone. Le contenu de qualité ne suffit pas si la page met cinq secondes à s'afficher. Corrigez d'abord les problèmes les plus visibles, puis mesurez de nouveau le temps de chargement après chaque modification apportée au site.`;

const PAGES = [PAGE_A, PAGE_B, PAGE_C, PAGE_D];

describe("textes de référence", () => {
  it("chacun des six paragraphes fait au moins 100 mots", () => {
    for (const text of [FACILE, DIFFICILE, ...PAGES]) expect(countWords(text), text.slice(0, 30)).toBeGreaterThanOrEqual(100);
  });
});

describe("quantile", () => {
  it("interpole linéairement", () => {
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(quantile([10, 20, 30], 0.75)).toBe(25);
  });

  it("gère les listes vides, d'un élément et les q hors bornes", () => {
    expect(quantile([], 0.5)).toBe(0);
    expect(quantile([7], 0.9)).toBe(7);
    expect(quantile([1, 2, 3], -1)).toBe(1);
    expect(quantile([1, 2, 3], 4)).toBe(3);
    expect(quantile([1, 2, 3], Number.NaN)).toBe(1);
  });
});

describe("computeWordCountRange", () => {
  it("renvoie la longueur par défaut sans page", () => {
    expect(computeWordCountRange([])).toEqual({ ...DEFAULT_WORD_COUNT });
    expect(computeWordCountRange([0, -5, Number.NaN])).toEqual({ ...DEFAULT_WORD_COUNT });
  });

  it("une seule valeur : de 80 % à 125 %", () => {
    expect(computeWordCountRange([1000])).toEqual({ min: 800, target: 1000, max: 1250 });
    expect(computeWordCountRange([1234])).toEqual({ min: 990, target: 1230, max: 1540 });
  });

  it("médiane et quartiles, arrondis à la dizaine", () => {
    expect(computeWordCountRange([800, 900, 1000, 1100, 1500])).toEqual({ min: 900, target: 1000, max: 1100 });
    expect(computeWordCountRange([1500, 733, 1209])).toEqual({ min: 970, target: 1210, max: 1350 });
  });

  it("ne dépend pas de l'ordre des valeurs", () => {
    expect(computeWordCountRange([1500, 800, 1100, 900, 1000])).toEqual(computeWordCountRange([800, 900, 1000, 1100, 1500]));
  });

  it("respecte les bornes de longueur", () => {
    expect(computeWordCountRange([50, 60, 70])).toEqual({ min: 150, target: 150, max: 150 });
    expect(computeWordCountRange([9000, 10000, 12000])).toEqual({ min: 5000, target: 5000, max: 5000 });
    expect(computeWordCountRange([40])).toEqual({ min: 150, target: 150, max: 150 });
  });

  it("garantit min <= cible <= max", () => {
    let seed = 42;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 300; i++) {
      const size = 1 + Math.floor(next() * 10);
      const counts = Array.from({ length: size }, () => Math.floor(next() * 7000));
      const r = computeWordCountRange(counts);
      expect(r.min).toBeLessThanOrEqual(r.target);
      expect(r.target).toBeLessThanOrEqual(r.max);
      expect(r.min).toBeGreaterThanOrEqual(150);
      expect(r.max).toBeLessThanOrEqual(5000);
      expect(r.min % 10).toBe(0);
      expect(r.target % 10).toBe(0);
      expect(r.max % 10).toBe(0);
    }
  });
});

describe("kandelMolesIndex", () => {
  it("applique la formule : 207 − 1,015 × mots/phrases − 73,6 × syllabes/mots", () => {
    // 20 mots d'une syllabe en 2 phrases : 207 − 1,015 × 10 − 73,6 × 1
    const text = "Le chat boit du lait que tu as mis là. Le chat boit du lait que tu as mis là.";
    expect(kandelMolesIndex(text)).toBeCloseTo(123.25, 0);
  });

  it("un texte simple est très facile, un texte savant est très difficile", () => {
    const facile = kandelMolesIndex(FACILE);
    const difficile = kandelMolesIndex(DIFFICILE);
    expect(facile).not.toBeNull();
    expect(difficile).not.toBeNull();
    expect(facile!).toBeGreaterThanOrEqual(80);
    expect(difficile!).toBeLessThan(30);
    expect(readabilityLevel(facile!).id).toBe("very_easy");
    expect(readabilityLevel(difficile!).id).toBe("very_hard");
  });

  it("les pages de référencement sont de difficulté moyenne", () => {
    for (const page of PAGES) {
      const index = kandelMolesIndex(page)!;
      expect(index).toBeGreaterThan(30);
      expect(index).toBeLessThan(80);
    }
  });

  it("renvoie null sous 20 mots", () => {
    expect(kandelMolesIndex("")).toBeNull();
    expect(kandelMolesIndex("Trop court pour être mesuré.")).toBeNull();
    expect(kandelMolesIndex("un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf")).toBeNull();
    expect(kandelMolesIndex("un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf vingt")).not.toBeNull();
  });

  it("est déterministe", () => {
    expect(kandelMolesIndex(PAGE_A)).toBe(kandelMolesIndex(PAGE_A));
  });
});

describe("averageReadability", () => {
  it("renvoie 60 « assez facile » sans texte exploitable", () => {
    expect(averageReadability([])).toEqual({ index: 60, level: "fairly_easy" });
    expect(averageReadability(["trop court", ""])).toEqual({ index: 60, level: "fairly_easy" });
  });

  it("fait la moyenne des indices valides et ignore les textes courts", () => {
    const a = kandelMolesIndex(PAGE_A)!;
    const b = kandelMolesIndex(PAGE_B)!;
    const result = averageReadability([PAGE_A, "court", PAGE_B]);
    expect(result.index).toBeCloseTo((a + b) / 2, 1);
    expect(result.level).toBe(readabilityLevel(result.index).id);
  });

  it("un texte facile et un texte difficile donnent un niveau intermédiaire", () => {
    const result = averageReadability([FACILE, DIFFICILE]);
    const expected = (kandelMolesIndex(FACILE)! + kandelMolesIndex(DIFFICILE)!) / 2;
    expect(result.index).toBeCloseTo(expected, 1);
    expect(result.level).toBe(readabilityLevel(result.index).id);
    expect(result.index).toBeGreaterThan(kandelMolesIndex(DIFFICILE)!);
    expect(result.index).toBeLessThan(kandelMolesIndex(FACILE)!);
  });
});

describe("mostFrequentHeadings", () => {
  const pages = [
    { headings: [{ level: 2 as const, text: "Quel est le prix ?" }, { level: 2 as const, text: "Nos services" }, { level: 3 as const, text: "Devis gratuit" }] },
    { headings: [{ level: 2 as const, text: "quel est le prix" }, { level: 3 as const, text: "Nos Services" }, { level: 2 as const, text: "Contact" }] },
    { headings: [{ level: 2 as const, text: "Quel est le  PRIX ?" }, { level: 2 as const, text: "Quel est le prix ?" }, { level: 2 as const, text: "Équipe" }] },
  ];

  it("regroupe après normalisation et classe par nombre de pages", () => {
    const result = mostFrequentHeadings(pages);
    expect(result[0]).toEqual({ level: 2, text: "Quel est le prix ?", pages: 3 });
    expect(result[1].text).toBe("Nos services");
    expect(result[1].pages).toBe(2);
  });

  it("une page compte une seule fois, même si l'intertitre y revient", () => {
    const result = mostFrequentHeadings([{ headings: [{ level: 2, text: "A" }, { level: 2, text: "a" }] }]);
    expect(result).toEqual([{ level: 2, text: "A", pages: 1 }]);
  });

  it("départage les égalités par ordre alphabétique et respecte la limite", () => {
    const result = mostFrequentHeadings(pages, 3);
    expect(result).toHaveLength(3);
    expect(result.slice(2).map((r) => r.text)).toEqual(["Contact"]);
    expect(mostFrequentHeadings(pages, 0)).toEqual([]);
  });

  it("ignore les intertitres vides et accepte une liste vide", () => {
    expect(mostFrequentHeadings([])).toEqual([]);
    expect(mostFrequentHeadings([{ headings: [{ level: 2, text: " ?! " }, { level: 3, text: "" }] }])).toEqual([]);
  });

  it("retient le niveau le plus fréquent", () => {
    const result = mostFrequentHeadings([
      { headings: [{ level: 3, text: "Conseils" }] },
      { headings: [{ level: 3, text: "conseils" }] },
      { headings: [{ level: 2, text: "Conseils" }] },
    ]);
    expect(result[0].level).toBe(3);
  });
});

describe("extractTerms", () => {
  const terms = extractTerms(PAGES, "référencement naturel");
  const byTerm = new Map(terms.map((t) => [t.term, t]));

  it("renvoie des termes pondérés entre 0 et 1, au moins une occurrence", () => {
    expect(terms.length).toBeGreaterThan(5);
    for (const t of terms) {
      expect(t.weight).toBeGreaterThan(0);
      expect(t.weight).toBeLessThanOrEqual(1);
      expect(t.occurrences).toBeGreaterThanOrEqual(1);
    }
  });

  it("retient les expressions partagées par plusieurs pages, avec leur écriture d'origine", () => {
    expect(byTerm.has("contenu de qualité")).toBe(true);
    expect(byTerm.has("liens entrants")).toBe(true);
    expect(byTerm.has("mots-clés")).toBe(true);
    // « moteur de recherche » (pages A, D) et « moteurs de recherche » (B, C) sont regroupés.
    const moteur = terms.filter((t) => /^moteurs? de recherche$/.test(t.term));
    expect(moteur).toHaveLength(1);
  });

  it("un terme de trois mots présent dans toutes les pages pèse au moins 70 % (fréquence relative comprise)", () => {
    const weight = byTerm.get("contenu de qualité")!.weight;
    expect(weight).toBeGreaterThanOrEqual(0.7);
    expect(weight).toBeLessThanOrEqual(1);
  });

  it("pondère par la présence et la longueur : 3 pages sur 4 et deux mots pèsent moins que 4 pages sur 4 et trois mots", () => {
    // « liens entrants » : 0,75 × (1,25 / 1,5) × fréquence (0,7 à 1)
    const weight = byTerm.get("liens entrants")!.weight;
    expect(weight).toBeGreaterThanOrEqual(0.75 * (1.25 / 1.5) * 0.7 - 0.001);
    expect(weight).toBeLessThanOrEqual(0.625 + 0.001);
    expect(weight).toBeLessThan(byTerm.get("contenu de qualité")!.weight);
  });

  it("exclut le mot-clé cible et ses mots", () => {
    for (const t of terms) {
      expect(t.term).not.toMatch(/^référencements?$/);
      expect(t.term).not.toMatch(/^naturels?$/);
      expect(t.term).not.toBe("référencement naturel");
    }
  });

  it("n'inclut ni mot vide seul, ni terme qui commence ou finit par un mot vide", () => {
    for (const t of terms) {
      expect(t.term).not.toMatch(/^(le|la|les|de|des|du|un|une|et|pour|que|vos|votre)\b/);
      expect(t.term).not.toMatch(/\b(le|la|les|de|des|du|un|une|et|pour|que)$/);
    }
  });

  it("exclut les termes d'une seule page", () => {
    expect(byTerm.has("search console")).toBe(false);
    expect(byTerm.has("agence")).toBe(false);
  });

  it("écarte un terme qui revient toujours dans un groupe plus long", () => {
    // « contenu » n'apparaît que dans « contenu de qualité » : seul le groupe est conservé.
    expect(byTerm.has("contenu")).toBe(false);
    expect(byTerm.has("liens")).toBe(false);
  });

  it("trie par importance décroissante, jamais par ordre alphabétique seul", () => {
    for (let i = 1; i < terms.length; i++) expect(terms[i - 1].weight >= terms[i].weight).toBe(true);
    const alphabetical = [...terms].sort((a, b) => (a.term < b.term ? -1 : 1)).map((t) => t.term);
    expect(terms.map((t) => t.term)).not.toEqual(alphabetical);
  });

  it("calcule des occurrences conseillées pour 1 000 mots", () => {
    // « contenu de qualité » : 1 fois par page de 100 à 120 mots → environ 9 pour 1 000 mots
    const occ = byTerm.get("contenu de qualité")!.occurrences;
    expect(occ).toBeGreaterThanOrEqual(7);
    expect(occ).toBeLessThanOrEqual(12);
  });

  it("respecte la limite (30 par défaut)", () => {
    expect(extractTerms(PAGES, "x", { limit: 3 })).toHaveLength(3);
    expect(extractTerms(PAGES, "x").length).toBeLessThanOrEqual(30);
    expect(extractTerms(PAGES, "x", { limit: 0 })).toEqual([]);
  });

  it("avec une seule page : seuls les termes qui y reviennent comptent, et aucun ne pèse 100 %", () => {
    const single = extractTerms([PAGE_C], "agence");
    expect(single.length).toBeGreaterThan(0);
    // « contenu de qualité » n'y figure qu'une fois : bout de phrase, pas un terme.
    expect(single.some((t) => t.term === "contenu de qualité")).toBe(false);
    expect(single.some((t) => /^agence$/.test(t.term))).toBe(false);
    for (const t of single) expect(t.weight).toBeLessThanOrEqual(1 / 3 + 0.001);
  });

  it("gère les listes vides et les textes vides", () => {
    expect(extractTerms([], "mot")).toEqual([]);
    expect(extractTerms(["", "   "], "mot")).toEqual([]);
    expect(extractTerms(PAGES, "")).not.toHaveLength(0);
  });

  it("ne mélange pas les nombres aux termes", () => {
    const result = extractTerms(["Nous livrons 24 commandes expresses chaque jour.", "Nos 24 commandes expresses partent vite."], "livraison");
    expect(result.map((t) => t.term)).toContain("commandes expresses");
    expect(result.some((t) => /\d/.test(t.term))).toBe(false);
  });

  it("recolle les élisions dans les groupes de mots", () => {
    const result = extractTerms(
      ["La stratégie d'entreprise guide chaque décision.", "Une stratégie d'entreprise claire aide les équipes."],
      "management",
    );
    expect(result.map((t) => t.term)).toContain("stratégie d'entreprise");
  });

  it("est déterministe, même avec les pages dans un autre ordre", () => {
    expect(extractTerms(PAGES, "référencement naturel")).toEqual(terms);
    expect(extractTerms([...PAGES].reverse(), "référencement naturel")).toEqual(terms);
  });
});

describe("matchTopicsToPages", () => {
  const pages = PAGES.map((text, i) => ({ url: `https://exemple.test/${String.fromCharCode(100 - i)}`, text }));
  // urls : /d (PAGE_A), /c (PAGE_B), /b (PAGE_C), /a (PAGE_D)

  it("une page traite un sujet si la moitié (arrondie au-dessus) de ses termes y figure", () => {
    const [topic] = matchTopicsToPages([{ label: "Liens entrants", terms: ["liens entrants", "confiance", "recommandations", "stratégie"] }], pages);
    // exigé : 2 termes sur 4. /d : liens entrants + confiance ; /c : liens entrants + recommandations ; /b : liens entrants + stratégie
    expect(topic.urls).toEqual(["https://exemple.test/b", "https://exemple.test/c", "https://exemple.test/d"]);
    expect(topic.pageCount).toBe(3);
    expect(topic.id).toBe("liens-entrants");
    expect(topic.label).toBe("Liens entrants");
  });

  it("trois termes : deux suffisent (arrondi au-dessus)", () => {
    const [topic] = matchTopicsToPages([{ label: "Vitesse", terms: ["vitesse de chargement", "cache", "images"] }], pages);
    // /a (D) : les trois ; /d (A) et /c (B) : « vitesse de chargement » seulement
    expect(topic.urls).toEqual(["https://exemple.test/a"]);
  });

  it("un seul terme : il doit figurer", () => {
    const [topic] = matchTopicsToPages([{ label: "Console", terms: ["Search Console"] }], pages);
    expect(topic.urls).toEqual(["https://exemple.test/c"]);
  });

  it("compare sur les radicaux : pluriel, casse et accents ne comptent pas", () => {
    const [topic] = matchTopicsToPages([{ label: "Moteurs", terms: ["MOTEURS de recherche"] }], pages);
    expect(topic.pageCount).toBe(4);
  });

  it("une expression de plusieurs mots est cherchée comme une suite", () => {
    const [ordered] = matchTopicsToPages([{ label: "Ordre", terms: ["recherche moteur"] }], pages);
    expect(ordered.urls).toEqual([]);
    const [adjacent] = matchTopicsToPages([{ label: "Suite", terms: ["contenu qualité"] }], pages);
    expect(adjacent.urls).toEqual([]);
  });

  it("donne des identifiants uniques aux libellés en double", () => {
    const result = matchTopicsToPages(
      [
        { label: "Prix & tarifs", terms: ["prix"] },
        { label: "Prix et tarifs", terms: ["tarifs"] },
        { label: "Prix & Tarifs", terms: ["devis"] },
        { label: "???", terms: [] },
      ],
      pages,
    );
    expect(result.map((t) => t.id)).toEqual(["prix-tarifs", "prix-et-tarifs", "prix-tarifs-2", "sujet-4"]);
  });

  it("un sujet sans terme n'est traité par aucune page", () => {
    const [topic] = matchTopicsToPages([{ label: "Vide", terms: [] }], pages);
    expect(topic.urls).toEqual([]);
    expect(topic.pageCount).toBe(0);
  });

  it("gère l'absence de pages ou de sujets", () => {
    expect(matchTopicsToPages([], pages)).toEqual([]);
    expect(matchTopicsToPages([{ label: "A", terms: ["x"] }], [])).toEqual([{ id: "a", label: "A", terms: ["x"], urls: [], pageCount: 0 }]);
  });

  it("trie les adresses et est déterministe", () => {
    const topics = [{ label: "Mobile", terms: ["mobile"] }];
    const first = matchTopicsToPages(topics, pages);
    const second = matchTopicsToPages(topics, [...pages].reverse());
    expect(first).toEqual(second);
    expect(first[0].urls).toEqual([...first[0].urls].sort());
  });
});

describe("kandelMolesIndex : accord avec les notes en direct", () => {
  it("donne le même indice que le calcul des notes pour un texte sans titre", () => {
    const text = "Le référencement naturel demande de la patience. Nous publions des articles utiles chaque semaine, et nous mesurons les résultats avec soin. Les lecteurs reviennent quand le contenu répond à leurs questions.";
    const score = scoreContent({ html: text, format: "text", brief: emptyBrief("référencement naturel") });
    expect(kandelMolesIndex(text)).toBe(score.readability.index);
  });

  it("compte les phrases comme les notes : « M. » et les décimaux ne coupent pas", () => {
    const text = "M. Dupont a mesuré une hausse de 3,5 points en un mois. Mme Martin confirme ce résultat sur toutes les pages suivies. Le suivi continue chaque semaine.";
    const score = scoreContent({ html: text, format: "text", brief: emptyBrief("hausse") });
    expect(kandelMolesIndex(text)).toBe(score.readability.index);
  });
});

describe("prudentWordCountRange (moins de 3 pages)", () => {
  it("une page de 2 110 mots : cible ramenée dans la longueur par défaut, maximum qui couvre la page", () => {
    expect(prudentWordCountRange([2110])).toEqual({ min: 600, target: 1300, max: 2110 });
  });
  it("pages courtes : la fourchette par défaut reste le plancher", () => {
    expect(prudentWordCountRange([400])).toEqual({ min: 600, target: 600, max: 1300 });
    expect(prudentWordCountRange([800, 1000])).toEqual({ min: 600, target: 900, max: 1300 });
  });
  it("aucune page : longueur par défaut", () => {
    expect(prudentWordCountRange([])).toEqual({ ...DEFAULT_WORD_COUNT });
  });
});

describe("alignWordCountToOutline (brief fragile)", () => {
  const prudent = { min: 600, target: 600, max: 1300 };
  it("90 mots par intertitre", () => expect(WORDS_PER_OUTLINE_ITEM).toBe(90));
  it("24 intertitres : cible 2 160, maximum 2 700, minimum inchangé", () => {
    expect(alignWordCountToOutline(prudent, 24)).toEqual({ min: 600, target: 2160, max: 2700 });
  });
  it("plan court (5 intertitres, 450 mots) : fourchette inchangée", () => {
    expect(alignWordCountToOutline(prudent, 5)).toEqual(prudent);
  });
  it("ne baisse jamais la cible prudente", () => {
    expect(alignWordCountToOutline({ min: 600, target: 1300, max: 2110 }, 10)).toEqual({ min: 600, target: 1300, max: 2110 });
  });
  it("bornée à 5 000 mots, invariant min <= cible <= max", () => {
    const r = alignWordCountToOutline(prudent, 200);
    expect(r).toEqual({ min: 600, target: 5000, max: 5000 });
    for (const n of [1, 7, 13, 24, 40, 70, 500]) {
      const x = alignWordCountToOutline(prudent, n);
      expect(x.min).toBeLessThanOrEqual(x.target);
      expect(x.target).toBeLessThanOrEqual(x.max);
      expect(x.target % 10).toBe(0);
      expect(x.max % 10).toBe(0);
    }
  });
  it("minimum ramené sous la cible si besoin", () => {
    expect(alignWordCountToOutline({ min: 3000, target: 3000, max: 3000 }, 1)).toEqual({ min: 3000, target: 3000, max: 3750 });
  });
  it("plan vide ou nombre invalide : fourchette rendue telle quelle", () => {
    for (const n of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(alignWordCountToOutline(prudent, n)).toBe(prudent);
  });
});

describe("extractTerms : garde-fous du brief", () => {
  /** Une seule page concurrente, avec sa marque, des expressions qui reviennent plus ou moins souvent et des bouts de phrase. */
  const SINGLE = [
    "Abicours propose le soutien scolaire à domicile. Le soutien scolaire à domicile rassure les parents.",
    "Avec Abicours, chaque répétiteur qualifié suit l'élève. Un répétiteur qualifié prépare le BEPC.",
    "Le soutien scolaire à domicile reste notre métier. Visitez www.abicours.com pour réserver un répétiteur qualifié.",
    "Le soutien scolaire à domicile coûte peu. Abicours répond vite. Le zèbre bleu danse une fois seulement ici.",
  ].join(" ");

  const single = extractTerms([SINGLE], "bulletin scolaire en ligne", { exclude: { stems: ["abicour"] } });

  it("une seule page : aucun terme à 100 %, poids non uniformes, tri par importance (pas alphabétique)", () => {
    expect(single.length).toBeGreaterThan(1);
    for (const t of single) expect(t.weight).toBeLessThan(1);
    expect(new Set(single.map((t) => t.weight)).size).toBeGreaterThan(1);
    for (let i = 1; i < single.length; i++) expect(single[i - 1].weight).toBeGreaterThanOrEqual(single[i].weight);
    // L'expression la plus fréquente passe devant une expression moins fréquente de même longueur.
    const names = single.map((t) => t.term);
    expect(names.indexOf(names.find((n) => /domicile/.test(n))!)).toBeLessThan(names.indexOf("répétiteur qualifié"));
  });

  it("une seule page : un bout de phrase vu une seule fois n'est pas un terme", () => {
    expect(single.some((t) => /zèbre|danse/.test(t.term))).toBe(false);
  });

  it("marque et mots d'adresse web exclus", () => {
    expect(single.some((t) => /abicours/i.test(t.term))).toBe(false);
    expect(single.some((t) => t.term.split(" ").some((w) => w === "www" || w === "com"))).toBe(false);
    // Sans exclusion, la marque serait bien un terme : l'exclusion fait le travail.
    expect(extractTerms([SINGLE], "bulletin scolaire en ligne").some((t) => /abicours/i.test(t.term))).toBe(true);
  });

  it("marque de plusieurs mots exclue par sa suite de radicaux", () => {
    const pages = ["École Digitale publie les notes. École Digitale gère les absences.", "Avec École Digitale, les notes arrivent vite. École Digitale aide."];
    const without = extractTerms(pages, "logiciel", { exclude: { phrases: [["ecol", "digital"]] } });
    expect(without.some((t) => /école digitale/i.test(t.term))).toBe(false);
    expect(without.some((t) => t.term === "notes")).toBe(true);
  });

  it("fragments en double fusionnés : les bouts d'une même expression ne sont pas répétés", () => {
    // « soutien scolaire à domicile » donne « soutien scolaire » et « scolaire à domicile » (jamais de mot vide en bout de terme).
    const pages = [
      "Le soutien scolaire à domicile aide les élèves. Notre soutien scolaire à domicile est flexible.",
      "Choisir un soutien scolaire à domicile demande du temps. Un soutien scolaire à domicile coûte peu.",
    ];
    const terms = extractTerms(pages, "cours").map((t) => t.term);
    const variants = terms.filter((t) => /soutien|scolaire|domicile/.test(t));
    expect(variants).toEqual(["scolaire à domicile"]);
  });
});
