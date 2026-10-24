import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { NOW, envelope, mockTransport } from "@/lib/dataforseo/test-helpers";
import { HttpError, notFound } from "@/lib/http";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import type { WritingSite } from "@/lib/seo/writing/route-kit";
import { createMemorySerpTopCache } from "@/lib/seo/writing/serp-top10";
import { emptyBrief, type WritingDocumentDto } from "@/lib/seo/writing/types";
import { OriginalityHttpError } from "./errors";
import { isDocumentLocked } from "./lock";
import type { ComputeOriginality, EngineInput, SiteTextRow } from "./ports";
import { getOriginalityOverview, getOriginalityQuote, runOriginality, type OriginalityDeps } from "./service";
import { serpCacheTarget } from "./serp-source";
import { createMemoryOriginalityStore } from "./store";
import type { AiPort } from "@/lib/seo/writing/ai-port";
import { SERP_LIVE_COST_PER_PAGE_USD } from "@/lib/seo/keywords-research/cost";
import { estimateParaphraseMaxCostUsd } from "./paraphrase/quote";
import type { AnalyzeParaphrasesInput, ParaphraseOutcome } from "./paraphrase/types";
import type { OriginalityReport } from "./types";

const KEYWORD = "logiciel immo";
const LOCATION = 2250;
const LANG = "fr";
const words = (n: number, prefix = "mot") => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");

const SITE: WritingSite = {
  id: "site1",
  name: "Mon site",
  domain: "monsite.ci",
  scope: "domain",
  scopeValue: "",
  country: "CI",
  language: "fr",
  archivedAt: null,
};

function makeDoc(extra: Partial<WritingDocumentDto> = {}): WritingDocumentDto {
  return {
    id: "doc1",
    siteId: "site1",
    siteDomain: "monsite.ci",
    keyword: KEYWORD,
    locationCode: LOCATION,
    languageCode: LANG,
    title: "Mon texte",
    type: "ARTICLE",
    status: "DRAFT",
    brief: emptyBrief(KEYWORD),
    content: `<p>${words(120)}</p>`,
    sourceUrl: null,
    author: "vous",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...extra,
  } as WritingDocumentDto;
}

const organic = (rank: number, url: string) => ({
  type: "organic",
  rank_group: rank,
  url,
  domain: new URL(url).hostname,
  title: `Titre ${rank}`,
  description: `Description ${rank}`,
});
const SERP_RESULT = {
  items: [
    organic(1, "https://concurrent1.fr/a"),
    organic(2, "https://www.monsite.ci/page"),
    organic(3, "https://concurrent3.fr/c"),
  ],
};
const serpEnvelope = () => envelope([{ id: "t1", status_code: 20000, cost: 0.0021, result: [SERP_RESULT] }]);

const siteText = (id: string, minutes = 0): SiteTextRow => ({
  id,
  title: `Autre ${id}`,
  keyword: "autre",
  content: `<p>${words(100, id)}</p>`,
  updatedAt: new Date(NOW.getTime() - minutes * 60_000),
});

function page(url: string): ReadPage {
  return {
    url,
    finalUrl: url,
    title: `Page ${url}`,
    metaDescription: null,
    h1: null,
    lang: "fr",
    headings: [],
    text: words(100, "page"),
    wordCount: 100,
    imagesCount: 0,
    readAt: NOW.toISOString(),
  };
}

const okReport = (input: EngineInput): OriginalityReport => ({
  score: 90,
  level: "good",
  wordCount: 120,
  copiedWordCount: 0,
  sources: [],
  sourcesCompared: input.sources.length,
  passages: [],
  repeats: [],
  failures: [],
});

interface Setup {
  deps: OriginalityDeps;
  store: ReturnType<typeof createMemoryOriginalityStore>;
  transport: ReturnType<typeof mockTransport>;
  ledger: ReturnType<typeof createMemorySpendLedger>;
  cache: ReturnType<typeof createMemorySerpTopCache>;
  computeCalls: EngineInput[];
  readCalls: string[][];
  state: { site: WritingSite; doc: WritingDocumentDto; siteTexts: SiteTextRow[] };
}

function setup(opts: { configured?: boolean; siteTexts?: SiteTextRow[]; capUsd?: number; compute?: ComputeOriginality } = {}): Setup {
  const store = createMemoryOriginalityStore();
  const transport = mockTransport(() => serpEnvelope());
  const ledger = createMemorySpendLedger();
  const cache = createMemorySerpTopCache();
  const computeCalls: EngineInput[] = [];
  const readCalls: string[][] = [];
  const state = { site: { ...SITE }, doc: makeDoc(), siteTexts: opts.siteTexts ?? [] };
  const deps: OriginalityDeps = {
    store,
    compute:
      opts.compute ??
      ((input) => {
        computeCalls.push(input);
        return okReport(input);
      }),
    loadSiteTexts: async () => state.siteTexts,
    loadSite: async (id) => {
      if (id !== state.site.id) throw notFound("Site");
      return state.site;
    },
    loadDocument: async (siteId, docId) => {
      if (siteId !== state.doc.siteId || docId !== state.doc.id) throw notFound("Document");
      return state.doc;
    },
    serp: {
      ...(opts.configured === false ? { env: {} } : { transport }),
      ledger,
      cache,
      now: () => NOW,
      monthlyCapUsd: opts.capUsd ?? 5,
    },
    readPages: async (urls) => {
      readCalls.push(urls);
      return { pages: urls.map(page), failures: [] };
    },
    now: () => NOW,
  };
  return { deps, store, transport, ledger, cache, computeCalls, readCalls, state };
}

async function seedCache(cache: ReturnType<typeof createMemorySerpTopCache>, rowsUrls: string[]) {
  await cache.put(serpCacheTarget(KEYWORD), LOCATION, LANG, {
    payload: {
      v: 1,
      rows: rowsUrls.map((url, i) => ({ position: i + 1, url, domain: new URL(url).hostname, title: `T${i + 1}`, description: null })),
    },
    itemCount: rowsUrls.length,
    collectedAt: NOW,
  });
}

async function errorOf(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof HttpError) return err;
    throw err;
  }
  throw new Error("Une erreur était attendue.");
}
const codeOf = (err: HttpError): string | undefined => (err instanceof OriginalityHttpError ? err.code : undefined);

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("fetch interdit dans ces tests");
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runOriginality : ordre des contrôles", () => {
  it("404 : site introuvable, puis document introuvable (y compris d'un autre site)", async () => {
    const s = setup();
    expect((await errorOf(runOriginality("autre", "doc1", {}, s.deps))).status).toBe(404);
    expect((await errorOf(runOriginality("site1", "inconnu", {}, s.deps))).status).toBe(404);
    // Document d'un autre site : le chargeur le refuse
    s.state.doc = makeDoc({ siteId: "site2" });
    expect((await errorOf(runOriginality("site1", "doc1", {}, s.deps))).status).toBe(404);
    expect(s.transport.calls).toHaveLength(0);
  });

  it("404 passe avant 409 archivé", async () => {
    const s = setup();
    s.state.site = { ...SITE, archivedAt: NOW };
    expect((await errorOf(runOriginality("site1", "inconnu", {}, s.deps))).status).toBe(404);
  });

  it("409 site archivé, avant les contrôles de texte et de coût, sans verrou resté posé", async () => {
    const s = setup();
    s.state.site = { ...SITE, archivedAt: NOW };
    s.state.doc = makeDoc({ content: "" });
    const err = await errorOf(runOriginality("site1", "doc1", { maxCostUsd: -1 }, s.deps));
    expect(err.status).toBe(409);
    expect(codeOf(err)).toBe("site_archived");
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("409 run_running : deux appels simultanés, un seul passe", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const s = setup({
      configured: false,
      siteTexts: [siteText("a")],
      compute: (input) => okReport(input),
    });
    const slowLoader = s.deps.loadSiteTexts!;
    s.deps.loadSiteTexts = async (...args) => {
      await gate;
      return slowLoader(...args);
    };
    const first = runOriginality("site1", "doc1", {}, s.deps);
    const err = await errorOf(runOriginality("site1", "doc1", {}, s.deps));
    expect(err.status).toBe(409);
    expect(codeOf(err)).toBe("run_running");
    release();
    await first;
    expect(isDocumentLocked("doc1")).toBe(false);
    expect(s.store.rows).toHaveLength(1);
  });

  it("400 : montant confirmé invalide, avant le texte vide", async () => {
    const s = setup();
    s.state.doc = makeDoc({ content: "<p></p>" });
    for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const err = await errorOf(runOriginality("site1", "doc1", { maxCostUsd: bad }, s.deps));
      expect(err.status).toBe(400);
      expect(err.message).toBe("Le montant maximal confirmé est invalide.");
    }
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("400 no_text : texte vide", async () => {
    const s = setup();
    s.state.doc = makeDoc({ content: "<p> </p>" });
    const err = await errorOf(runOriginality("site1", "doc1", {}, s.deps));
    expect(err.status).toBe(400);
    expect(codeOf(err)).toBe("no_text");
    expect(err.message).toBe("Le texte est vide : rédigez-le avant d'analyser son originalité.");
    expect(s.transport.calls).toHaveLength(0);
  });

  it("503 : non configuré, sans cache et sans autre texte", async () => {
    const s = setup({ configured: false });
    const err = await errorOf(runOriginality("site1", "doc1", {}, s.deps));
    expect(err.status).toBe(503);
    expect(codeOf(err)).toBe("not_configured");
    expect(s.store.rows).toHaveLength(0);
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("402 : plafond mensuel atteint, rien n'est envoyé", async () => {
    const s = setup({ capUsd: 1 });
    await s.ledger.record({ service: "autre", costUsd: 1, at: NOW });
    const err = await errorOf(runOriginality("site1", "doc1", {}, s.deps));
    expect(err.status).toBe(402);
    expect(codeOf(err)).toBe("cap_reached");
    expect(s.transport.calls).toHaveLength(0);
  });

  it("409 cost_changed, puis succès avec un montant suffisant", async () => {
    const s = setup();
    const err = await errorOf(runOriginality("site1", "doc1", { maxCostUsd: 0 }, s.deps));
    expect(err.status).toBe(409);
    expect(codeOf(err)).toBe("cost_changed");
    expect(s.transport.calls).toHaveLength(0);
    expect(isDocumentLocked("doc1")).toBe(false);

    const run = await runOriginality("site1", "doc1", { maxCostUsd: 1 }, s.deps);
    expect(run.costUsd).toBeCloseTo(0.0021, 6);
    expect(s.transport.calls).toHaveLength(1);
  });
});

describe("runOriginality : déroulement", () => {
  it("relevé direct : coût réel, dépense étiquetée, site exclu des pages lues, sources transmises au moteur", async () => {
    const s = setup({ siteTexts: [siteText("a", 1), siteText("b", 2)] });
    const run = await runOriginality("site1", "doc1", {}, s.deps);
    expect(run.costUsd).toBeCloseTo(0.0021, 6);
    expect(run.fromCache).toBe(false);
    expect(run.stale).toBe(false);
    expect(run.documentId).toBe("doc1");
    expect(s.ledger.entries.map((e) => e.service)).toEqual(["originality_serp"]);
    // Aucune URL du site n'est lue
    expect(s.readCalls).toHaveLength(1);
    expect(s.readCalls[0]).toEqual(["https://concurrent1.fr/a", "https://concurrent3.fr/c"]);
    expect(s.readCalls[0]!.some((u) => u.includes("monsite.ci"))).toBe(false);
    // 2 concurrents + 2 textes du site
    expect(s.computeCalls).toHaveLength(1);
    expect(s.computeCalls[0]!.sources.map((x) => x.kind)).toEqual(["COMPETITOR", "COMPETITOR", "SITE_DOCUMENT", "SITE_DOCUMENT"]);
    expect(run.report.sourcesCompared).toBe(4);
    expect(s.store.rows).toHaveLength(1);
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("l'URL source du document est aussi écartée des concurrents", async () => {
    const s = setup();
    s.state.doc = makeDoc({ sourceUrl: "https://concurrent1.fr/a/" });
    await runOriginality("site1", "doc1", {}, s.deps);
    expect(s.readCalls[0]).toEqual(["https://concurrent3.fr/c"]);
  });

  it("cache SERP frais sans identifiants : coût 0, fromCache vrai, aucun appel transport", async () => {
    const s = setup({ configured: false });
    await seedCache(s.cache, ["https://concurrent1.fr/a", "https://www.monsite.ci/page", "https://concurrent3.fr/c"]);
    const run = await runOriginality("site1", "doc1", { maxCostUsd: 0 }, s.deps);
    expect(run.costUsd).toBe(0);
    expect(run.fromCache).toBe(true);
    expect(s.transport.calls).toHaveLength(0);
    expect(s.ledger.entries).toHaveLength(0);
    expect(s.readCalls[0]).toEqual(["https://concurrent1.fr/a", "https://concurrent3.fr/c"]);
  });

  it("mode sans concurrents : non configuré avec d'autres textes, coût 0, entrée de mode dans failures", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    const run = await runOriginality("site1", "doc1", {}, s.deps);
    expect(run.costUsd).toBe(0);
    expect(run.fromCache).toBe(false);
    expect(s.transport.calls).toHaveLength(0);
    expect(s.readCalls).toHaveLength(0);
    expect(s.computeCalls[0]!.sources.map((x) => x.kind)).toEqual(["SITE_DOCUMENT"]);
    expect(run.report.failures).toHaveLength(1);
    expect(run.report.failures[0]!.url).toBe("");
    expect(run.report.failures[0]!.reason).toContain("sans les concurrents");
  });

  it("sans pays ni mot-clé : mode sans concurrents s'il y a d'autres textes, sinon 400 no_location", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    s.state.site = { ...SITE, country: "" };
    s.state.doc = makeDoc({ locationCode: null });
    const run = await runOriginality("site1", "doc1", {}, s.deps);
    expect(s.transport.calls).toHaveLength(0);
    expect(run.report.failures[0]!.reason).toBe("Indiquez le pays du document (ou du site) pour relever les résultats de Google.");

    const t = setup();
    t.state.site = { ...SITE, country: "" };
    t.state.doc = makeDoc({ locationCode: null });
    const err = await errorOf(runOriginality("site1", "doc1", {}, t.deps));
    expect(err.status).toBe(400);
    expect(codeOf(err)).toBe("no_location");
  });

  it("failures : celles du moteur d'abord, puis celles de la lecture des pages", async () => {
    const s = setup({
      compute: (input) => ({ ...okReport(input), failures: [{ url: "moteur", reason: "r0" }] }),
    });
    s.deps.readPages = async (urls) => ({ pages: urls.slice(0, 1).map(page), failures: [{ url: "https://concurrent3.fr/c", reason: "Page illisible" }] });
    const run = await runOriginality("site1", "doc1", {}, s.deps);
    expect(run.report.failures).toEqual([
      { url: "moteur", reason: "r0" },
      { url: "https://concurrent3.fr/c", reason: "Page illisible" },
    ]);
  });

  it("rétention : 12 lancements, 10 relevés gardés", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    for (let i = 0; i < 12; i++) await runOriginality("site1", "doc1", {}, s.deps);
    expect(s.store.rows).toHaveLength(10);
    const overview = await getOriginalityOverview("site1", "doc1", s.deps);
    expect(overview.history).toHaveLength(10);
  });

  it("la purge échoue : le relevé déjà payé est quand même enregistré, la purge est rattrapée au lancement suivant", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    for (let i = 0; i < 10; i++) await runOriginality("site1", "doc1", {}, s.deps);
    const real = s.store;
    let broken = true;
    const flaky = {
      ...real,
      listRuns: real.listRuns.bind(real),
      createRun: real.createRun.bind(real),
      createRunAndPrune: async () => {
        throw new Error("transaction impossible");
      },
      pruneRuns: async (documentId: string, keep: number) => {
        if (broken) throw new Error("purge impossible");
        return real.pruneRuns(documentId, keep);
      },
    };
    const run = await runOriginality("site1", "doc1", {}, { ...s.deps, store: flaky });
    expect(run.report.score).toBeGreaterThanOrEqual(0);
    expect(real.rows).toHaveLength(11); // enregistré malgré la panne de purge
    broken = false;
    await runOriginality("site1", "doc1", {}, s.deps);
    expect(real.rows).toHaveLength(10); // rattrapage
  });

  it("le moteur échoue : verrou libéré, rien d'enregistré, relancement possible", async () => {
    let fail = true;
    const s = setup({
      configured: false,
      siteTexts: [siteText("a")],
      compute: (input) => {
        if (fail) throw new Error("panne du moteur");
        return okReport(input);
      },
    });
    await expect(runOriginality("site1", "doc1", {}, s.deps)).rejects.toThrow("panne du moteur");
    expect(s.store.rows).toHaveLength(0);
    expect(isDocumentLocked("doc1")).toBe(false);
    fail = false;
    await runOriginality("site1", "doc1", {}, s.deps);
    expect(s.store.rows).toHaveLength(1);
  });

  it("erreur du relevé SERP relayée telle quelle (plafond rattrapé en route), verrou libéré", async () => {
    // Le compteur annonce un reste suffisant au devis, puis le plafond est atteint à l'envoi.
    const s = setup({ capUsd: 1 });
    let reads = 0;
    s.deps.serp = {
      ...s.deps.serp,
      ledger: {
        monthSpentUsd: async () => (reads++ === 0 ? 0 : 1),
        record: async () => undefined,
      },
    };
    await expect(runOriginality("site1", "doc1", {}, s.deps)).rejects.toThrow(/plafond mensuel DataForSEO/);
    expect(s.transport.calls).toHaveLength(0);
    expect(s.store.rows).toHaveLength(0);
    expect(isDocumentLocked("doc1")).toBe(false);
  });
});

describe("getOriginalityOverview", () => {
  it("vide : aucun relevé, aucune dépense", async () => {
    const s = setup();
    const overview = await getOriginalityOverview("site1", "doc1", s.deps);
    expect(overview).toEqual({ latest: null, history: [] });
    expect(s.transport.calls).toHaveLength(0);
  });

  it("404 pour un site ou un document inconnu", async () => {
    const s = setup();
    expect((await errorOf(getOriginalityOverview("autre", "doc1", s.deps))).status).toBe(404);
    expect((await errorOf(getOriginalityOverview("site1", "autre", s.deps))).status).toBe(404);
  });

  it("stale : le contenu a changé depuis le relevé", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    await runOriginality("site1", "doc1", {}, s.deps);
    const before = await getOriginalityOverview("site1", "doc1", s.deps);
    expect(before.latest?.stale).toBe(false);
    expect(before.history[0]?.stale).toBe(false);
    s.state.doc = makeDoc({ content: `<p>${words(130, "neuf")}</p>` });
    const after = await getOriginalityOverview("site1", "doc1", s.deps);
    expect(after.latest?.stale).toBe(true);
    expect(after.history[0]?.stale).toBe(true);
  });

  it("le plus récent d'abord, latest compris dans l'historique ; site archivé accepté", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    const first = await runOriginality("site1", "doc1", {}, s.deps);
    const second = await runOriginality("site1", "doc1", {}, s.deps);
    s.state.site = { ...SITE, archivedAt: NOW };
    const overview = await getOriginalityOverview("site1", "doc1", s.deps);
    expect(overview.latest?.id).toBe(second.id);
    expect(overview.history.map((h) => h.id)).toEqual([second.id, first.id]);
  });
});

describe("getOriginalityQuote", () => {
  it("devis sans effet de bord : ni transport, ni dépense, ni écriture", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    const quote = await getOriginalityQuote("site1", "doc1", s.deps);
    expect(quote.mode).toBe("full");
    expect(quote.serpCached).toBe(false);
    expect(quote.pagesToRead).toBe(10);
    expect(quote.estimatedCostUsd).toBeGreaterThan(0);
    expect(quote.siteDocuments).toBe(1);
    expect(quote.block).toBeNull();
    expect(s.transport.calls).toHaveLength(0);
    expect(s.ledger.entries).toHaveLength(0);
    expect(s.store.rows).toHaveLength(0);
    expect(s.cache.rows.size).toBe(0);
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("cache frais : coût 0 et pages concurrentes hors site comptées", async () => {
    const s = setup({ configured: false });
    await seedCache(s.cache, ["https://concurrent1.fr/a", "https://www.monsite.ci/page", "https://concurrent3.fr/c"]);
    const quote = await getOriginalityQuote("site1", "doc1", s.deps);
    expect(quote.serpCached).toBe(true);
    expect(quote.pagesToRead).toBe(2);
    expect(quote.estimatedCostUsd).toBe(0);
    expect(quote.block).toBeNull();
  });

  it("obstacles : 503 non configuré, 402 plafond ; site archivé et texte vide ne bloquent pas", async () => {
    const a = setup({ configured: false });
    a.state.site = { ...SITE, archivedAt: NOW };
    a.state.doc = makeDoc({ content: "" });
    const q1 = await getOriginalityQuote("site1", "doc1", a.deps);
    expect(q1.block?.status).toBe(503);
    expect(q1.block?.code).toBe("not_configured");

    const b = setup({ capUsd: 1 });
    await b.ledger.record({ service: "autre", costUsd: 1, at: NOW });
    const q2 = await getOriginalityQuote("site1", "doc1", b.deps);
    expect(q2.block?.status).toBe(402);
    expect(q2.block?.code).toBe("cap_reached");
  });

  it("404 pour un document d'un autre site", async () => {
    const s = setup();
    s.state.doc = makeDoc({ siteId: "site2" });
    expect((await errorOf(getOriginalityQuote("site1", "doc1", s.deps))).status).toBe(404);
  });
});

// ---- Option « reformulations » ----

const MODEL = "modele-test";
const AI_MAX = estimateParaphraseMaxCostUsd(MODEL);

function fakeAi(state: { configured: boolean; message?: string | null } = { configured: true }) {
  const aiComplete = vi.fn(async () => {
    throw new Error("aiComplete ne doit pas être appelé directement par le service");
  });
  const ai = {
    getAiState: () => ({ configured: state.configured, model: MODEL, message: state.message ?? null }),
    aiComplete,
    aiStream: vi.fn(),
  } as unknown as AiPort;
  return { ai, aiComplete };
}

const PARA = { start: 5, end: 45, wordCount: 8, sourceId: "s1", excerpt: "extrait source", confidence: 90 };
const outcomeOk = (costUsd = 0.004): ParaphraseOutcome => ({
  paraphrases: [PARA],
  extraSources: [],
  analysis: { checked: true, pairsJudged: 4, costUsd, message: null },
});

/** Dépendances avec IA simulée ; `analyze` simule l'analyse des reformulations. */
function withAi(
  s: Setup,
  opts: {
    configured?: boolean;
    message?: string | null;
    remaining?: number | null;
    analyze?: (input: AnalyzeParaphrasesInput) => Promise<ParaphraseOutcome>;
  } = {},
) {
  const f = fakeAi({ configured: opts.configured ?? true, message: opts.message });
  const analyzeCalls: AnalyzeParaphrasesInput[] = [];
  const analyze = vi.fn(async (input: AnalyzeParaphrasesInput) => {
    analyzeCalls.push(input);
    return (opts.analyze ?? (async () => outcomeOk()))(input);
  });
  const deps: OriginalityDeps = {
    ...s.deps,
    ai: f.ai,
    analyzeParaphrases: analyze,
    aiRemainingUsd: async () => (opts.remaining === undefined ? 100 : opts.remaining),
  };
  return { deps, analyze, analyzeCalls, aiComplete: f.aiComplete };
}

describe("getOriginalityQuote : reformulations", () => {
  it("sans l'option : devis inchangé, aucune clé aiCostUsd, IA non sollicitée", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    const w = withAi(s);
    const quote = await getOriginalityQuote("site1", "doc1", w.deps);
    expect("aiCostUsd" in quote).toBe(false);
    expect(quote.estimatedCostUsd).toBe(SERP_LIVE_COST_PER_PAGE_USD);
    expect(w.analyze).not.toHaveBeenCalled();
  });

  it("avec l'option : estimatedCostUsd = part SERP + part IA, aiCostUsd renseigné, sans effet de bord", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    const w = withAi(s);
    const quote = await getOriginalityQuote("site1", "doc1", w.deps, { withParaphrase: true });
    expect(quote.aiCostUsd).toBe(AI_MAX);
    expect(quote.estimatedCostUsd).toBeCloseTo(SERP_LIVE_COST_PER_PAGE_USD + AI_MAX, 6);
    expect(quote.block).toBeNull();
    expect(w.analyze).not.toHaveBeenCalled();
    expect(w.aiComplete).not.toHaveBeenCalled();
    expect(s.transport.calls).toHaveLength(0);
    expect(s.store.rows).toHaveLength(0);
  });

  it("cache SERP frais : la part IA fait tout le total", async () => {
    const s = setup({ configured: false });
    await seedCache(s.cache, ["https://concurrent1.fr/a", "https://concurrent3.fr/c"]);
    const quote = await getOriginalityQuote("site1", "doc1", withAi(s).deps, { withParaphrase: true });
    expect(quote.serpCached).toBe(true);
    expect(quote.estimatedCostUsd).toBeCloseTo(AI_MAX, 6);
    expect(quote.block).toBeNull();
  });

  it("mode site_only : la part IA s'ajoute quand même", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    const quote = await getOriginalityQuote("site1", "doc1", withAi(s).deps, { withParaphrase: true });
    expect(quote.mode).toBe("site_only");
    expect(quote.aiCostUsd).toBe(AI_MAX);
    expect(quote.estimatedCostUsd).toBeCloseTo(AI_MAX, 6);
    expect(quote.message).toContain("uniquement avec les autres textes");
  });

  it("IA non configurée : message de l'état IA, sans blocage ni coût", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    const quote = await getOriginalityQuote("site1", "doc1", withAi(s, { configured: false, message: "Clé IA absente." }).deps, { withParaphrase: true });
    expect("aiCostUsd" in quote).toBe(false);
    expect(quote.estimatedCostUsd).toBe(SERP_LIVE_COST_PER_PAGE_USD);
    expect(quote.message).toBe("Clé IA absente.");
    expect(quote.block).toBeNull();
    const generic = await getOriginalityQuote("site1", "doc1", withAi(s, { configured: false }).deps, { withParaphrase: true });
    expect(generic.message).toMatch(/^L'IA n'est pas configurée/);
  });

  it("le message d'indisponibilité s'ajoute au message du mode, sans bloquer", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    const quote = await getOriginalityQuote("site1", "doc1", withAi(s, { configured: false, message: "Clé IA absente." }).deps, { withParaphrase: true });
    expect(quote.message).toContain("uniquement avec les autres textes");
    expect(quote.message?.endsWith(" Clé IA absente.")).toBe(true);
    expect(quote.block).toBeNull();
  });

  it("plafond mensuel d'IA insuffisant : message en français avec les montants, analyse exacte non bloquée", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    const quote = await getOriginalityQuote("site1", "doc1", withAi(s, { remaining: 0 }).deps, { withParaphrase: true });
    expect("aiCostUsd" in quote).toBe(false);
    expect(quote.estimatedCostUsd).toBe(SERP_LIVE_COST_PER_PAGE_USD);
    expect(quote.message).toContain("Le plafond mensuel d'IA ne permet pas de chercher les reformulations");
    expect(quote.message).toContain("0,00 $ restants");
    expect(quote.message).toContain("l'analyse exacte reste possible.");
    expect(quote.block).toBeNull();
  });

  it("reste d'IA illisible (null) : l'option reste disponible", async () => {
    const s = setup({ siteTexts: [siteText("a")] });
    const quote = await getOriginalityQuote("site1", "doc1", withAi(s, { remaining: null }).deps, { withParaphrase: true });
    expect(quote.aiCostUsd).toBe(AI_MAX);
  });

  it("le plafond DataForSEO ne juge que la part SERP", async () => {
    const s = setup({ capUsd: SERP_LIVE_COST_PER_PAGE_USD });
    const ok = await getOriginalityQuote("site1", "doc1", withAi(s).deps, { withParaphrase: true });
    expect(ok.block).toBeNull();
    const t = setup({ capUsd: 1 });
    await t.ledger.record({ service: "autre", costUsd: 1, at: NOW });
    const blocked = await getOriginalityQuote("site1", "doc1", withAi(t).deps, { withParaphrase: true });
    expect(blocked.block?.code).toBe("cap_reached");
  });
});

describe("runOriginality : reformulations", () => {
  const richReport = (input: EngineInput): OriginalityReport => ({
    ...okReport(input),
    score: 66,
    level: "watch",
    copiedWordCount: 40,
    sources: [{ id: "s1", kind: "SITE_DOCUMENT", label: "Autre a", url: null, documentId: "a", position: null, wordCount: 100 }],
    passages: [{ start: 0, end: 3, wordCount: 8, sourceId: "s1", excerpt: "x" }],
  });

  it("fusionne paraphrases et analyse ; note, niveau et passages inchangés ; coût cumulé SERP + IA", async () => {
    const s = setup({ compute: richReport, siteTexts: [siteText("a")] });
    const w = withAi(s);
    const total = SERP_LIVE_COST_PER_PAGE_USD + AI_MAX;
    const run = await runOriginality("site1", "doc1", { maxCostUsd: total, withParaphrase: true }, w.deps);
    expect(run.report.paraphrases).toEqual([PARA]);
    expect(run.report.paraphraseAnalysis).toEqual({ checked: true, pairsJudged: 4, costUsd: 0.004, message: null });
    expect(run.report.score).toBe(66);
    expect(run.report.level).toBe("watch");
    expect(run.report.passages).toEqual([{ start: 0, end: 3, wordCount: 8, sourceId: "s1", excerpt: "x" }]);
    expect(run.costUsd).toBeCloseTo(0.0021 + 0.004, 6);
    expect(s.store.rows[0]!.costUsd).toBeCloseTo(0.0021 + 0.004, 6);
    expect(s.store.rows[0]!.score).toBe(66);
    expect(w.analyzeCalls).toHaveLength(1);
    expect(w.analyzeCalls[0]).toMatchObject({ siteId: "site1", documentId: "doc1" });
    expect(w.analyzeCalls[0]!.sources.length).toBeGreaterThan(0);
    // Le service n'enregistre aucune dépense IA lui-même (le client IA s'en charge) : seule la dépense SERP est au compteur.
    expect(w.aiComplete).not.toHaveBeenCalled();
    expect(s.ledger.entries.map((e) => e.service)).toEqual(["originality_serp"]);
  });

  it("cost_changed : maxCostUsd inférieur au total (409), devis à jour avec aiCostUsd, aucun appel IA ni SERP", async () => {
    const s = setup();
    const w = withAi(s);
    const err = await errorOf(runOriginality("site1", "doc1", { maxCostUsd: SERP_LIVE_COST_PER_PAGE_USD, withParaphrase: true }, w.deps));
    expect(err.status).toBe(409);
    expect(codeOf(err)).toBe("cost_changed");
    const extra = (err as OriginalityHttpError).extra as { quote: { aiCostUsd?: number; estimatedCostUsd: number } };
    expect(extra.quote.aiCostUsd).toBe(AI_MAX);
    expect(extra.quote.estimatedCostUsd).toBeCloseTo(SERP_LIVE_COST_PER_PAGE_USD + AI_MAX, 6);
    expect(w.analyze).not.toHaveBeenCalled();
    expect(s.transport.calls).toHaveLength(0);
    expect(s.store.rows).toHaveLength(0);
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("IA indisponible : relevé exact enregistré, paraphraseAnalysis non vérifiée avec le message, sans paraphrases", async () => {
    const s = setup({ compute: richReport, siteTexts: [siteText("a")] });
    const w = withAi(s, { configured: false, message: "Clé IA absente." });
    const run = await runOriginality("site1", "doc1", { maxCostUsd: 1, withParaphrase: true }, w.deps);
    expect(run.report.paraphraseAnalysis).toEqual({ checked: false, pairsJudged: 0, costUsd: 0, message: "Clé IA absente." });
    expect("paraphrases" in run.report).toBe(false);
    expect(run.report.score).toBe(66);
    expect(run.costUsd).toBeCloseTo(0.0021, 6);
    expect(w.analyze).not.toHaveBeenCalled();
  });

  it("plafond d'IA atteint : même comportement, message du plafond", async () => {
    const s = setup({ compute: richReport, siteTexts: [siteText("a")] });
    const w = withAi(s, { remaining: 0 });
    const run = await runOriginality("site1", "doc1", { maxCostUsd: 1, withParaphrase: true }, w.deps);
    expect(run.report.paraphraseAnalysis?.checked).toBe(false);
    expect(run.report.paraphraseAnalysis?.message).toContain("plafond mensuel d'IA");
    expect(w.analyze).not.toHaveBeenCalled();
    expect(s.store.rows).toHaveLength(1);
  });

  it("l'IA échoue (checked:false + message) : relevé exact conservé, coût réel de l'IA compté", async () => {
    const s = setup({ compute: richReport, siteTexts: [siteText("a")] });
    const w = withAi(s, {
      analyze: async () => ({ paraphrases: [], extraSources: [], analysis: { checked: false, pairsJudged: 0, costUsd: 0.001, message: "Le service IA est indisponible." } }),
    });
    const run = await runOriginality("site1", "doc1", { maxCostUsd: 1, withParaphrase: true }, w.deps);
    expect(run.report.paraphraseAnalysis).toEqual({ checked: false, pairsJudged: 0, costUsd: 0.001, message: "Le service IA est indisponible." });
    expect(run.report.score).toBe(66);
    expect(run.costUsd).toBeCloseTo(0.0021 + 0.001, 6);
    expect(s.store.rows).toHaveLength(1);
  });

  it("l'analyse lève : relevé exact enregistré, message générique sans fuite, appel réussi, verrou libéré", async () => {
    const s = setup({ compute: richReport, siteTexts: [siteText("a")] });
    const w = withAi(s, {
      analyze: async () => {
        throw new Error("clé sk-secret-123 https://exemple.test?key=abc");
      },
    });
    const run = await runOriginality("site1", "doc1", { maxCostUsd: 1, withParaphrase: true }, w.deps);
    expect(run.report.paraphraseAnalysis).toEqual({
      checked: false,
      pairsJudged: 0,
      costUsd: 0,
      message: "L'analyse des reformulations a échoué : l'analyse exacte est conservée.",
    });
    expect(JSON.stringify(run)).not.toContain("sk-secret");
    expect(run.report.score).toBe(66);
    expect(run.costUsd).toBeCloseTo(0.0021, 6);
    expect(isDocumentLocked("doc1")).toBe(false);
  });

  it("sans withParaphrase : JSON du relevé identique à celui d'avant, aucun appel à l'IA", async () => {
    const s = setup({ compute: richReport, siteTexts: [siteText("a")] });
    const w = withAi(s);
    const run = await runOriginality("site1", "doc1", { maxCostUsd: SERP_LIVE_COST_PER_PAGE_USD }, w.deps);
    const stored = JSON.parse(s.store.rows[0]!.report) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(["copiedWordCount", "failures", "level", "passages", "repeats", "score", "sources", "sourcesCompared", "wordCount"]);
    expect(run.costUsd).toBeCloseTo(0.0021, 6);
    expect(w.analyze).not.toHaveBeenCalled();
    expect(w.aiComplete).not.toHaveBeenCalled();
    await runOriginality("site1", "doc1", { maxCostUsd: 1, withParaphrase: false }, w.deps);
    expect(w.analyze).not.toHaveBeenCalled();
  });

  it("readInput transmet withParaphrase ; failures garde le message du mode sans celui de l'IA", async () => {
    const s = setup({ configured: false, siteTexts: [siteText("a")] });
    const w = withAi(s, { configured: false, message: "Clé IA absente." });
    const run = await runOriginality("site1", "doc1", { readInput: async () => ({ maxCostUsd: 0, withParaphrase: true }) }, w.deps);
    expect(run.report.failures).toHaveLength(1);
    expect(run.report.failures[0]!.reason).toContain("sans les concurrents");
    expect(run.report.failures[0]!.reason).not.toContain("Clé IA absente");
    expect(run.report.paraphraseAnalysis?.message).toBe("Clé IA absente.");
  });

  it("402 DataForSEO : la part IA ne compte pas dans la comparaison au plafond SERP", async () => {
    const s = setup({ capUsd: SERP_LIVE_COST_PER_PAGE_USD });
    const w = withAi(s);
    const run = await runOriginality("site1", "doc1", { maxCostUsd: 1, withParaphrase: true }, w.deps);
    expect(run.report.paraphraseAnalysis?.checked).toBe(true);
  });
});
