import { describe, expect, it } from "vitest";
import type { StrategyGroupInput } from "./strategy-group";
import { STRATEGY_LEXICAL_THRESHOLD, assessKeywordRelevance, buildStrategyPlan, contentWords } from "./strategy-plan";
import { CONTENT_STRATEGY_RESULT_VERSION, STRATEGY_PILLAR_MIN_KEYWORDS, strategyPageRole } from "./types";

const input = (keyword: string, volume: number | null, urls: string[] = [], difficulty: number | null = 20): StrategyGroupInput => ({ keyword, volume, difficulty, urls });
const u = (site: string, ...pages: number[]) => pages.map((p) => `https://${site}.example.com/p${p}`);

/** Fiche du site EcoleDigitale telle qu'un éditeur de logiciel scolaire la renseigne (profil de rédaction + produit). */
const SITE = [
  "EcoleDigitale",
  "Éditeur d'un logiciel de gestion d'école : inscriptions, notes, bulletins, paiements de scolarité.",
  "Directeurs et fondateurs d'écoles privées, établissements scolaires.",
].join("\n");

const SEED = "logiciel gestion scolaire";

/**
 * Jeu proche du constat de production (Côte d'Ivoire, 2026-12-05) : 1 graine + 22 idées, relevés des 10 premiers
 * résultats sans recoupement (chaque mot-clé a ses propres adresses), d'où 23 sujets d'un seul mot-clé en format 1.
 */
function constat(): StrategyGroupInput[] {
  const rows: [string, number | null][] = [
    [SEED, 90],
    ["logiciel de gestion d'école", 50],
    ["application gestion scolaire", 40],
    ["logiciel de gestion scolaire gratuit", 30],
    ["gestion scolaire", 70],
    ["logiciel scolaire", 20],
    ["plateforme de gestion scolaire", 10],
    ["logiciel gestion école primaire", 10],
    ["logiciel de gestion des notes", 20],
    ["meilleur logiciel de gestion scolaire", 10],
    ["deco bulletin scolaire", 30],
    ["ecole de commerce et de gestion ecg", 40],
    ["bulletin scolaire", 50],
    ["fourniture scolaire", 260],
    ["calendrier scolaire 2025 2026 côte d'ivoire", 1000],
    ["vacances scolaires", 500],
    ["école de gestion", 30],
    ["logiciel de gestion de stock", 70],
    ["logiciel comptable", 110],
    ["gestion des élèves", 20],
    ["erp scolaire", 10],
    ["logiciel gestion commerciale", 90],
    ["frais de scolarité", null],
  ];
  return rows.map(([keyword, volume], i) => input(keyword, volume, u(`site${i}`, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)));
}

const allKeywords = (plan: ReturnType<typeof buildStrategyPlan>) => [
  ...plan.topics.flatMap((t) => [...t.keywords, ...(t.supports ?? [])].map((k) => k.keyword)),
  ...plan.unassigned.map((k) => k.keyword),
];

describe("buildStrategyPlan : jeu du constat (logiciel de gestion scolaire, Côte d'Ivoire)", () => {
  const plan = buildStrategyPlan(constat(), { seeds: [SEED], siteContext: SITE });

  it("format 2, seuil de page pilier enregistré", () => {
    expect(plan.version).toBe(CONTENT_STRATEGY_RESULT_VERSION);
    expect(plan.pillarMinKeywords).toBe(STRATEGY_PILLAR_MIN_KEYWORDS);
    expect(plan.similarity).toBe(3);
  });

  it("regroupe au lieu d'un sujet par mot-clé", () => {
    expect(plan.topics.length).toBeLessThan(5);
    const main = plan.topics.find((t) => t.pillar.keyword === SEED);
    expect(main).toBeDefined();
    expect(main!.keywords.length).toBeGreaterThanOrEqual(STRATEGY_PILLAR_MIN_KEYWORDS);
  });

  it("« logiciel gestion scolaire », « logiciel de gestion d'école » et « application gestion scolaire » dans le même sujet", () => {
    const main = plan.topics.find((t) => t.pillar.keyword === SEED)!;
    const names = main.keywords.map((k) => k.keyword);
    expect(names).toContain("logiciel gestion scolaire");
    expect(names).toContain("logiciel de gestion d'école");
    expect(names).toContain("application gestion scolaire");
  });

  it("écarte « deco bulletin scolaire » et « ecole de commerce et de gestion ecg », avec une raison", () => {
    const discarded = new Map(plan.discarded.map((d) => [d.keyword, d.reason]));
    expect(discarded.get("deco bulletin scolaire")).toMatch(/Un seul mot en commun avec « logiciel gestion scolaire » \(« scolaire »\)/);
    expect(discarded.get("deco bulletin scolaire")).toContain("« deco »");
    expect(discarded.get("ecole de commerce et de gestion ecg")).toMatch(/Un seul mot en commun .*« gestion »/);
    expect(discarded.get("ecole de commerce et de gestion ecg")).toMatch(/« commerce » et « ecg » orientent vers un autre sujet/);
    // Les écartés ne sont nulle part dans le plan.
    for (const keyword of discarded.keys()) expect(allKeywords(plan)).not.toContain(keyword);
  });

  it("écarte aussi les autres hors-sujet : autre domaine de logiciel, vie scolaire grand public", () => {
    const discarded = plan.discarded.map((d) => d.keyword);
    for (const keyword of ["logiciel de gestion de stock", "logiciel gestion commerciale", "logiciel comptable", "fourniture scolaire", "calendrier scolaire 2025 2026 côte d'ivoire", "vacances scolaires", "école de gestion"]) {
      expect(discarded).toContain(keyword);
    }
    expect(plan.discarded.find((d) => d.keyword === "logiciel de gestion de stock")?.reason).toBe("Ne reprend pas « scolaire » : « stock » oriente vers un autre sujet.");
  });

  it("garde les variantes pertinentes (« gestion scolaire », « logiciel scolaire », « erp scolaire », gratuit, école primaire, notes)", () => {
    const kept = allKeywords(plan);
    for (const keyword of [
      "gestion scolaire",
      "logiciel scolaire",
      "erp scolaire",
      "logiciel de gestion scolaire gratuit",
      "plateforme de gestion scolaire",
      "logiciel gestion école primaire",
      "logiciel de gestion des notes",
      "meilleur logiciel de gestion scolaire",
    ]) {
      expect(kept).toContain(keyword);
    }
  });

  it("raison exacte d'un mot-clé sans mot du départ mais présent dans la fiche", () => {
    expect(plan.discarded.find((d) => d.keyword === "frais de scolarité")?.reason).toBe("Aucun mot en commun avec « logiciel gestion scolaire ».");
  });

  it("chaque mot-clé finit à un seul endroit (plan, à part ou écarté)", () => {
    const everywhere = [...allKeywords(plan), ...plan.discarded.map((d) => d.keyword)];
    expect(everywhere).toHaveLength(23);
    expect(new Set(everywhere).size).toBe(23);
  });

  it("écartés triés par volume décroissant, volumes conservés", () => {
    expect(plan.discarded[0]).toMatchObject({ keyword: "calendrier scolaire 2025 2026 côte d'ivoire", volume: 1000 });
    expect(plan.discarded.at(-1)).toMatchObject({ keyword: "frais de scolarité", volume: null });
  });
});

describe("pertinence : rôle de la fiche du site", () => {
  it("sans fiche, « logiciel de gestion d'école » ne peut pas être rattaché à « scolaire » : écarté avec la raison", () => {
    const verdict = assessKeywordRelevance("logiciel de gestion d'école", { seeds: [SEED] });
    expect(verdict.relevant).toBe(false);
    expect(verdict.reason).toBe("Ne reprend pas « scolaire » : « école » oriente vers un autre sujet.");
  });

  it("avec la fiche (« école »), il est pertinent", () => {
    expect(assessKeywordRelevance("logiciel de gestion d'école", { seeds: [SEED], siteContext: SITE })).toEqual({ relevant: true, reason: null });
  });

  it("la fiche ne rattrape pas un mot-clé qui ne reprend qu'un mot du départ", () => {
    expect(assessKeywordRelevance("ecole de commerce et de gestion ecg", { seeds: [SEED], siteContext: SITE }).relevant).toBe(false);
    expect(assessKeywordRelevance("deco bulletin scolaire", { seeds: [SEED], siteContext: SITE }).relevant).toBe(false);
  });

  it("trop de mots étrangers : écarté (R3)", () => {
    const verdict = assessKeywordRelevance("logiciel gestion scolaire burkina mali niger togo", { seeds: [SEED] });
    expect(verdict.relevant).toBe(false);
    expect(verdict.reason).toMatch(/^Trop de mots étrangers au sujet : « burkina », « mali », « niger » et « togo »/);
  });

  it("aucun mot commun : raison explicite", () => {
    expect(assessKeywordRelevance("recette attiéké", { seeds: [SEED], siteContext: SITE }).reason).toBe("Aucun mot en commun avec « logiciel gestion scolaire » ni avec la fiche du site.");
  });

  it("le mot-clé de départ est toujours pertinent ; un départ d'un seul mot suffit d'un mot commun", () => {
    expect(assessKeywordRelevance("Logiciel  Gestion Scolaire", { seeds: [SEED] }).relevant).toBe(true);
    expect(assessKeywordRelevance("crm gratuit", { seeds: ["crm"] }).relevant).toBe(true);
  });

  it("recoupement des résultats avec un départ (3 adresses) : pertinent même sans mot commun", () => {
    const shared = u("s", 1, 2, 3);
    expect(assessKeywordRelevance("erp éducation", { seeds: [SEED], urls: [...shared, ...u("z", 1)], seedUrls: { [SEED]: [...shared, ...u("y", 1)] } }).relevant).toBe(true);
    expect(assessKeywordRelevance("erp éducation", { seeds: [SEED], urls: u("s", 1, 2), seedUrls: { [SEED]: u("s", 1, 2) } }).relevant).toBe(false);
  });

  it("départ sans mot de contenu : rien n'est écarté", () => {
    const plan = buildStrategyPlan([input("le de la", 10), input("n'importe quoi", 5)], { seeds: ["le de la"] });
    expect(plan.discarded).toEqual([]);
  });
});

describe("rôles : page pilier seulement au-dessus du seuil", () => {
  it("un sujet de 3 mots-clés est « pilier », de 2 « principal », d'un seul « unique »", () => {
    expect(strategyPageRole(STRATEGY_PILLAR_MIN_KEYWORDS)).toBe("pillar");
    expect(strategyPageRole(STRATEGY_PILLAR_MIN_KEYWORDS + 5)).toBe("pillar");
    expect(strategyPageRole(2)).toBe("main");
    expect(strategyPageRole(1)).toBe("single");
    expect(strategyPageRole(0)).toBe("single");
    expect(strategyPageRole(4, 5)).toBe("main");
  });

  it("deux mots-clés de départ distincts : chaque sujet a son rôle selon sa taille", () => {
    const plan = buildStrategyPlan(
      [
        input("logiciel gestion scolaire", 90),
        input("logiciel scolaire", 30),
        input("gestion scolaire", 20),
        input("paiement scolarité mobile money", 15),
        input("paiement scolarité orange money", 10),
      ],
      { seeds: ["logiciel gestion scolaire", "paiement scolarité mobile money"], siteContext: SITE },
    );
    const roles = Object.fromEntries(plan.topics.map((t) => [t.pillar.keyword, strategyPageRole(t.keywords.length)]));
    expect(roles).toEqual({ "logiciel gestion scolaire": "pillar", "paiement scolarité mobile money": "main" });
  });
});

describe("mots-clés isolés : page de soutien du sujet le plus proche, sinon à part", () => {
  it("un mot-clé pertinent trop différent du centre (Dice < 0,5) devient page de soutien du sujet qui partage un mot", () => {
    const long = "logiciel de gestion inscriptions notes bulletins paiements";
    const plan = buildStrategyPlan(
      [input("logiciel gestion scolaire", 90), input("logiciel scolaire", 30), input("gestion scolaire", 20), input(long, 5)],
      { seeds: ["logiciel gestion scolaire"], siteContext: SITE },
    );
    expect(plan.discarded).toEqual([]);
    expect(plan.topics).toHaveLength(1);
    expect(plan.topics[0].supports?.map((k) => k.keyword)).toEqual([long]);
    expect(plan.topics[0].keywords).toHaveLength(3);
    expect(strategyPageRole(plan.topics[0].keywords.length)).toBe("pillar");
    expect(plan.unassigned).toEqual([]);
  });

  it("deux départs sans rapport et seuls : chacun reste un sujet à page unique, rien n'est à part", () => {
    const plan = buildStrategyPlan([input("seo", 100), input("netlinking", 50)], { seeds: ["seo", "netlinking"] });
    expect(plan.topics.map((t) => [t.pillar.keyword, strategyPageRole(t.keywords.length)])).toEqual([
      ["seo", "single"],
      ["netlinking", "single"],
    ]);
    expect(plan.unassigned).toEqual([]);
  });

  it("sans mot ni adresse commune avec aucun sujet : à part", () => {
    // Départ sans mot de contenu : aucun filtre, et rien ne rapproche les deux autres mots-clés de ce sujet.
    const plan = buildStrategyPlan([input("le de la", 10), input("chaussures running", 50), input("assurance auto", 40)], { seeds: ["le de la"] });
    expect(plan.topics.map((t) => t.pillar.keyword)).toEqual(["le de la"]);
    expect(plan.unassigned.map((k) => k.keyword)).toEqual(["chaussures running", "assurance auto"]);
  });

  it("3 adresses communes avec le départ : pertinent et dans son sujet, même sans mot commun", () => {
    const plan = buildStrategyPlan(
      [input("seo", 100, u("a", 1, 2, 3)), input("seo local", 50, u("b", 1)), input("audit netlinking backlinks", 20, [...u("a", 1, 2, 3), ...u("d", 1)])],
      { seeds: ["seo"] },
    );
    expect(plan.topics[0].keywords.map((k) => k.keyword)).toEqual(["seo", "seo local", "audit netlinking backlinks"]);
  });
});

describe("regroupement", () => {
  it("recoupement des résultats (≥ 3 adresses) : même sujet même sans mot commun suffisant", () => {
    const shared = u("s", 1, 2, 3);
    const plan = buildStrategyPlan(
      [input("assurance auto", 100, [...shared, ...u("x", 1)]), input("assurance voiture", 50, [...shared, ...u("y", 1)]), input("assurance auto jeune", 20)],
      { seeds: ["assurance auto"], siteContext: "assurance voiture" },
    );
    expect(plan.topics).toHaveLength(1);
    expect(plan.topics[0].subpages.map((k) => k.keyword).sort()).toEqual(["assurance auto jeune", "assurance voiture"]);
    expect(plan.topics[0].pillar.sharedUrls).toEqual(shared);
  });

  it("le seuil lexical est 0,5 (Dice) ; les mots vides et les accents ne comptent pas", () => {
    expect(STRATEGY_LEXICAL_THRESHOLD).toBe(0.5);
    expect(contentWords("Logiciel de gestion d'École").stems).toEqual(["logiciel", "gestion", "ecol"]);
    expect(contentWords("le de la").stems).toEqual([]);
  });

  it("déterministe : l'ordre d'entrée ne change rien", () => {
    const rows = constat();
    const expected = buildStrategyPlan(rows, { seeds: [SEED], siteContext: SITE });
    expect(buildStrategyPlan([...rows].reverse(), { seeds: [SEED], siteContext: SITE })).toEqual(expected);
  });

  it("liste vide : plan vide", () => {
    expect(buildStrategyPlan([], { seeds: [SEED] })).toMatchObject({ topics: [], unassigned: [], discarded: [] });
  });
});
