import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { BriefQuoteView } from "@/lib/seo/writing/brief-quote";
import { DEFAULT_WORD_COUNT, emptyBrief, type ContentBrief } from "@/lib/seo/writing/types";
import {
  addOutlineItem, addQuestion, addTerm, addTopicTerm, briefSummary, isBriefEmpty, moveOutlineItem, moveQuestion, normalizeTermKey, questionOriginLabel,
  readabilityTargetLabel, removeOutlineItem, removeQuestion, removeTerm, removeTopicTerm, renameOutlineItem, renameTopic,
  setOutlineLevel, setTone, setWordCount, sortTermsByWeight, updateTerm, type BriefEdit,
  briefQuoteConfirmLabel, briefQuoteLines, confirmBriefQuote, failedBuildReading, formatBriefUsd, parseBriefQuote, requestBriefQuote, type BriefQuoteState,
} from "./brief-logic";

function base(): ContentBrief {
  return {
    ...emptyBrief("audit seo"),
    terms: [{ term: "Référencement", weight: 0.9, occurrences: 5 }, { term: "balise", weight: 0.4, occurrences: 2 }],
    questions: ["Q1 ?", "Q2 ?", "Q3 ?"],
    outline: [{ level: 2, title: "A" }, { level: 3, title: "B" }, { level: 2, title: "C" }],
    topics: [{ id: "t1", label: "Technique", terms: ["crawl"], urls: [], pageCount: 4 }],
  };
}

function ok(edit: BriefEdit): ContentBrief {
  if (!edit.ok) throw new Error(edit.error);
  return edit.brief;
}
function err(edit: BriefEdit): string {
  if (edit.ok) throw new Error("erreur attendue");
  return edit.error;
}

describe("setWordCount", () => {
  it("change la valeur sans modifier l'original", () => {
    const b = base();
    const next = ok(setWordCount(b, "target", 1000));
    expect(next.wordCount.target).toBe(1000);
    expect(b.wordCount).toEqual(DEFAULT_WORD_COUNT);
    expect(next).not.toBe(b);
  });
  it("refuse les incohérences et les bornes", () => {
    const b = base();
    expect(err(setWordCount(b, "min", 1000))).toMatch(/minimale/);
    expect(err(setWordCount(b, "max", 800))).toMatch(/maximale/);
    expect(err(setWordCount(b, "target", 1500))).toMatch(/maximale/);
    expect(err(setWordCount(b, "target", 500))).toMatch(/minimale/);
    expect(err(setWordCount(b, "min", 100))).toMatch(/entre 150 et 5\D000/);
    expect(err(setWordCount(b, "max", 6000))).toMatch(/entre/);
    expect(err(setWordCount(b, "min", 1.5))).toMatch(/entier/);
    expect(err(setWordCount(b, "min", Number.NaN))).toMatch(/entier/);
  });
  it("accepte l'égalité min = visée = max", () => {
    let b = ok(setWordCount(base(), "min", 900));
    b = ok(setWordCount(b, "max", 900));
    expect(b.wordCount).toEqual({ min: 900, target: 900, max: 900 });
  });
});

describe("termes", () => {
  it("ajoute un terme", () => {
    const next = ok(addTerm(base(), "  maillage   interne ", 0.7, 3));
    expect(next.terms[2]).toEqual({ term: "maillage interne", weight: 0.7, occurrences: 3 });
  });
  it("refuse les doublons insensibles à la casse et aux accents", () => {
    expect(err(addTerm(base(), "REFERENCEMENT"))).toMatch(/déjà/);
    expect(err(addTerm(base(), " référencement "))).toMatch(/déjà/);
  });
  it("refuse les saisies invalides", () => {
    const b = base();
    expect(err(addTerm(b, "   "))).toMatch(/Saisissez/);
    expect(err(addTerm(b, "x".repeat(81)))).toMatch(/80/);
    expect(err(addTerm(b, "ok", 1.2))).toMatch(/poids/);
    expect(err(addTerm(b, "ok", -0.1))).toMatch(/poids/);
    expect(err(addTerm(b, "ok", 0.5, -1))).toMatch(/occurrences/);
    expect(err(addTerm(b, "ok", 0.5, 1.5))).toMatch(/occurrences/);
    expect(ok(addTerm(b, "ok", 0, 0)).terms).toHaveLength(3);
  });
  it("retire et modifie", () => {
    const b = base();
    expect(ok(removeTerm(b, 0)).terms.map((t) => t.term)).toEqual(["balise"]);
    expect(err(removeTerm(b, 5))).toMatch(/n'existe plus/);
    const next = ok(updateTerm(b, 1, { weight: 0.1, occurrences: 7 }));
    expect(next.terms[1]).toEqual({ term: "balise", weight: 0.1, occurrences: 7 });
    expect(b.terms[1].weight).toBe(0.4);
    expect(err(updateTerm(b, 1, { term: "référencement" }))).toMatch(/déjà/);
    expect(ok(updateTerm(b, 0, { term: "RÉFÉRENCEMENT" })).terms[0].term).toBe("RÉFÉRENCEMENT");
    expect(err(updateTerm(b, 0, { weight: 2 }))).toMatch(/poids/);
  });
  it("trie par poids sans modifier l'entrée", () => {
    const terms = [{ term: "b", weight: 0.2, occurrences: 1 }, { term: "a", weight: 0.9, occurrences: 1 }, { term: "c", weight: 0.2, occurrences: 1 }];
    expect(sortTermsByWeight(terms).map((t) => t.term)).toEqual(["a", "b", "c"]);
    expect(terms[0].term).toBe("b");
  });
  it("normalise les clés", () => {
    expect(normalizeTermKey("  Été  Chaud ")).toBe("ete chaud");
  });
});

describe("questions", () => {
  it("ajoute, retire, déplace", () => {
    const b = base();
    expect(ok(addQuestion(b, " Nouvelle ? ")).questions[3]).toBe("Nouvelle ?");
    expect(err(addQuestion(b, "q1 ?"))).toMatch(/déjà/);
    expect(err(addQuestion(b, ""))).toMatch(/Saisissez/);
    expect(ok(removeQuestion(b, 1)).questions).toEqual(["Q1 ?", "Q3 ?"]);
    expect(ok(moveQuestion(b, 0, 1)).questions).toEqual(["Q2 ?", "Q1 ?", "Q3 ?"]);
    expect(ok(moveQuestion(b, 2, -1)).questions).toEqual(["Q1 ?", "Q3 ?", "Q2 ?"]);
    expect(err(moveQuestion(b, 0, -1))).toMatch(/pas possible/);
    expect(err(moveQuestion(b, 2, 1))).toMatch(/pas possible/);
    expect(b.questions).toEqual(["Q1 ?", "Q2 ?", "Q3 ?"]);
  });
  it("limite le nombre de questions", () => {
    let b = emptyBrief("x");
    for (let i = 0; i < 20; i++) b = ok(addQuestion(b, `Question ${i} ?`));
    expect(err(addQuestion(b, "Une de plus ?"))).toMatch(/plus de 20/);
  });
  it("garde questionDetails aligné (ajout, retrait, déplacement) ; brief antérieur sans détail accepté", () => {
    const b: ContentBrief = {
      ...base(),
      questionDetails: [
        { text: "Q1 ?", origin: "google", kind: "question" },
        { text: "Q2 ?", origin: "google", kind: "related_search" },
        { text: "Q3 ?", origin: "ai", kind: "question" },
      ],
    };
    const added = ok(addQuestion(b, "Ma question ?"));
    expect(added.questionDetails!.map((q) => q.text)).toEqual(added.questions);
    expect(added.questionDetails![3]).toEqual({ text: "Ma question ?", origin: "manual", kind: "question" });
    const removed = ok(removeQuestion(b, 0));
    expect(removed.questionDetails!.map((q) => q.text)).toEqual(["Q2 ?", "Q3 ?"]);
    const moved = ok(moveQuestion(b, 0, 1));
    expect(moved.questionDetails!.map((q) => [q.text, q.origin])).toEqual([["Q2 ?", "google"], ["Q1 ?", "google"], ["Q3 ?", "ai"]]);
    const legacy = ok(moveQuestion(base(), 0, 1));
    expect(legacy.questionDetails!.every((q) => q.origin === "ai")).toBe(true);
    expect(legacy.questionDetails!.map((q) => q.text)).toEqual(legacy.questions);
  });
  it("libellés d'origine", () => {
    expect(questionOriginLabel({ origin: "google", kind: "question" })).toBe("Vue dans Google");
    expect(questionOriginLabel({ origin: "google", kind: "related_search" })).toBe("Recherche associée dans Google");
    expect(questionOriginLabel({ origin: "ai", kind: "question" })).toBe("Proposée par l'IA");
    expect(questionOriginLabel({ origin: "manual", kind: "question" })).toBe("Ajoutée à la main");
  });
});

describe("plan", () => {
  it("ajoute, retire, déplace, change de niveau, renomme", () => {
    const b = base();
    expect(ok(addOutlineItem(b, 3, " D ")).outline[3]).toEqual({ level: 3, title: "D" });
    expect(err(addOutlineItem(b, 2, " "))).toMatch(/Saisissez/);
    expect(err(addOutlineItem(b, 4 as unknown as 2, "x"))).toMatch(/H2 ou H3/);
    expect(ok(removeOutlineItem(b, 0)).outline.map((o) => o.title)).toEqual(["B", "C"]);
    expect(ok(moveOutlineItem(b, 1, -1)).outline.map((o) => o.title)).toEqual(["B", "A", "C"]);
    expect(err(moveOutlineItem(b, 0, -1))).toMatch(/pas possible/);
    expect(ok(setOutlineLevel(b, 0, 3)).outline[0].level).toBe(3);
    expect(b.outline[0].level).toBe(2);
    expect(err(setOutlineLevel(b, 9, 3))).toMatch(/n'existe plus/);
    expect(ok(renameOutlineItem(b, 2, "Z")).outline[2].title).toBe("Z");
    expect(err(renameOutlineItem(b, 2, ""))).toMatch(/Saisissez/);
  });
  it("limite la taille du plan", () => {
    let b = emptyBrief("x");
    for (let i = 0; i < 24; i++) b = ok(addOutlineItem(b, 2, `Titre ${i}`));
    expect(err(addOutlineItem(b, 2, "Encore"))).toMatch(/plus de 24/);
  });
});

describe("ton et sujets", () => {
  it("change le ton de 1 à 5 seulement", () => {
    expect(ok(setTone(base(), 5)).tone).toBe(5);
    expect(err(setTone(base(), 0))).toMatch(/1 à 5/);
    expect(err(setTone(base(), 3.5))).toMatch(/1 à 5/);
  });
  it("ajoute et retire un terme de sujet, renomme", () => {
    const b = base();
    expect(ok(addTopicTerm(b, "t1", "Sitemap")).topics[0].terms).toEqual(["crawl", "Sitemap"]);
    expect(err(addTopicTerm(b, "t1", "CRAWL"))).toMatch(/déjà/);
    expect(err(addTopicTerm(b, "inconnu", "x"))).toMatch(/sujet/);
    expect(ok(removeTopicTerm(b, "t1", 0)).topics[0].terms).toEqual([]);
    expect(err(removeTopicTerm(b, "t1", 3))).toMatch(/n'existe plus/);
    expect(ok(renameTopic(b, "t1", " Technique SEO ")).topics[0].label).toBe("Technique SEO");
    expect(err(renameTopic(b, "t1", " "))).toMatch(/Saisissez/);
    expect(b.topics[0].label).toBe("Technique");
  });
});

describe("lecture", () => {
  it("brief vide", () => {
    expect(isBriefEmpty(emptyBrief("x"))).toBe(true);
    expect(isBriefEmpty(base())).toBe(false);
    expect(isBriefEmpty({ ...emptyBrief("x"), questions: ["?"] })).toBe(false);
  });
  it("résumé", () => {
    expect(briefSummary(base())).toBe("2 termes, 3 questions, 3 intertitres");
    expect(briefSummary(emptyBrief("x"))).toBe("0 terme, 0 question, 0 intertitre");
    const one = { ...emptyBrief("x"), questions: ["?"] };
    expect(briefSummary(one)).toBe("0 terme, 1 question, 0 intertitre");
  });
  it("lisibilité visée", () => {
    expect(readabilityTargetLabel(emptyBrief("x"))).toBe("Assez facile (indice 60)");
  });
});

describe("tri des termes", () => {
  it("à poids égal, garde l'ordre du brief (classé par importance), jamais l'ordre alphabétique", () => {
    const terms = [{ term: "zèbre", weight: 0.3, occurrences: 1 }, { term: "abeille", weight: 0.3, occurrences: 1 }, { term: "moyen", weight: 0.5, occurrences: 1 }];
    expect(sortTermsByWeight(terms).map((t) => t.term)).toEqual(["moyen", "zèbre", "abeille"]);
  });
});

describe("devis avant la construction du brief", () => {
  const quote = (overrides: Partial<BriefQuoteView> = {}): BriefQuoteView => ({
    keyword: "bulletin scolaire en ligne",
    serp: { cached: false, collectedAt: null, usd: 0.002 },
    ai: { model: "m", perCallUsd: 0.0119, usd: 0.0238 },
    totalUsd: 0.03,
    remainingAiUsd: 24.5,
    block: null,
    ...overrides,
  });

  it("le clic demande le devis et n'appelle PAS la construction", async () => {
    const onBuild = vi.fn();
    const states: BriefQuoteState[] = [];
    await requestBriefQuote({ loadQuote: async () => quote(), onBuild, setState: (s) => states.push(s) });
    expect(onBuild).not.toHaveBeenCalled();
    expect(states.map((s) => s.kind)).toEqual(["loading", "ready"]);
  });

  it("confirmer lance la construction avec le montant confirmé, puis referme le devis", async () => {
    const onBuild = vi.fn();
    const states: BriefQuoteState[] = [];
    expect(await confirmBriefQuote({ state: { kind: "ready", quote: quote() }, onBuild, setState: (s) => states.push(s) })).toBe(true);
    expect(onBuild).toHaveBeenCalledWith({ maxCostUsd: 0.03 });
    expect(states).toEqual([{ kind: "idle" }]);
  });

  it("devis bloqué, en cours ou absent : rien n'est lancé", async () => {
    const onBuild = vi.fn();
    const setState = vi.fn();
    expect(await confirmBriefQuote({ state: { kind: "ready", quote: quote({ block: { code: "cap_reached", message: "Plafond." } }) }, onBuild, setState })).toBe(false);
    expect(await confirmBriefQuote({ state: { kind: "loading" }, onBuild, setState })).toBe(false);
    expect(await confirmBriefQuote({ state: { kind: "idle" }, onBuild, setState })).toBe(false);
    expect(onBuild).not.toHaveBeenCalled();
    expect(setState).not.toHaveBeenCalled();
  });

  it("409 cost_changed : rien n'est lancé, le devis à jour joint à la réponse est réaffiché avec « Le coût estimé a changé : … »", async () => {
    const fresh = quote({ totalUsd: 0.05 });
    const onBuild = vi.fn(async () => {
      throw new ApiError(409, "Le coût estimé a changé.", "cost_changed", { error: "x", code: "cost_changed", quote: fresh });
    });
    const loadQuote = vi.fn(async () => quote());
    const states: BriefQuoteState[] = [];
    await confirmBriefQuote({ state: { kind: "ready", quote: quote() }, onBuild, setState: (s) => states.push(s), loadQuote });
    expect(onBuild).toHaveBeenCalledWith({ maxCostUsd: 0.03 });
    expect(loadQuote).not.toHaveBeenCalled();
    expect(states.at(-1)).toEqual({
      kind: "ready",
      quote: fresh,
      notice: "Le coût estimé a changé : 0,05 $ au plus au lieu de 0,03 $. Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.",
    });
  });

  it("409 cost_changed sans devis joint : le devis est relu", async () => {
    const fresh = quote({ totalUsd: 0.04 });
    const onBuild = vi.fn(async () => {
      throw new ApiError(409, "Le coût estimé a changé.", "cost_changed");
    });
    const states: BriefQuoteState[] = [];
    await confirmBriefQuote({ state: { kind: "ready", quote: quote() }, onBuild, setState: (s) => states.push(s), loadQuote: async () => fresh });
    const last = states.at(-1);
    expect(last?.kind).toBe("ready");
    expect(last && last.kind === "ready" && last.quote).toEqual(fresh);
    expect(last && last.kind === "ready" && last.notice).toMatch(/^Le coût estimé a changé : 0,04 \$ au plus au lieu de 0,03 \$\./);
  });

  it("autre échec relevé par la construction : gardé en erreur, pas de devis réaffiché", async () => {
    const error = new ApiError(402, "Plafond atteint");
    const states: BriefQuoteState[] = [];
    await confirmBriefQuote({ state: { kind: "ready", quote: quote() }, onBuild: async () => { throw error; }, setState: (s) => states.push(s) });
    expect(states.at(-1)).toEqual({ kind: "error", error });
  });

  it("démonstration : aucun devis lu, confirmation sans montant puis construction simulée", async () => {
    const onBuild = vi.fn();
    const loadQuote = vi.fn(async () => quote());
    const states: BriefQuoteState[] = [];
    await requestBriefQuote({ demo: true, loadQuote, onBuild, setState: (s) => states.push(s) });
    expect(loadQuote).not.toHaveBeenCalled();
    expect(onBuild).not.toHaveBeenCalled();
    expect(states).toEqual([{ kind: "demo" }]);
    expect(await confirmBriefQuote({ state: { kind: "demo" }, onBuild, setState: (s) => states.push(s) })).toBe(true);
    expect(onBuild).toHaveBeenCalledWith();
  });

  it("parseBriefQuote : réponse `{ quote }`, devis nu, forme inattendue", () => {
    expect(parseBriefQuote({ quote: quote() })).toEqual(quote());
    expect(parseBriefQuote(quote())).toEqual(quote());
    for (const bad of [null, "x", {}, { quote: null }, { quote: { ...quote(), totalUsd: "0,03" } }, { quote: { ...quote(), serp: null } }, { quote: { ...quote(), block: "x" } }]) {
      expect(parseBriefQuote(bad)).toBeNull();
    }
  });

  it("devis illisible : l'erreur est gardée, rien n'est lancé", async () => {
    const onBuild = vi.fn();
    const states: BriefQuoteState[] = [];
    const error = new Error("réseau");
    await requestBriefQuote({ loadQuote: async () => { throw error; }, onBuild, setState: (s) => states.push(s) });
    expect(states.at(-1)).toEqual({ kind: "error", error });
    expect(onBuild).not.toHaveBeenCalled();
  });

  it("sans lecteur de devis (hors document), la construction part directement", async () => {
    const onBuild = vi.fn();
    await requestBriefQuote({ onBuild, setState: () => undefined });
    expect(onBuild).toHaveBeenCalledWith();
  });

  it("libellés : bouton et lignes du devis, même arrondi (par excès au centime)", () => {
    // Devis réel : IA 0,0238 → 0,03 ; relevé 0,002 → 0,01 ; total = somme des parts arrondies (buildBriefQuote).
    const q = quote({ totalUsd: 0.04 });
    expect(briefQuoteConfirmLabel(q)).toBe("Confirmer et lancer (0,04 $ au plus)");
    expect(briefQuoteLines(q)).toEqual([
      { label: "Résultats de Google", value: "nouveau relevé : 0,01 $ au plus" },
      { label: "IA", value: "0,03 $ au plus (nouvelle tentative comprise)" },
      { label: "Reste du plafond d'IA", value: "24,50 $ ce mois-ci" },
    ]);
    const cached = briefQuoteLines(quote({ serp: { cached: true, collectedAt: "2026-12-01T10:00:00.000Z", usd: 0 }, remainingAiUsd: null }));
    expect(cached[0].value).toBe("relevé en cache du 1 décembre 2026 : gratuit");
    expect(cached[2].value).toBe("inconnu");
    expect(formatBriefUsd(0)).toBe("0,00 $");
    expect(formatBriefUsd(0.023746)).toBe("0,03 $"); // jamais arrondi vers le bas
    expect(formatBriefUsd(0.002)).toBe("0,01 $");
    expect(formatBriefUsd(0.03)).toBe("0,03 $"); // pas de centime de trop sur un montant rond
  });

  it("cas de production : la ligne IA et le bouton ne se contredisent plus (relevé en cache)", () => {
    const cached = quote({ serp: { cached: true, collectedAt: "2026-12-01T10:00:00.000Z", usd: 0 }, totalUsd: 0.03 });
    expect(briefQuoteLines(cached)[1].value).toBe("0,03 $ au plus (nouvelle tentative comprise)");
    expect(briefQuoteConfirmLabel(cached)).toBe("Confirmer et lancer (0,03 $ au plus)");
  });

  it("bilan de lecture joint à un échec à l'étape IA : lu dans le corps de l'erreur, sinon nul", () => {
    const reading = { results: 2, pages: [{ url: "https://a.fr", position: 1, status: "read" }, { url: "https://b.fr", position: 2, status: "failed", issue: "timeout", reason: "Délai dépassé." }], fragile: true, prudentWordCount: true };
    const error = new ApiError(502, "Tronquée. Le brief précédent est conservé tel quel : il n'a pas été remplacé.", "brief_ai_failed", { error: "x", code: "brief_ai_failed", reading });
    expect(failedBuildReading(error)).toEqual(reading);
    expect(failedBuildReading(new ApiError(502, "x", undefined, { error: "x" }))).toBeNull();
    expect(failedBuildReading(new ApiError(502, "x", undefined, { reading: { pages: [] } }))).toBeNull();
    expect(failedBuildReading(new ApiError(502, "x", undefined, { reading: "n'importe quoi" }))).toBeNull();
    expect(failedBuildReading(new Error("x"))).toBeNull();
    expect(failedBuildReading(null)).toBeNull();
  });
});
