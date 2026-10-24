import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";

const navigation = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock("@/lib/navigate", () => navigation);

import { DEMO_DOCUMENT_IDS, createDemoWritingApi } from "./writing-demo";
import { createRemoteWritingApi, parseOriginalityQuote, parseRewriteQuote, parseRewriteResult } from "./writing-api";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const BASE = "/api/seo/s/redaction";

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const r of responses) fetchMock.mockResolvedValueOnce(r);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function lastCall(fetchMock: ReturnType<typeof vi.fn>, index = 0) {
  const [url, init] = fetchMock.mock.calls[index] as [string, RequestInit | undefined];
  return { url, init: init ?? {}, body: init?.body ? JSON.parse(init.body as string) : undefined };
}

const PROPOSAL = { passageIndex: 1, start: 10, end: 80, original: "texte repris", rewritten: "texte reformulé", stillCopied: false, note: "Le mot-clé a été conservé." };
const RUN = {
  id: "run1", documentId: "d1", createdAt: "2026-10-24T10:00:00.000Z", contentHash: "h", costUsd: 0.004, fromCache: false, stale: false,
  report: {
    score: 80, level: "watch", wordCount: 200, copiedWordCount: 20, sources: [], sourcesCompared: 1, passages: [], repeats: [], failures: [],
    paraphrases: [{ start: 0, end: 30, wordCount: 6, sourceId: "s1", excerpt: "extrait", confidence: 85 }],
    paraphraseAnalysis: { checked: true, pairsJudged: 4, costUsd: 0.003, message: null },
  },
};

beforeEach(() => navigation.hardNavigate.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("API distante : originalité et réécriture (phase 3)", () => {
  const api = () => createRemoteWritingApi("s");

  it("quoteOriginality sans option appelle /devis sans paramètre", async () => {
    const fetchMock = stubFetch(json({ quote: { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.002, siteDocuments: 1 } }));
    const quote = await api().quoteOriginality("d1");
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/originalite/devis`);
    expect(quote.aiCostUsd).toBeUndefined();
  });

  it("quoteOriginality avec withParaphrase ajoute ?paraphrase=1 et lit aiCostUsd", async () => {
    const fetchMock = stubFetch(json({ quote: { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.005, siteDocuments: 1, aiCostUsd: 0.003 } }));
    const quote = await api().quoteOriginality("d1", { withParaphrase: true });
    expect(lastCall(fetchMock).url).toBe(`${BASE}/documents/d1/originalite/devis?paraphrase=1`);
    expect(quote.aiCostUsd).toBe(0.003);
  });

  it("runOriginality envoie withParaphrase et relit un relevé avec reformulations", async () => {
    const fetchMock = stubFetch(json({ run: RUN }));
    const run = await api().runOriginality("d1", { maxCostUsd: 0.01, withParaphrase: true });
    const call = lastCall(fetchMock);
    expect(call.url).toBe(`${BASE}/documents/d1/originalite`);
    expect(call.init.method).toBe("POST");
    expect(call.body).toEqual({ maxCostUsd: 0.01, withParaphrase: true });
    expect(run.report.paraphrases).toHaveLength(1);
    expect(run.report.paraphraseAnalysis?.pairsJudged).toBe(4);
  });

  it("quoteRewrite et runRewrite appellent les routes de réécriture et valident les réponses", async () => {
    const fetchMock = stubFetch(json({ passages: 2, estimatedCostUsd: 0.004 }), json({ proposals: [PROPOSAL], costUsd: 0.003 }));
    const quote = await api().quoteRewrite("d1", { runId: "run1", passageIndexes: [0, 1] });
    expect(quote).toEqual({ passages: 2, estimatedCostUsd: 0.004 });
    const first = lastCall(fetchMock, 0);
    expect(first.url).toBe(`${BASE}/documents/d1/originalite/reecriture/devis`);
    expect(first.init.method).toBe("POST");
    expect(first.body).toEqual({ runId: "run1", passageIndexes: [0, 1] });

    const result = await api().runRewrite("d1", { runId: "run1", passageIndexes: [1], maxCostUsd: 0.01 });
    expect(result.proposals).toEqual([PROPOSAL]);
    const second = lastCall(fetchMock, 1);
    expect(second.url).toBe(`${BASE}/documents/d1/originalite/reecriture`);
    expect(second.body).toEqual({ runId: "run1", passageIndexes: [1], maxCostUsd: 0.01 });
  });

  it("conserve le message d'une erreur 409 de la réécriture", async () => {
    stubFetch(json({ error: "Le texte a changé depuis cette analyse.", code: "run_stale" }, 409));
    await expect(api().runRewrite("d1", { runId: "run1", passageIndexes: [0], maxCostUsd: 0.01 })).rejects.toMatchObject({ status: 409, message: "Le texte a changé depuis cette analyse." });
  });

  it("les parseurs acceptent la forme nue ou enveloppée et refusent le reste en 502", () => {
    expect(parseRewriteQuote({ quote: { passages: 1, estimatedCostUsd: 0.001 } })).toEqual({ passages: 1, estimatedCostUsd: 0.001 });
    expect(parseRewriteResult({ result: { proposals: [], costUsd: 0 } })).toEqual({ proposals: [], costUsd: 0 });
    expect(() => parseRewriteQuote({ passages: "3" })).toThrow(ApiError);
    expect(() => parseRewriteResult({ proposals: [{ passageIndex: 0 }], costUsd: 0 })).toThrow(ApiError);
    expect(() => parseOriginalityQuote({ pagesToRead: 1, serpCached: true, estimatedCostUsd: 0, siteDocuments: 0, aiCostUsd: -2 })).toThrow(ApiError);
  });
});

describe("API de démonstration : originalité et réécriture (phase 3)", () => {
  const make = () => createDemoWritingApi({ latencyMs: 0 });
  const id = DEMO_DOCUMENT_IDS.article;

  it("le devis avec paraphrase ajoute la part IA", async () => {
    const api = make();
    const base = await api.quoteOriginality(id);
    const withAi = await api.quoteOriginality(id, { withParaphrase: true });
    expect(base.aiCostUsd).toBeUndefined();
    expect(withAi.aiCostUsd).toBeGreaterThan(0);
    expect(withAi.estimatedCostUsd).toBeCloseTo(base.estimatedCostUsd + withAi.aiCostUsd!, 10);
  });

  it("refuse un plafond inférieur au devis avec paraphrase, puis la renvoie dans le relevé", async () => {
    const api = make();
    const quote = await api.quoteOriginality(id, { withParaphrase: true });
    await expect(api.runOriginality(id, { maxCostUsd: 0.002, withParaphrase: true })).rejects.toMatchObject({ status: 409 });
    const run = await api.runOriginality(id, { maxCostUsd: quote.estimatedCostUsd, withParaphrase: true });
    expect(run.report.paraphrases).toEqual([]);
    expect(run.report.paraphraseAnalysis?.checked).toBe(true);
    const plain = await api.runOriginality(id, { maxCostUsd: 0.002 });
    expect(plain.report.paraphrases).toBeUndefined();
  });

  it("la réécriture contrôle le relevé et les passages (aucun passage repris en démonstration)", async () => {
    const api = make();
    await expect(api.quoteRewrite(id, { runId: "inconnu", passageIndexes: [0] })).rejects.toMatchObject({ status: 404 });
    const run = await api.runOriginality(id, { maxCostUsd: 0.002 });
    await expect(api.quoteRewrite(id, { runId: run.id, passageIndexes: [0] })).rejects.toMatchObject({ status: 400 });
    await expect(api.runRewrite(id, { runId: run.id, passageIndexes: [], maxCostUsd: 0.01 })).rejects.toMatchObject({ status: 400 });
  });
});
