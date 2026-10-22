import { describe, expect, it } from "vitest";
import type { BriefTopic, ContentBrief } from "../types";
import { emptyBrief } from "../types";
import { TOGETHER_CREDIT, termCredit } from "./terms";
import { contentLemmas } from "./text";
import {
  DEFAULT_TERM_WEIGHT,
  TOPIC_COVERED_MIN_SCORE,
  TOPIC_FULL_COVERAGE,
  aggregateContentScore,
  compileBrief,
  matchSentence,
  missingTopicIds,
} from "./topics";

function topic(id: string, label: string, terms: string[], pageCount = 5): BriefTopic {
  return { id, label, terms, urls: [], pageCount };
}

const GARANTIES = topic("garanties", "Garanties incluses", [
  "garanties",
  "frais médicaux",
  "hospitalisation",
  "responsabilité civile",
  "bagages",
], 9);
const ANNULATION = topic("annulation", "Annulation du voyage", [
  "annulation",
  "remboursement",
  "motif d'annulation",
  "maladie",
], 8);
const ASSISTANCE = topic("assistance", "Assistance et rapatriement", [
  "assistance",
  "rapatriement",
  "plateforme d'assistance",
  "médecin conseil",
], 7);
const PRIX = topic("prix", "Prix et tarifs", ["prix", "tarif", "cotisation", "devis", "comparateur"], 6);
const EXCLUSIONS = topic("exclusions", "Exclusions", ["exclusion", "franchise", "maladie préexistante", "sports extrêmes"], 4);
const FORMALITES = topic("formalites", "Formalités", ["visa", "passeport", "attestation", "carte européenne"], 3);

function briefOf(topics: BriefTopic[], terms: ContentBrief["terms"] = []): ContentBrief {
  return { ...emptyBrief("assurance voyage"), topics, terms };
}

const BRIEF_5 = briefOf([GARANTIES, ANNULATION, ASSISTANCE, PRIX, EXCLUSIONS]);
const BRIEF_6 = briefOf([GARANTIES, ANNULATION, ASSISTANCE, PRIX, EXCLUSIONS, FORMALITES]);

/** Découpe en phrases puis calcule les crédits comme le fera l'appelant. */
function run(text: string, brief: ContentBrief) {
  const compiled = compileBrief(brief);
  const sentences = text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  const matches = sentences.map((s) => matchSentence(contentLemmas(s), compiled));
  return { compiled, matches, content: aggregateContentScore(matches, compiled) };
}

const TEXTE_3_SUJETS = `
Avant de partir à l'étranger, il faut bien comprendre les garanties d'un contrat d'assurance voyage. Les frais médicaux
et l'hospitalisation représentent le poste le plus coûteux en cas d'accident loin de chez soi. Un bon contrat prend
aussi en charge les bagages perdus ou endommagés, ainsi que la responsabilité civile à l'étranger. Ces garanties
varient beaucoup d'une offre à l'autre, d'où l'intérêt de lire le détail avant de signer.

Quand un imprévu survient avant le départ, l'annulation du voyage peut être couverte. Le remboursement des sommes déjà
versées dépend du motif d'annulation invoqué : la maladie grave ou le décès d'un proche sont presque toujours acceptés.
Il faut prévenir l'assureur très vite et conserver tous les justificatifs, sans quoi le remboursement sera refusé.

Sur place, l'assistance est jointe vingt-quatre heures sur vingt-quatre. La plateforme d'assistance organise le
rapatriement sanitaire si votre état l'exige, et un médecin conseil décide du mode de transport le plus adapté.
Cette assistance évite de lourdes démarches à la famille, déjà inquiète.
`;

describe("compileBrief", () => {
  it("compile chaque sujet avec ses termes et un rang à plat continu", () => {
    const compiled = compileBrief(BRIEF_5);
    expect(compiled.topics).toHaveLength(5);
    expect(compiled.topics[0].terms).toHaveLength(5);
    const indexes = compiled.topics.flatMap((t) => t.terms.map((x) => x.index));
    expect(indexes).toEqual(indexes.map((_, i) => i));
    expect(compiled.termCount).toBe(5 + 4 + 4 + 5 + 4);
  });

  it("donne le poids par défaut aux termes absents de brief.terms", () => {
    const compiled = compileBrief(briefOf([GARANTIES]));
    for (const term of compiled.topics[0].terms) expect(term.weight).toBe(DEFAULT_TERM_WEIGHT);
    expect(compiled.topics[0].totalWeight).toBeCloseTo(5 * DEFAULT_TERM_WEIGHT, 10);
  });

  it("reprend le poids de brief.terms pour les termes de mêmes lemmes (pluriel, accents)", () => {
    const brief = briefOf([ANNULATION], [{ term: "Annulations", weight: 1, occurrences: 3 }]);
    const compiled = compileBrief(brief);
    const annulation = compiled.topics[0].terms.find((t) => t.term === "annulation");
    expect(annulation?.weight).toBe(1);
    const maladie = compiled.topics[0].terms.find((t) => t.term === "maladie");
    expect(maladie?.weight).toBe(DEFAULT_TERM_WEIGHT);
  });

  it("calcule le poids d'un terme à moitié important", () => {
    const brief = briefOf([PRIX], [{ term: "tarif", weight: 0.4, occurrences: 2 }]);
    const tarif = compileBrief(brief).topics[0].terms.find((t) => t.term === "tarif");
    expect(tarif?.weight).toBeCloseTo(DEFAULT_TERM_WEIGHT + (1 - DEFAULT_TERM_WEIGHT) * 0.4, 10);
  });

  it("écarte les termes non compilables et les doublons d'un sujet", () => {
    const t = topic("x", "Vaccins", ["vaccin", "vaccins", "Vaccin", "!!!", "", "  "]);
    const compiled = compileBrief(briefOf([t]));
    expect(compiled.topics[0].terms.map((x) => x.term)).toEqual(["vaccin"]);
  });

  it("utilise le libellé comme terme unique d'un sujet sans terme", () => {
    const t = topic("vacc", "Vaccinations obligatoires", []);
    const compiled = compileBrief(briefOf([t]));
    expect(compiled.topics[0].terms.map((x) => x.term)).toEqual(["Vaccinations obligatoires"]);
    expect(compiled.topics[0].totalWeight).toBe(DEFAULT_TERM_WEIGHT);
  });

  it("conserve un sujet sans terme ni libellé exploitable avec un poids nul", () => {
    const t = topic("vide", "???", ["...", "!"]);
    const compiled = compileBrief(briefOf([t]));
    expect(compiled.topics).toHaveLength(1);
    expect(compiled.topics[0].terms).toHaveLength(0);
    expect(compiled.topics[0].totalWeight).toBe(0);
    const { content } = run("Une phrase quelconque sur les voyages.", briefOf([t]));
    expect(content.perTopic[0].score).toBe(0);
    expect(content.perTopic[0].covered).toBe(false);
  });

  it("compile les termes libres du brief après ceux des sujets", () => {
    const brief = briefOf([PRIX], [{ term: "assurance annulation", weight: 0.8, occurrences: 2 }]);
    const compiled = compileBrief(brief);
    expect(compiled.briefTerms).toHaveLength(1);
    expect(compiled.briefTerms[0].index).toBe(compiled.topics[0].terms.length);
    expect(compiled.briefTerms[0].weight).toBeCloseTo(DEFAULT_TERM_WEIGHT + 0.5 * 0.8, 10);
    expect(compiled.termCount).toBe(6);
  });

  it("gère un brief entièrement vide", () => {
    const compiled = compileBrief(emptyBrief("assurance voyage"));
    expect(compiled.topics).toEqual([]);
    expect(compiled.briefTerms).toEqual([]);
    expect(compiled.termCount).toBe(0);
    const { content } = run("Un texte quelconque sur l'assurance voyage.", emptyBrief("x"));
    expect(content).toEqual({ score: 0, perTopic: [] });
  });
});

describe("signature et mémoïsation", () => {
  it("renvoie le même objet pour le même brief", () => {
    const a = compileBrief(BRIEF_5);
    const b = compileBrief(BRIEF_5);
    expect(b).toBe(a);
  });

  it("renvoie le même objet pour un brief équivalent reconstruit", () => {
    const a = compileBrief(BRIEF_5);
    const copy = JSON.parse(JSON.stringify(BRIEF_5)) as ContentBrief;
    expect(compileBrief(copy)).toBe(a);
  });

  it("garde la même signature si une partie hors sujets/termes change", () => {
    const a = compileBrief(BRIEF_5);
    const b = compileBrief({ ...BRIEF_5, keyword: "autre mot-clé", questions: ["Quoi ?"] });
    expect(b.signature).toBe(a.signature);
  });

  it("change de signature quand un terme de sujet change", () => {
    const a = compileBrief(BRIEF_5);
    const modified = briefOf([{ ...GARANTIES, terms: [...GARANTIES.terms, "dommages"] }, ANNULATION, ASSISTANCE, PRIX, EXCLUSIONS]);
    const b = compileBrief(modified);
    expect(b.signature).not.toBe(a.signature);
    expect(b).not.toBe(a);
  });

  it("change de signature quand brief.terms change", () => {
    const a = compileBrief(briefOf([PRIX]));
    const b = compileBrief(briefOf([PRIX], [{ term: "prix", weight: 0.9, occurrences: 1 }]));
    expect(b.signature).not.toBe(a.signature);
    const c = compileBrief(briefOf([PRIX], [{ term: "prix", weight: 0.2, occurrences: 1 }]));
    expect(c.signature).not.toBe(b.signature);
  });

  it("change de signature quand l'identifiant d'un sujet change", () => {
    const a = compileBrief(briefOf([PRIX]));
    const b = compileBrief(briefOf([{ ...PRIX, id: "prix-2" }]));
    expect(b.signature).not.toBe(a.signature);
  });
});

describe("matchSentence", () => {
  const compiled = () => compileBrief(BRIEF_5);

  it("renvoie un résultat nul pour une phrase sans lemme", () => {
    const m = matchSentence([], compiled());
    expect(m.topicIndex).toBe(-1);
    expect(m.matchedWeight).toBe(0);
    expect(m.matchedCount).toBe(0);
    expect(m.ratio).toBe(0);
    expect(m.credits.every((c) => c === 0)).toBe(true);
  });

  it("renvoie des crédits de la taille du brief compilé", () => {
    const c = compiled();
    expect(matchSentence(contentLemmas("Le prix est annoncé."), c).credits).toHaveLength(c.termCount);
  });

  it("n'attribue aucun sujet à une phrase hors sujet", () => {
    const m = matchSentence(contentLemmas("La boulangerie ferme le dimanche après-midi."), compiled());
    expect(m.topicIndex).toBe(-1);
    expect(m.matchedCount).toBe(0);
  });

  it("retient le sujet de la phrase et décrit sa part du poids", () => {
    const c = compiled();
    const m = matchSentence(contentLemmas("Le remboursement dépend du motif d'annulation."), c);
    expect(c.topics[m.topicIndex].id).toBe("annulation");
    expect(m.matchedCount).toBe(3);
    expect(m.matchedWeight).toBeCloseTo(3 * DEFAULT_TERM_WEIGHT, 10);
    expect(m.ratio).toBeCloseTo(3 / 4, 10);
  });

  it("reconnaît pluriels et accents (« annulations », « rapatriements », « médecins conseils »)", () => {
    const c = compiled();
    const m1 = matchSentence(contentLemmas("Les annulations sont fréquentes en été."), c);
    expect(c.topics[m1.topicIndex].id).toBe("annulation");
    const m2 = matchSentence(contentLemmas("Plusieurs rapatriements ont été organisés."), c);
    expect(c.topics[m2.topicIndex].id).toBe("assistance");
    const m3 = matchSentence(contentLemmas("RAPATRIEMENT SANITAIRE"), c);
    expect(c.topics[m3.topicIndex].id).toBe("assistance");
  });

  it("accorde 0,6 à un terme multi-mots dans l'ordre inversé", () => {
    const c = compiled();
    const m = matchSentence(contentLemmas("Les médicaux frais sont avancés."), c);
    const term = c.topics[0].terms.find((t) => t.term === "frais médicaux");
    expect(term).toBeDefined();
    expect(m.credits[term?.index ?? -1]).toBe(TOGETHER_CREDIT);
    expect(termCredit(contentLemmas("frais médicaux"), term?.compiled ?? { term: "", lemmas: [] })).toBe(1);
  });

  it("choisit le sujet qui pèse le plus lourd", () => {
    const c = compiled();
    // 2 termes d'annulation (annulation, remboursement) contre 1 terme de prix.
    const m = matchSentence(contentLemmas("L'annulation donne droit à un remboursement selon le tarif."), c);
    expect(c.topics[m.topicIndex].id).toBe("annulation");
  });

  it("départage une égalité de poids par la plus grande part du poids total", () => {
    // Deux sujets, un terme chacun de poids 0,5, mais le second a moins de termes : ratio supérieur.
    const brief = briefOf([
      topic("large", "Large", ["piscine", "sauna", "hammam"], 5),
      topic("etroit", "Étroit", ["piscine", "jacuzzi"], 5),
    ]);
    const c = compileBrief(brief);
    const m = matchSentence(contentLemmas("La piscine est ouverte."), c);
    expect(c.topics[m.topicIndex].id).toBe("etroit");
  });

  it("départage ensuite par le plus grand pageCount", () => {
    const brief = briefOf([topic("a", "A", ["piscine", "sauna"], 2), topic("b", "B", ["piscine", "hammam"], 7)]);
    const c = compileBrief(brief);
    const m = matchSentence(contentLemmas("La piscine est chauffée."), c);
    expect(c.topics[m.topicIndex].id).toBe("b");
  });

  it("départage enfin par le plus petit rang", () => {
    const brief = briefOf([topic("a", "A", ["piscine", "sauna"], 4), topic("b", "B", ["piscine", "hammam"], 4)]);
    const c = compileBrief(brief);
    const m = matchSentence(contentLemmas("La piscine est chauffée."), c);
    expect(c.topics[m.topicIndex].id).toBe("a");
  });

  it("ne retient aucun sujet quand le poids total est nul", () => {
    const c = compileBrief(briefOf([topic("vide", "???", ["!"])]));
    const m = matchSentence(contentLemmas("Une phrase quelconque."), c);
    expect(m.topicIndex).toBe(-1);
    expect(m.ratio).toBe(0);
  });
});

describe("aggregateContentScore", () => {
  it("donne 0 à un texte vide, sujets listés et non couverts", () => {
    const { content } = run("", BRIEF_5);
    expect(content.score).toBe(0);
    expect(content.perTopic).toHaveLength(5);
    expect(content.perTopic.every((t) => t.score === 0 && !t.covered)).toBe(true);
    expect(content.perTopic[0].termsFound).toEqual([]);
    expect(content.perTopic[0].termsMissing).toEqual(GARANTIES.terms);
    expect(missingTopicIds(content)).toEqual(["garanties", "annulation", "assistance", "prix", "exclusions"]);
  });

  it("donne 0 à un texte hors sujet", () => {
    const hors = `
      Pour réussir une pâte brisée, mélangez la farine et le beurre froid du bout des doigts jusqu'à obtenir une
      texture sableuse. Ajoutez un peu d'eau glacée, formez une boule, puis laissez reposer une heure au frais.
      Étalez ensuite la pâte sur un plan fariné avant de la piquer à la fourchette et de l'enfourner.
    `;
    const { content } = run(hors, BRIEF_5);
    expect(content.score).toBe(0);
    expect(content.perTopic.every((t) => t.score === 0)).toBe(true);
  });

  it("couvre 3 sujets sur 5 : sujets manquants exacts et notes cohérentes", () => {
    const { content } = run(TEXTE_3_SUJETS, BRIEF_5);
    const byId = Object.fromEntries(content.perTopic.map((t) => [t.topicId, t]));
    expect(byId.garanties.covered).toBe(true);
    expect(byId.annulation.covered).toBe(true);
    expect(byId.assistance.covered).toBe(true);
    expect(byId.prix.covered).toBe(false);
    expect(byId.exclusions.covered).toBe(false);
    expect(missingTopicIds(content)).toEqual(["prix", "exclusions"]);
    for (const id of ["garanties", "annulation", "assistance"]) expect(byId[id].score).toBeGreaterThanOrEqual(TOPIC_COVERED_MIN_SCORE);
    for (const id of ["prix", "exclusions"]) expect(byId[id].score).toBeLessThan(TOPIC_COVERED_MIN_SCORE);
    // Moyenne pondérée par pageCount (9, 8, 7, 6, 4), arrondie.
    const weights = [9, 8, 7, 6, 4];
    const expected = Math.round(content.perTopic.reduce((s, t, i) => s + t.score * weights[i], 0) / 34);
    expect(content.score).toBe(expected);
    expect(content.score).toBeGreaterThan(40);
    expect(content.score).toBeLessThan(90);
  });

  it("liste les termes trouvés et manquants avec leur libellé d'origine", () => {
    const { content } = run(TEXTE_3_SUJETS, BRIEF_5);
    const annulation = content.perTopic.find((t) => t.topicId === "annulation");
    expect(annulation?.termsFound).toEqual(["annulation", "remboursement", "motif d'annulation", "maladie"]);
    expect(annulation?.termsMissing).toEqual([]);
    const prix = content.perTopic.find((t) => t.topicId === "prix");
    expect(prix?.termsMissing).toEqual(PRIX.terms);
  });

  it("donne 100 quand tous les sujets sont pleinement couverts", () => {
    const complet = `
      Les garanties couvrent les frais médicaux, l'hospitalisation, la responsabilité civile et les bagages.
      L'annulation ouvre droit au remboursement, notamment pour un motif d'annulation lié à la maladie.
      L'assistance organise le rapatriement via une plateforme d'assistance et un médecin conseil.
      Le prix dépend du tarif, de la cotisation ; un devis gratuit et un comparateur aident à choisir.
      Chaque exclusion et chaque franchise figure au contrat : maladie préexistante, sports extrêmes.
    `;
    const { content } = run(complet, BRIEF_5);
    expect(content.perTopic.every((t) => t.score === 100)).toBe(true);
    expect(content.score).toBe(100);
    expect(missingTopicIds(content)).toEqual([]);
  });

  it("plafonne un sujet à 100 dès que 70 % du poids est couvert", () => {
    // 3 termes sur 4 de Annulation = 75 % > 70 %.
    const { content } = run("L'annulation, le remboursement et la maladie.", briefOf([ANNULATION]));
    expect(content.perTopic[0].score).toBe(100);
    // 2 termes sur 4 = 50 % -> 100 x 0,5 / 0,7 = 71.
    const { content: moitie } = run("L'annulation et le remboursement.", briefOf([ANNULATION]));
    expect(moitie.perTopic[0].score).toBe(Math.round((100 * 0.5) / TOPIC_FULL_COVERAGE));
    expect(moitie.perTopic[0].score).toBe(71);
  });

  it("applique l'exemple chiffré de l'en-tête (poids 1 / 0,75 / 0,5 -> 92)", () => {
    const brief = briefOf(
      [topic("t", "Thème", ["alpha", "bravo charlie", "delta"])],
      [
        { term: "alpha", weight: 1, occurrences: 1 },
        { term: "bravo charlie", weight: 0.5, occurrences: 1 },
      ],
    );
    // poids = 1 / 0,75 / 0,5 ; « alpha » exact, « charlie bravo » inversé (0,6), « delta » absent.
    const { content } = run("Alpha seul ici. Puis charlie et bravo ailleurs.", brief);
    expect(content.perTopic[0].score).toBe(92);
  });

  it("prend le meilleur crédit d'un terme sur toutes les phrases", () => {
    const brief = briefOf([topic("t", "Thème", ["frais médicaux"])]);
    const inverse = run("Les médicaux frais sont avancés.", brief).content.perTopic[0].score;
    const exact = run("Les médicaux frais sont avancés. Les frais médicaux aussi.", brief).content.perTopic[0].score;
    expect(inverse).toBe(Math.round(Math.min(100, (100 * TOGETHER_CREDIT) / TOPIC_FULL_COVERAGE)));
    expect(exact).toBe(100);
  });

  it("combine plusieurs phrases pour un même sujet", () => {
    const seule = run("Les garanties sont détaillées.", briefOf([GARANTIES])).content.perTopic[0].score;
    const deux = run("Les garanties sont détaillées. Les bagages sont couverts.", briefOf([GARANTIES])).content.perTopic[0].score;
    expect(deux).toBeGreaterThan(seule);
  });

  it("pondère la note globale par pageCount", () => {
    const fort = topic("fort", "Fort", ["piscine"], 10);
    const faible = topic("faible", "Faible", ["sauna"], 1);
    const texte = "La piscine est chauffée toute l'année.";
    const a = run(texte, briefOf([fort, faible])).content;
    expect(a.perTopic.map((t) => t.score)).toEqual([100, 0]);
    expect(a.score).toBe(Math.round(1000 / 11));
    const b = run(texte, briefOf([{ ...fort, pageCount: 1 }, { ...faible, pageCount: 10 }])).content;
    expect(b.score).toBe(Math.round(100 / 11));
  });

  it("compte un sujet sans page (pageCount 0) avec un poids minimal de 1", () => {
    const brief = briefOf([topic("a", "A", ["piscine"], 0), topic("b", "B", ["sauna"], 0)]);
    const { content } = run("La piscine est chauffée.", brief);
    expect(content.score).toBe(50);
  });

  it("note un brief sans sujet d'après ses termes libres", () => {
    const brief = briefOf([], [
      { term: "assurance annulation", weight: 1, occurrences: 2 },
      { term: "rapatriement", weight: 0.5, occurrences: 1 },
    ]);
    const vide = run("", brief).content;
    expect(vide).toEqual({ score: 0, perTopic: [] });
    const partiel = run("Le rapatriement est pris en charge.", brief).content;
    expect(partiel.perTopic).toEqual([]);
    // poids 1 et 0,75 ; couvert 0,75 sur 1,75 -> 100 x 0,4286 / 0,7 = 61.
    expect(partiel.score).toBe(61);
    const plein = run("Une assurance annulation et le rapatriement.", brief).content;
    expect(plein.score).toBe(100);
  });

  it("ignore les termes libres quand le brief a des sujets", () => {
    const brief = briefOf([PRIX], [{ term: "rapatriement", weight: 1, occurrences: 1 }]);
    const { content } = run("Le rapatriement est organisé.", brief);
    expect(content.score).toBe(0);
    expect(content.perTopic).toHaveLength(1);
  });

  it("tient compte des poids de brief.terms dans la note du sujet", () => {
    const sans = run("Le tarif est affiché.", briefOf([PRIX])).content.perTopic[0].score;
    const avec = run(
      "Le tarif est affiché.",
      briefOf([PRIX], [{ term: "tarif", weight: 1, occurrences: 3 }]),
    ).content.perTopic[0].score;
    expect(avec).toBeGreaterThan(sans);
  });

  it("couvre 6 sujets sur 6 puis en perd un en retirant la phrase correspondante", () => {
    const base = `
      Les garanties incluent les frais médicaux, l'hospitalisation, les bagages et la responsabilité civile.
      L'annulation et le remboursement valent pour tout motif d'annulation, y compris la maladie.
      L'assistance gère le rapatriement, la plateforme d'assistance et le médecin conseil.
      Le prix, le tarif, la cotisation, le devis et le comparateur sont expliqués.
      L'exclusion et la franchise visent la maladie préexistante et les sports extrêmes.
    `;
    const formalites = " Le visa, le passeport, l'attestation et la carte européenne sont à prévoir.";
    expect(missingTopicIds(run(base + formalites, BRIEF_6).content)).toEqual([]);
    expect(missingTopicIds(run(base, BRIEF_6).content)).toEqual(["formalites"]);
  });
});

describe("performance", () => {
  it("note 150 phrases contre un brief de 12 sujets de 12 termes en moins de 100 ms à chaud (marge de charge)", () => {
    const mots = [
      "garantie", "assurance", "voyage", "annulation", "remboursement", "bagage", "franchise", "assistance",
      "rapatriement", "hospitalisation", "contrat", "tarif", "cotisation", "visa", "passeport", "maladie",
      "accident", "séjour", "destination", "assureur", "plafond", "justificatif", "sinistre", "médecin",
    ];
    const topics: BriefTopic[] = Array.from({ length: 12 }, (_, t) =>
      topic(
        `s${t}`,
        `Sujet ${t}`,
        Array.from({ length: 12 }, (_, k) =>
          k % 3 === 0 ? `${mots[(t + k) % mots.length]} ${mots[(t * 5 + k + 1) % mots.length]}` : mots[(t * 7 + k) % mots.length],
        ),
        1 + (t % 9),
      ),
    );
    const brief = briefOf(topics);
    const phrases = Array.from({ length: 150 }, (_, i) => {
      const a = mots[i % mots.length];
      const b = mots[(i * 3 + 1) % mots.length];
      const c = mots[(i * 5 + 2) % mots.length];
      return contentLemmas(`Le ${a} du contrat couvre le ${b} et le ${c} pendant le séjour à l'étranger.`);
    });
    const compiled = compileBrief(brief);
    const pass = () => {
      const matches = phrases.map((p) => matchSentence(p, compiled));
      return aggregateContentScore(matches, compiled);
    };
    for (let i = 0; i < 5; i++) pass();
    const start = performance.now();
    const result = pass();
    const elapsed = performance.now() - start;
    expect(result.perTopic).toHaveLength(12);
    expect(elapsed).toBeLessThan(100);
  });
});
