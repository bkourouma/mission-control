import { describe, expect, it } from "vitest";
import {
  MAX_BRIEF_QUESTIONS,
  mergeBriefQuestions,
  questionDetailsFor,
  questionKey,
  readStoredPaaQuestions,
  type PaaQuestionStore,
} from "./brief-questions";

const d = (iso: string) => new Date(iso);

describe("questionKey", () => {
  it("ignore la casse, les accents, les espaces et la ponctuation finale", () => {
    expect(questionKey("  Qu'est-ce   que l'ÉTAT des lieux ? ")).toBe(questionKey("qu'est-ce que l'etat des lieux"));
    expect(questionKey("?!")).toBe("");
  });
});

describe("mergeBriefQuestions", () => {
  it("Google d'abord (relevé, base, recherches associées), puis l'IA, origines et natures alignées", () => {
    const out = mergeBriefQuestions({
      peopleAlsoAsk: ["P1 ?", "P2 ?"],
      stored: [
        { question: "S-ancienne ?", seenCount: 1, lastSeenAt: d("2026-01-01") },
        { question: "S-vue-souvent ?", seenCount: 5, lastSeenAt: d("2026-01-02") },
        { question: "S-recente ?", seenCount: 1, lastSeenAt: d("2026-03-01") },
      ],
      relatedSearches: ["recherche associée"],
      ai: ["Question IA ?"],
    });
    expect(out.questions).toEqual(["P1 ?", "P2 ?", "S-vue-souvent ?", "S-recente ?", "S-ancienne ?", "recherche associée", "Question IA ?"]);
    expect(out.questionDetails.map((q) => [q.origin, q.kind])).toEqual([
      ["google", "question"], ["google", "question"], ["google", "question"], ["google", "question"], ["google", "question"],
      ["google", "related_search"], ["ai", "question"],
    ]);
    expect(out.questionDetails.map((q) => q.text)).toEqual(out.questions);
  });
  it("doublon (casse, accents, ponctuation) : l'origine Google l'emporte sur l'IA", () => {
    const out = mergeBriefQuestions({ peopleAlsoAsk: ["Quel prix à Lyon ?"], ai: ["quel prix a lyon", "Autre ?"], relatedSearches: ["QUEL PRIX À LYON"] });
    expect(out.questions).toEqual(["Quel prix à Lyon ?", "Autre ?"]);
    expect(out.questionDetails[0]).toEqual({ text: "Quel prix à Lyon ?", origin: "google", kind: "question" });
  });
  it("question manuelle : placée en premier, jamais écrasée par un doublon Google ou IA", () => {
    const out = mergeBriefQuestions({ manual: ["Quel prix à Lyon"], peopleAlsoAsk: ["Quel prix à Lyon ?"], ai: ["Autre ?"] });
    expect(out.questions).toEqual(["Quel prix à Lyon", "Autre ?"]);
    expect(out.questionDetails[0]).toEqual({ text: "Quel prix à Lyon", origin: "manual", kind: "question" });
  });
  it("borne totale : les entrées Google passent avant l'IA", () => {
    const out = mergeBriefQuestions({
      peopleAlsoAsk: Array.from({ length: 10 }, (_, i) => `P${i} ?`),
      relatedSearches: Array.from({ length: 10 }, (_, i) => `R${i}`),
      ai: ["IA ?"],
    });
    expect(out.questions).toHaveLength(MAX_BRIEF_QUESTIONS);
    expect(out.questionDetails.some((q) => q.origin === "ai")).toBe(false);
  });
  it("aucune source : listes vides ; textes vides ignorés", () => {
    expect(mergeBriefQuestions({})).toEqual({ questions: [], questionDetails: [] });
    expect(mergeBriefQuestions({ ai: ["", "  ", "Q ?"] }).questions).toEqual(["Q ?"]);
  });
});

describe("questionDetailsFor", () => {
  it("brief antérieur sans détail : tout est proposé par l'IA", () => {
    expect(questionDetailsFor(["A ?"], undefined)).toEqual([{ text: "A ?", origin: "ai", kind: "question" }]);
  });
  it("détail désaligné : retombe sur l'IA", () => {
    expect(questionDetailsFor(["A ?"], [{ text: "B ?", origin: "google", kind: "question" }])[0]!.origin).toBe("ai");
  });
});

describe("readStoredPaaQuestions", () => {
  it("erreur de lecture : liste vide", async () => {
    const store: PaaQuestionStore = { list: async () => { throw new Error("table absente"); } };
    expect(await readStoredPaaQuestions(store, { siteId: "s", keyword: "k" })).toEqual([]);
  });
});
