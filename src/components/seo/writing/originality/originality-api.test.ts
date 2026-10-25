import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { SCORE_THRESHOLDS, MAX_SOURCES, type OriginalityRun } from "@/lib/seo/originality/types";
import { createRemoteWritingApi, parseOriginalityOverview, parseOriginalityQuote, parseOriginalityRun } from "../writing-api";
import { createDemoWritingApi } from "../writing-demo";

const navigation = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock("@/lib/navigate", () => navigation);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const RUN: OriginalityRun = {
  id: "r1",
  documentId: "d1",
  createdAt: "2026-10-24T10:00:00.000Z",
  contentHash: "abc",
  costUsd: 0.002,
  fromCache: false,
  stale: false,
  report: {
    score: 72,
    level: "watch",
    wordCount: 500,
    copiedWordCount: 140,
    sources: [{ id: "s1", kind: "COMPETITOR", label: "Page", url: "https://x.fr/a", documentId: null, position: 3, wordCount: 900 }],
    sourcesCompared: 12,
    passages: [{ start: 10, end: 200, wordCount: 30, sourceId: "s1", excerpt: "extrait" }],
    repeats: [{ start: 300, end: 360, wordCount: 10, occurrences: 2 }],
    failures: [{ url: "https://y.fr", reason: "Page illisible." }],
  },
};

afterEach(() => vi.unstubAllGlobals());

function stubFetch(...responses: Response[]) {
  const fetchMock = vi.fn();
  for (const r of responses) fetchMock.mockResolvedValueOnce(r);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("contrat partagé", () => {
  it("expose les constantes de la spécification", () => {
    expect(SCORE_THRESHOLDS).toEqual({ good: 85, watch: 60 });
    expect(MAX_SOURCES).toBe(35);
  });
});

describe("lecture des réponses d'originalité", () => {
  it("accepte un relevé complet (enveloppé ou nu) et un état vide", () => {
    expect(parseOriginalityRun({ run: RUN })).toEqual(RUN);
    expect(parseOriginalityRun(RUN)).toEqual(RUN);
    expect(parseOriginalityOverview({ latest: null, history: [] })).toEqual({ latest: null, history: [] });
    const overview = { latest: RUN, history: [{ id: "r1", createdAt: RUN.createdAt, score: 72, level: "watch", stale: false }] };
    expect(parseOriginalityOverview(overview)).toEqual(overview);
    expect(parseOriginalityQuote({ quote: { pagesToRead: 10, serpCached: true, estimatedCostUsd: 0, siteDocuments: 4 } }).pagesToRead).toBe(10);
  });

  it("refuse une forme inattendue avec une erreur 502 en français", () => {
    expect(() => parseOriginalityRun({ run: { ...RUN, report: { score: 150 } } })).toThrow(ApiError);
    expect(() => parseOriginalityOverview({ latest: "x" })).toThrow("Réponse inattendue du serveur.");
    expect(() => parseOriginalityQuote({ quote: { pagesToRead: -1 } })).toThrow(ApiError);
  });
});

describe("WritingApi distante : originalité", () => {
  const BASE = "/api/seo/s/redaction/documents/d1/originalite";

  it("lit le relevé, le devis et lance l'analyse sur les bonnes routes", async () => {
    const fetchMock = stubFetch(
      json({ latest: null, history: [] }),
      json({ quote: { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.002, siteDocuments: 3 } }),
      json({ run: RUN }),
    );
    const api = createRemoteWritingApi("s");
    expect(await api.getOriginality("d1")).toEqual({ latest: null, history: [] });
    expect((await api.quoteOriginality("d1")).siteDocuments).toBe(3);
    expect((await api.runOriginality("d1", { maxCostUsd: 0.002 })).report.score).toBe(72);

    const calls = fetchMock.mock.calls as [string, RequestInit | undefined][];
    expect(calls[0]![0]).toBe(BASE);
    expect(calls[1]![0]).toBe(`${BASE}/devis`);
    expect(calls[2]![0]).toBe(BASE);
    expect(calls[2]![1]?.method).toBe("POST");
    expect(JSON.parse(calls[2]![1]!.body as string)).toEqual({ maxCostUsd: 0.002 });
  });

  it("transmet l'option reformulations au devis et au lancement", async () => {
    const fetchMock = stubFetch(
      json({ quote: { pagesToRead: 10, serpCached: false, estimatedCostUsd: 0.012, siteDocuments: 3, aiCostUsd: 0.01 } }),
      json({ run: RUN }),
    );
    const api = createRemoteWritingApi("s");
    expect((await api.quoteOriginality("d1", { withParaphrase: true })).aiCostUsd).toBe(0.01);
    await api.runOriginality("d1", { maxCostUsd: 0.012, withParaphrase: true });
    const calls = fetchMock.mock.calls as [string, RequestInit | undefined][];
    expect(calls[0]![0]).toBe(`${BASE}/devis?paraphrase=1`);
    expect(JSON.parse(calls[1]![1]!.body as string)).toEqual({ maxCostUsd: 0.012, withParaphrase: true });
  });

  it("conserve le statut et le message des erreurs du serveur (501, 409)", async () => {
    stubFetch(json({ error: "L'analyse d'originalité n'est pas encore disponible." }, 501), json({ error: "Le coût a changé.", code: "cost_changed" }, 409));
    const api = createRemoteWritingApi("s");
    await expect(api.quoteOriginality("d1")).rejects.toMatchObject({ status: 501, message: "L'analyse d'originalité n'est pas encore disponible." });
    await expect(api.runOriginality("d1", { maxCostUsd: 0 })).rejects.toMatchObject({ status: 409 });
  });
});

describe("WritingApi de démonstration : originalité", () => {
  it("n'a aucun relevé au départ, puis en garde un, périmé quand le texte change", async () => {
    const api = createDemoWritingApi({ latencyMs: 0 });
    const [first] = await api.listDocuments();
    expect(await api.getOriginality(first!.id)).toEqual({ latest: null, history: [] });
    const quote = await api.quoteOriginality(first!.id);
    expect(quote.estimatedCostUsd).toBeGreaterThan(0);

    const run = await api.runOriginality(first!.id, { maxCostUsd: quote.estimatedCostUsd });
    expect(run.report.score).toBe(100);
    const overview = await api.getOriginality(first!.id);
    expect(overview.latest).toMatchObject({ id: run.id, stale: false });
    expect(overview.history).toHaveLength(1);

    await api.updateDocument(first!.id, { content: "<p>Un tout autre texte.</p>" });
    expect((await api.getOriginality(first!.id)).latest?.stale).toBe(true);
  });

  it("refuse un plafond inférieur au devis", async () => {
    const api = createDemoWritingApi({ latencyMs: 0 });
    const [first] = await api.listDocuments();
    await expect(api.runOriginality(first!.id, { maxCostUsd: 0 })).rejects.toMatchObject({ status: 409 });
  });
});
