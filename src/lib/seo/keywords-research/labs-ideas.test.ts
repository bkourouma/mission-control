import { describe, expect, it } from "vitest";
import { IDEAS_MAX_LIMIT, LABS_CALLS, QUESTION_WORDS, estimateIdeasCost } from "./cost";
import type { IdeasProviderRequest, LabsCallRequest, LabsCallResponse, LabsRunner } from "./engine-types";
import { EMPTY_IDEAS_RESULT, KEYWORD_IDEAS_RESULT, RELATED_KEYWORDS_RESULT } from "./fixtures/ideas";
import { fetchIdeas } from "./labs-ideas";

/** Runner simulé : enregistre les requêtes et renvoie la réponse de fixture. */
function fakeRunner(result: unknown, costUsd = 0.05): LabsRunner & { requests: LabsCallRequest[] } {
  const requests: LabsCallRequest[] = [];
  return {
    requests,
    async call(request): Promise<LabsCallResponse> {
      requests.push(request);
      return { result, costUsd, taskId: "tache-1" };
    },
  };
}

const base: IdeasProviderRequest = { seed: "  Assurance AUTO ", call: "keyword_ideas", locationCode: 2250, languageCode: "fr", limit: 700 };
const endpoint = (id: string) => LABS_CALLS.find((c) => c.id === id)?.endpoint;

describe("fetchIdeas : corps des requêtes", () => {
  it("keyword_ideas", async () => {
    const runner = fakeRunner(KEYWORD_IDEAS_RESULT);
    await fetchIdeas(runner, base);
    expect(runner.requests).toHaveLength(1);
    const [req] = runner.requests;
    expect(req.id).toBe("keyword_ideas");
    expect(req.service).toBe("kw_ideas");
    expect(req.path).toBe(endpoint("keyword_ideas"));
    expect(req.body).toEqual({
      keywords: ["assurance auto"],
      location_code: 2250,
      language_code: "fr",
      limit: 700,
      include_serp_info: true,
      order_by: ["keyword_info.search_volume,desc"],
    });
  });

  it("related_keywords", async () => {
    const runner = fakeRunner(RELATED_KEYWORDS_RESULT);
    await fetchIdeas(runner, { ...base, call: "related_keywords", limit: 300 });
    const [req] = runner.requests;
    expect(req.id).toBe("related_keywords");
    expect(req.service).toBe("kw_related");
    expect(req.path).toBe(endpoint("related_keywords"));
    expect(req.body).toEqual({
      keyword: "assurance auto",
      location_code: 2250,
      language_code: "fr",
      limit: 300,
      depth: 3,
      include_serp_info: true,
      order_by: ["keyword_data.keyword_info.search_volume,desc"],
    });
  });

  it("keyword_suggestions sans filtre", async () => {
    const runner = fakeRunner(KEYWORD_IDEAS_RESULT);
    await fetchIdeas(runner, { ...base, call: "keyword_suggestions" });
    const [req] = runner.requests;
    expect(req.service).toBe("kw_suggestions");
    expect(req.path).toBe(endpoint("keyword_suggestions"));
    expect(req.body).toEqual({
      keyword: "assurance auto",
      location_code: 2250,
      language_code: "fr",
      limit: 700,
      include_serp_info: true,
      order_by: ["keyword_info.search_volume,desc"],
    });
    expect(req.body).not.toHaveProperty("filters");
  });

  it("questionsOnly : une seule condition regex sur les mots interrogatifs échappés", async () => {
    const runner = fakeRunner(KEYWORD_IDEAS_RESULT);
    await fetchIdeas(runner, { ...base, call: "keyword_suggestions", questionsOnly: true });
    const body = runner.requests[0].body as { filters: unknown[] };
    expect(body.filters).toHaveLength(3);
    expect(body.filters.slice(0, 2)).toEqual(["keyword", "regex"]);
    const pattern = String(body.filters[2]);
    expect(pattern.startsWith("^(")).toBe(true);
    expect(pattern.endsWith(") ")).toBe(true);
    expect(pattern.split("|")).toHaveLength(QUESTION_WORDS.length);
    for (const word of QUESTION_WORDS) expect(pattern).toContain(word);
    // La regex est valide et reconnaît une question
    const re = new RegExp(pattern);
    expect(re.test("comment choisir une assurance auto")).toBe(true);
    expect(re.test("est-ce que l'assurance est obligatoire")).toBe(true);
    expect(re.test("assurance auto comment")).toBe(false);
  });

  it("questionsOnly est sans effet hors keyword_suggestions", async () => {
    const runner = fakeRunner(KEYWORD_IDEAS_RESULT);
    await fetchIdeas(runner, { ...base, questionsOnly: true });
    expect(runner.requests[0].body).not.toHaveProperty("filters");
  });
});

describe("fetchIdeas : limite et estimation", () => {
  it("limite ramenée dans [1, IDEAS_MAX_LIMIT]", async () => {
    const runner = fakeRunner(EMPTY_IDEAS_RESULT);
    await fetchIdeas(runner, { ...base, limit: 0 });
    await fetchIdeas(runner, { ...base, limit: 5000 });
    expect((runner.requests[0].body as { limit: number }).limit).toBe(1);
    expect((runner.requests[1].body as { limit: number }).limit).toBe(IDEAS_MAX_LIMIT);
  });

  it("estimation transmise au runner, d'après la limite bornée", async () => {
    const runner = fakeRunner(EMPTY_IDEAS_RESULT);
    await fetchIdeas(runner, { ...base, limit: 5000 });
    await fetchIdeas(runner, { ...base, call: "related_keywords", limit: 100 });
    expect(runner.requests[0].estimatedUsd).toBe(estimateIdeasCost("broad", IDEAS_MAX_LIMIT).usd);
    expect(runner.requests[1].estimatedUsd).toBe(estimateIdeasCost("related", 100).usd);
    expect(runner.requests[0].estimatedUsd).toBeGreaterThan(runner.requests[1].estimatedUsd);
  });
});

describe("fetchIdeas : résultat", () => {
  it("renvoie les idées lues et le coût réel du runner", async () => {
    const runner = fakeRunner(KEYWORD_IDEAS_RESULT, 0.0963);
    const out = await fetchIdeas(runner, base);
    expect(out.costUsd).toBe(0.0963);
    expect(out.data.total).toBe(4521);
    expect(out.data.ideas.map((i) => i.keyword)[0]).toBe("assurance auto");
  });

  it("lit related_keywords avec la bonne forme", async () => {
    const out = await fetchIdeas(fakeRunner(RELATED_KEYWORDS_RESULT), { ...base, call: "related_keywords" });
    expect(out.data.ideas.map((i) => i.keyword)).toEqual(["assurance auto", "assurance voiture"]);
  });

  it("réponse vide ou absente : aucune idée, coût conservé", async () => {
    for (const result of [EMPTY_IDEAS_RESULT, undefined, null]) {
      const out = await fetchIdeas(fakeRunner(result, 0.012), base);
      expect(out).toEqual({ data: { ideas: [], total: 0 }, costUsd: 0.012 });
    }
  });

  it("une seule requête facturée par recherche", async () => {
    const runner = fakeRunner(KEYWORD_IDEAS_RESULT);
    await fetchIdeas(runner, base);
    expect(runner.requests).toHaveLength(1);
  });
});

describe("fetchIdeas : erreurs", () => {
  it("l'erreur du runner remonte telle quelle", async () => {
    const boom = new Error("Plafond atteint");
    const runner: LabsRunner = {
      async call() {
        throw boom;
      },
    };
    await expect(fetchIdeas(runner, base)).rejects.toBe(boom);
  });
});
