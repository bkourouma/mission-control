import { describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiCompleteOptions } from "@/lib/seo/ai/types";
import type { AiPort } from "@/lib/seo/writing/ai-port";
import type { EngineSource } from "../ports";
import { EXCERPT_MAX, type OriginalityReport } from "../types";
import { analyzeParaphrases, mergeParaphrases, paraphraseUnavailable, truncateExcerpt } from "./analyze";
import type { CandidatePair } from "./types";

type Judgment = { id: number; verdict: "paraphrase" | "distinct"; confidence: number };
type Reply = { judgments: Judgment[] } | Error | undefined;

function fakeAi(replies: Reply[] = [], costUsd = 0.002) {
  const calls: AiCompleteOptions<unknown>[] = [];
  const aiComplete = vi.fn(async (options: AiCompleteOptions<unknown>) => {
    calls.push(options);
    const reply = replies[calls.length - 1];
    if (reply instanceof Error) throw reply;
    let data = reply;
    if (!data) {
      const ids = [...options.user.matchAll(/^Paire (\d+)$/gm)].map((m) => Number(m[1]));
      data = { judgments: ids.map((id) => ({ id, verdict: "paraphrase" as const, confidence: 90 })) };
    }
    return { data, usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd, costSource: "reported" as const }, model: "m", truncated: false };
  });
  const ai = { getAiState: () => ({ configured: true, model: "m", message: null }), aiComplete, aiStream: vi.fn() } as unknown as AiPort;
  return { ai, calls };
}

function pair(id: number, overrides: Partial<CandidatePair> = {}): CandidatePair {
  return { id, start: id * 100, end: id * 100 + 50, text: `Phrase ${id}`, wordCount: 9, sourceId: "s2", sourceText: `Source ${id}`, similarity: 0.6, ...overrides };
}
const pairs = (n: number) => Array.from({ length: n }, (_, i) => pair(i + 1));

const SOURCES: EngineSource[] = [
  { id: "s1", kind: "COMPETITOR", label: "Concurrent 1", url: "https://a.example/1", documentId: null, position: 1, text: "un deux trois" },
  { id: "s2", kind: "SITE_DOCUMENT", label: "Autre page", url: null, documentId: "doc-9", position: null, text: "mot  de   la\nsource complète ici" },
];

const REPORT: OriginalityReport = {
  score: 62,
  level: "MOYEN" as OriginalityReport["level"],
  wordCount: 800,
  copiedWordCount: 120,
  sources: [{ id: "s1", kind: "COMPETITOR", label: "Concurrent 1", url: "https://a.example/1", documentId: null, position: 1, wordCount: 3 }],
  sourcesCompared: 5,
  passages: [{ start: 0, end: 20, wordCount: 4, sourceId: "s1", excerpt: "x" }],
  repeats: [{ start: 5, end: 9, wordCount: 3, occurrences: 2 }],
  failures: [{ url: "https://b.example", reason: "illisible" }],
};

const input = (over: Partial<Parameters<typeof analyzeParaphrases>[0]> = {}) => ({
  text: "texte",
  report: REPORT,
  sources: SOURCES,
  siteId: "site-1",
  documentId: "doc-1",
  ...over,
});
const run = (pairList: CandidatePair[], replies: Reply[] = [], over = {}) => {
  const a = fakeAi(replies);
  const preselect = vi.fn(() => pairList);
  return { a, preselect, promise: analyzeParaphrases(input(over), { ai: a.ai, preselect }) };
};

describe("analyzeParaphrases", () => {
  it("aucune paire : aucun appel IA, analyse vide réussie", async () => {
    const { a, preselect, promise } = run([]);
    const out = await promise;
    expect(a.calls).toHaveLength(0);
    expect(out).toEqual({ paraphrases: [], extraSources: [], analysis: { checked: true, pairsJudged: 0, costUsd: 0, message: null } });
    expect(preselect).toHaveBeenCalledWith({ text: "texte", sources: SOURCES, copied: REPORT.passages });
  });

  it("convertit les paires jugées en passages (offsets, mots, source, confiance), triés par start", async () => {
    const list = [pair(2, { start: 300, end: 360, wordCount: 11 }), pair(1, { start: 100, end: 150, sourceId: "s1" })];
    const out = await run(list, [
      { judgments: [{ id: 2, verdict: "paraphrase", confidence: 85 }, { id: 1, verdict: "paraphrase", confidence: 72 }] },
    ]).promise;
    expect(out.paraphrases).toEqual([
      { start: 100, end: 150, wordCount: 9, sourceId: "s1", excerpt: "Source 1", confidence: 72 },
      { start: 300, end: 360, wordCount: 11, sourceId: "s2", excerpt: "Source 2", confidence: 85 },
    ]);
    expect(out.analysis).toEqual({ checked: true, pairsJudged: 2, costUsd: 0.002, message: null });
  });

  it("seuil : 69 écarté, 70 gardé ; « distinct » écarté", async () => {
    const out = await run(pairs(3), [
      {
        judgments: [
          { id: 1, verdict: "paraphrase", confidence: 69 },
          { id: 2, verdict: "paraphrase", confidence: 70 },
          { id: 3, verdict: "distinct", confidence: 99 },
        ],
      },
    ]).promise;
    expect(out.paraphrases.map((p) => p.start)).toEqual([200]);
    expect(out.analysis.pairsJudged).toBe(3);
  });

  it("écarte les phrases qui chevauchent un passage repris ou une autre reformulation", async () => {
    const list = [
      pair(1, { start: 10, end: 60 }), // chevauche le passage repris 0-20
      pair(2, { start: 200, end: 260 }),
      pair(3, { start: 250, end: 300 }), // chevauche la 2 ; moins sûre
    ];
    const out = await run(list, [
      { judgments: [{ id: 1, verdict: "paraphrase", confidence: 99 }, { id: 2, verdict: "paraphrase", confidence: 90 }, { id: 3, verdict: "paraphrase", confidence: 80 }] },
    ]).promise;
    expect(out.paraphrases.map((p) => p.start)).toEqual([200]);
  });

  it("tronque l'extrait à EXCERPT_MAX avec une ellipse", async () => {
    const long = "mot ".repeat(200);
    const out = await run([pair(1, { sourceText: long })], [{ judgments: [{ id: 1, verdict: "paraphrase", confidence: 90 }] }]).promise;
    const excerpt = out.paraphrases[0].excerpt;
    expect(excerpt.length).toBeLessThanOrEqual(EXCERPT_MAX);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(truncateExcerpt("court")).toBe("court");
  });

  it("construit extraSources pour les sources absentes de report.sources", async () => {
    const out = await run([pair(1), pair(2, { sourceId: "s1", start: 500, end: 550 })]).promise;
    expect(out.extraSources).toEqual([
      { id: "s2", kind: "SITE_DOCUMENT", label: "Autre page", url: null, documentId: "doc-9", position: null, wordCount: 6 },
    ]);
  });

  it("échec total (cap_reached) : aucune exception, message de l'AiError, checked faux", async () => {
    const out = await run(pairs(3), [new AiError("cap_reached", "Le plafond mensuel est atteint.")]).promise;
    expect(out.paraphrases).toEqual([]);
    expect(out.analysis).toEqual({ checked: false, pairsJudged: 0, costUsd: 0, message: "Le plafond mensuel est atteint." });
  });

  it.each(["not_configured", "invalid_output"] as const)("échec total (%s) : message conservé", async (code) => {
    const out = await run(pairs(3), [new AiError(code, "Message IA.")]).promise;
    expect(out.analysis.checked).toBe(false);
    expect(out.analysis.message).toBe("Message IA.");
  });

  it("erreur inconnue : message générique sans détail", async () => {
    const out = await run(pairs(3), [new Error("secret sk-or-abc")]).promise;
    expect(out.analysis.message).toBe("L'analyse des reformulations a échoué : l'analyse exacte est conservée.");
  });

  it("échec partiel : garde le 1er lot et signale une analyse incomplète", async () => {
    const out = await run(pairs(20), [undefined, new AiError("timeout", "Le modèle a mis trop de temps à répondre.")]).promise;
    expect(out.analysis.checked).toBe(true);
    expect(out.analysis.pairsJudged).toBe(15);
    expect(out.paraphrases).toHaveLength(15);
    expect(out.analysis.message).toBe("Seule une partie des phrases a pu être examinée (Le modèle a mis trop de temps à répondre).");
  });

  it("annulation : ne lève pas, aucun jugement", async () => {
    const controller = new AbortController();
    controller.abort();
    const { a, promise } = run(pairs(3), [], { signal: controller.signal });
    const out = await promise;
    expect(a.calls).toHaveLength(0);
    expect(out.analysis.checked).toBe(false);
    expect(out.analysis.message).toBeTruthy();
  });

  it("aucun jugement exploitable : checked faux avec message", async () => {
    const out = await run(pairs(2), [{ judgments: [] }]).promise;
    expect(out.analysis.checked).toBe(false);
    expect(out.analysis.message).toContain("aucun jugement");
  });

  it("ne lève pas si la présélection échoue", async () => {
    const out = await analyzeParaphrases(input(), {
      ai: fakeAi().ai,
      preselect: () => {
        throw new Error("boum");
      },
    });
    expect(out.analysis.checked).toBe(false);
    expect(out.paraphrases).toEqual([]);
  });

  it("utilise l'usage « paraphrase »", async () => {
    const { a, promise } = run(pairs(1));
    await promise;
    expect(a.calls[0].usage).toBe("paraphrase");
  });
});

describe("mergeParaphrases", () => {
  it("ajoute reformulations, analyse et sources sans toucher à l'analyse exacte", async () => {
    const outcome = await run([pair(1)]).promise;
    const frozen = structuredClone(REPORT);
    const merged = mergeParaphrases(REPORT, outcome);
    expect(REPORT).toEqual(frozen); // pas de mutation
    expect(merged).not.toBe(REPORT);
    expect(merged.paraphrases).toEqual(outcome.paraphrases);
    expect(merged.paraphraseAnalysis).toEqual(outcome.analysis);
    expect(merged.sources.map((s) => s.id)).toEqual(["s1", "s2"]);
    for (const key of ["score", "level", "wordCount", "copiedWordCount", "sourcesCompared", "passages", "repeats", "failures"] as const) {
      expect(merged[key]).toEqual(REPORT[key]);
    }
  });
});

describe("paraphraseUnavailable", () => {
  it("renvoie une analyse non effectuée", () => {
    expect(paraphraseUnavailable("Indisponible.")).toEqual({ checked: false, pairsJudged: 0, costUsd: 0, message: "Indisponible." });
  });
});
