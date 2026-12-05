import { describe, expect, it } from "vitest";
import type { PaaQuestionDto } from "@/lib/seo/rank-paa-types";
import {
  groupByKeyword,
  groupSelectionState,
  planQuestionHandoff,
  questionCountLabel,
  questionSelectionHint,
  questionToIdea,
  restrictQuestionSelection,
  seenLabel,
  selectedQuestions,
  selectedQuestionsLabel,
  toggleGroup,
  toggleQuestion,
} from "./paa-logic";

function q(id: number, keyword: string, question: string, over: Partial<PaaQuestionDto> = {}): PaaQuestionDto {
  return { id, keyword, keywordId: null, question, locationCode: 2384, languageCode: "fr", firstSeenAt: "2026-12-01T00:00:00.000Z", lastSeenAt: "2026-12-01T00:00:00.000Z", seenCount: 1, ...over };
}

const FALLBACK = { locationCode: 2250, languageCode: "en" };

describe("regroupement", () => {
  it("groupe par mot-clé d'origine, groupe le plus récent d'abord, ordre reçu conservé dans un groupe", () => {
    const list = [
      q(1, "a", "A1 ?", { lastSeenAt: "2026-12-03T00:00:00.000Z" }),
      q(2, "b", "B1 ?", { lastSeenAt: "2026-12-04T00:00:00.000Z" }),
      q(3, "a", "A2 ?", { lastSeenAt: "2026-12-02T00:00:00.000Z" }),
    ];
    const groups = groupByKeyword(list);
    expect(groups.map((g) => g.keyword)).toEqual(["b", "a"]);
    expect(groups[1]!.questions.map((x) => x.id)).toEqual([1, 3]);
  });

  it("liste vide : aucun groupe", () => {
    expect(groupByKeyword([])).toEqual([]);
  });
});

describe("sélection", () => {
  const list = [q(1, "a", "A1 ?"), q(2, "a", "A2 ?"), q(3, "b", "B1 ?")];
  const [ga, gb] = groupByKeyword(list);

  it("coche et décoche une question", () => {
    const on = toggleQuestion(new Set(), 2);
    expect([...on]).toEqual([2]);
    expect(toggleQuestion(on, 2).size).toBe(0);
  });

  it("coche un groupe entier, puis le décoche ; un groupe partiel se complète", () => {
    const partial = new Set([1]);
    expect(groupSelectionState(partial, ga!)).toBe("indeterminate");
    const full = toggleGroup(partial, ga!);
    expect([...full].sort()).toEqual([1, 2]);
    expect(groupSelectionState(full, ga!)).toBe("checked");
    expect(toggleGroup(full, ga!).size).toBe(0);
    expect(groupSelectionState(new Set(), gb!)).toBe("empty");
  });

  it("la sélection ne garde que les questions affichées", () => {
    expect([...restrictQuestionSelection(new Set([1, 99]), list)]).toEqual([1]);
    expect(selectedQuestions(list, new Set([3, 1])).map((x) => x.id)).toEqual([1, 3]);
  });

  it("libellés au singulier et au pluriel", () => {
    expect(selectedQuestionsLabel(0)).toBe("Aucune question sélectionnée");
    expect(selectedQuestionsLabel(1)).toBe("1 question sélectionnée");
    expect(selectedQuestionsLabel(3)).toBe("3 questions sélectionnées");
    expect(questionCountLabel(0)).toBe("Aucune question");
    expect(questionCountLabel(1)).toBe("1 question");
    expect(questionCountLabel(2)).toBe("2 questions");
    expect(seenLabel(1)).toBe("Vue 1 fois");
    expect(seenLabel(3)).toBe("Vue 3 fois");
  });
});

describe("envoi vers le suivi ou la rédaction", () => {
  it("une demande par question distincte, avec le lieu et la langue du relevé, à défaut ceux du site", () => {
    const plan = planQuestionHandoff("tracking", [q(1, "a", "Quel   prix ?"), q(2, "a", "quel prix ?"), q(3, "b", "Autre ?", { locationCode: null, languageCode: null })], FALLBACK);
    expect(plan).toEqual({
      ok: true,
      requests: [
        { to: "tracking", keyword: "quel prix ?", locationCode: 2384, languageCode: "fr" },
        { to: "tracking", keyword: "autre ?", locationCode: 2250, languageCode: "en" },
      ],
    });
  });

  it("rien de sélectionné : message ; plus de 20 : message de limite", () => {
    expect(planQuestionHandoff("writing", [], FALLBACK)).toEqual({ ok: false, message: "Sélectionnez au moins une question dans la liste." });
    const many = Array.from({ length: 21 }, (_, i) => q(i + 1, "a", `Question ${i} ?`));
    const plan = planQuestionHandoff("writing", many, FALLBACK);
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.message).toContain("21 questions");
    expect(questionSelectionHint(0)).toContain("Cochez des questions");
    expect(questionSelectionHint(2)).toBeNull();
    expect(questionSelectionHint(21)).toContain("21 questions");
  });

  it("une question devient un mot-clé sans mesure", () => {
    expect(questionToIdea(q(1, "a", "Quel  Prix ?"))).toMatchObject({ keyword: "quel prix ?", volume: null, wordCount: 3, serpFeatures: [] });
  });
});
