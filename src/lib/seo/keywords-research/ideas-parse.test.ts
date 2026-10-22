import { describe, expect, it } from "vitest";
import { EMPTY_IDEAS_RESULT, KEYWORD_IDEAS_RESULT, RELATED_KEYWORDS_RESULT } from "./fixtures/ideas";
import { parseIdeasResult } from "./ideas-parse";

describe("parseIdeasResult : keyword_ideas", () => {
  const parsed = parseIdeasResult("keyword_ideas", KEYWORD_IDEAS_RESULT);

  it("normalise les mots-clés, ignore les idées sans mot-clé et fusionne les doublons", () => {
    expect(parsed.ideas.map((i) => i.keyword)).toEqual([
      "assurance auto",
      "assurance auto pas chère",
      "comment choisir une assurance auto",
    ]);
  });

  it("garde la première occurrence d'un doublon", () => {
    expect(parsed.ideas[0].volume).toBe(110000);
  });

  it("total vient de total_count", () => {
    expect(parsed.total).toBe(4521);
  });

  it("lit les chiffres, la difficulté et son niveau, l'intention", () => {
    const first = parsed.ideas[0];
    expect(first).toMatchObject({
      volume: 110000,
      cpc: 4.52,
      competition: 0.87,
      difficulty: 62,
      difficultyLevel: expect.any(String),
      intent: "commercial",
      wordCount: 2,
    });
    expect(parsed.ideas[1].wordCount).toBe(4);
  });

  it("chiffres inconnus à null, jamais 0 ; intention inconnue à null ; concurrence hors 0-1 à null", () => {
    const unknown = parsed.ideas[2];
    expect(unknown).toMatchObject({
      volume: null,
      cpc: null,
      competition: null,
      difficulty: null,
      difficultyLevel: null,
      intent: null,
      serpFeatures: [],
    });
  });

  it("éléments de la page de résultats : types inconnus ignorés, video_carousel devient video, sans doublon, ordre de SERP_FEATURES", () => {
    expect(parsed.ideas[0].serpFeatures).toEqual(["people_also_ask", "images", "video"]);
    expect(parsed.ideas[1].serpFeatures).toEqual(["ai_overview", "featured_snippet"]);
  });

  it("tendance : 12 derniers mois triés, mois sans volume à null", () => {
    const shuffled = structuredClone(KEYWORD_IDEAS_RESULT);
    const info = shuffled.items[0].keyword_info as { monthly_searches: unknown[] };
    info.monthly_searches.reverse();
    const trend = parseIdeasResult("keyword_ideas", shuffled).ideas[0].trend;
    expect(trend).toHaveLength(12);
    // 13 mois fournis (du 2025-09 au 2026-09) : le plus ancien (90000) est écarté, le mois nul reste nul
    expect(trend).toEqual([95000, null, 100000, 105000, 110000, 120000, 130000, 125000, 115000, 110000, 112000, 108000]);
  });

  it("tendance et sujet parent absents (propriété absente) quand l'API ne les fournit pas", () => {
    const second = parsed.ideas[1];
    expect("trend" in second).toBe(false);
    expect("parentTopic" in second).toBe(false);
    expect(parsed.ideas[0].parentTopic).toBe("assurance automobile");
  });
});

describe("parseIdeasResult : related_keywords", () => {
  const parsed = parseIdeasResult("related_keywords", RELATED_KEYWORDS_RESULT);

  it("lit keyword_data et ignore les éléments sans données", () => {
    expect(parsed.ideas.map((i) => i.keyword)).toEqual(["assurance auto", "assurance voiture"]);
    expect(parsed.ideas[1]).toMatchObject({ volume: 40500, intent: "informational", parentTopic: "assurance auto" });
    expect(parsed.ideas[0].serpFeatures).toEqual(["local_pack", "knowledge_graph"]);
  });

  it("total vient de total_count", () => {
    expect(parsed.total).toBe(230);
  });
});

describe("parseIdeasResult : réponses illisibles", () => {
  it("sans total_count, total = nombre d'idées", () => {
    const parsed = parseIdeasResult("keyword_suggestions", { items: [{ keyword: "a" }, { keyword: "b" }] });
    expect(parsed.total).toBe(2);
  });

  it("réponse vide", () => {
    expect(parseIdeasResult("keyword_ideas", EMPTY_IDEAS_RESULT)).toEqual({ ideas: [], total: 0 });
  });

  it.each([undefined, null, "texte", 42, [], { items: "non" }, { items: [null, 3, "x", {}] }])("ne lève pas pour %j", (input) => {
    for (const call of ["keyword_ideas", "related_keywords", "keyword_suggestions"] as const) {
      expect(parseIdeasResult(call, input)).toEqual({ ideas: [], total: 0 });
    }
  });

  it("champs mal typés : null, sans exception", () => {
    const parsed = parseIdeasResult("keyword_ideas", {
      items: [{ keyword: "x", keyword_info: { search_volume: "12", cpc: NaN, monthly_searches: "non" }, serp_info: { serp_item_types: "images" } }],
    });
    expect(parsed.ideas[0]).toMatchObject({ volume: null, cpc: null, serpFeatures: [] });
    expect("trend" in parsed.ideas[0]).toBe(false);
  });
});
