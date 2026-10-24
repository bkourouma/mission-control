import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SERP_LIVE_COST_PER_PAGE_USD } from "@/lib/seo/keywords-research/cost";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import type { EngineInput } from "@/lib/seo/originality/ports";
import type { OriginalityReport } from "@/lib/seo/originality/types";

/**
 * Routes d'originalité (GET, GET devis, POST) contre une VRAIE base SQLite temporaire (y compris SeoLabsCache et le compteur
 * DataForSEO). Simulés : le moteur (lot 1 pas encore branché), la lecture des pages concurrentes et le transport DataForSEO.
 * `fetch` est de plus interdit : le moindre appel réseau réel fait échouer le test.
 */

/** État partagé avec les modules simulés (les fabriques `vi.mock` sont hissées au-dessus des imports). */
const h = vi.hoisted(() => ({
  computeInputs: [] as unknown[],
  readCalls: [] as string[][],
  transportCalls: [] as unknown[],
  /** Si posé, la lecture des pages attend cette promesse (blocage d'une analyse en cours). */
  gate: null as Promise<void> | null,
  entered: null as (() => void) | null,
  /** Vrai : `defaultCompute` est le VRAI moteur (essai de bout en bout) ; sinon un faux moteur déterministe. */
  realEngine: false,
  /** IA simulée des reformulations (`defaultAiPort`). */
  aiConfigured: true,
  aiCalls: 0,
  aiCostPerCall: 0.003,
}));

vi.mock("@/lib/seo/writing/ai-port", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/writing/ai-port")>();
  const defaultAiPort = {
    getAiState: () => ({ configured: h.aiConfigured, model: "modele-test", message: h.aiConfigured ? null : "L'IA n'est pas configurée : clé absente." }),
    // Comme le vrai client : la dépense IA est enregistrée UNE fois, par l'appel lui-même.
    aiComplete: async (options: { user: string; usage: string; siteId?: string; documentId?: string }) => {
      h.aiCalls += 1;
      const { prisma } = await import("@/lib/db");
      const { currentMonth } = await import("@/lib/seo/ai/spend");
      await prisma.seoAiSpend.create({
        data: {
          month: currentMonth(),
          usage: options.usage,
          model: "modele-test",
          inputTokens: 10,
          outputTokens: 5,
          cachedTokens: 0,
          costUsd: h.aiCostPerCall,
          costSource: "reported",
          generationId: null,
          documentId: options.documentId ?? null,
          siteId: options.siteId ?? null,
        },
      });
      const ids = [...options.user.matchAll(/^Paire (\d+)$/gm)].map((m) => Number(m[1]));
      return {
        data: { judgments: ids.map((id) => ({ id, verdict: "paraphrase" as const, confidence: 92 })) },
        usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 0, costUsd: h.aiCostPerCall, costSource: "reported" as const },
        model: "modele-test",
        truncated: false,
      };
    },
    aiStream: () => {
      throw new Error("aiStream inutilisé");
    },
  };
  return { ...actual, defaultAiPort };
});

vi.mock("@/lib/seo/originality/compute", async () => {
  const { computeOriginality } = await import("@/lib/seo/originality/engine");
  return {
  defaultCompute: (input: EngineInput): OriginalityReport => {
    h.computeInputs.push(input);
    if (h.realEngine) return computeOriginality(input);
    const wordCount = input.text.split(/\s+/).filter(Boolean).length;
    const first = input.sources[0];
    return {
      score: 80,
      level: "watch",
      wordCount,
      copiedWordCount: 0,
      sources: first
        ? [{ id: first.id, kind: first.kind, label: first.label, url: first.url, documentId: first.documentId, position: first.position, wordCount: first.text.split(/\s+/).filter(Boolean).length }]
        : [],
      sourcesCompared: input.sources.length,
      passages: [],
      repeats: [],
      failures: [],
    };
  },
  };
});

vi.mock("@/lib/seo/writing/page-reader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/writing/page-reader")>();
  return {
    ...actual,
    readCompetitorPages: async (urls: string[]) => {
      h.readCalls.push(urls);
      h.entered?.();
      if (h.gate) await h.gate;
      const pages: ReadPage[] = urls.map((url, i) => ({
        url,
        finalUrl: url,
        title: `Page concurrente ${i + 1}`,
        metaDescription: null,
        h1: null,
        lang: "fr",
        headings: [],
        text: Array.from({ length: 120 }, (_, k) => `concurrent${i}mot${k}`).join(" "),
        wordCount: 120,
        imagesCount: 0,
        readAt: "2026-10-24T10:00:00.000Z",
      }));
      return { pages, failures: [] };
    },
  };
});

vi.mock("@/lib/dataforseo/transport", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dataforseo/transport")>();
  const organic = (rank: number) => ({
    type: "organic",
    rank_group: rank,
    rank_absolute: rank,
    url: `https://www.concurrent${rank}.fr/page`,
    domain: `www.concurrent${rank}.fr`,
    title: `Titre ${rank}`,
    description: `Description ${rank}`,
  });
  return {
    ...actual,
    createFetchTransport: () => async (req: unknown) => {
      h.transportCalls.push(req);
      return {
        status: 200,
        json: {
          version: "0.1",
          status_code: 20000,
          status_message: "Ok.",
          tasks: [{ id: "task-originalite-1", status_code: 20000, status_message: "Ok.", cost: 0.002, result: [{ keyword: "logiciel immo", items: [organic(1), organic(2), organic(3)] }] }],
        },
      };
    },
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let overview: typeof import("./route");
let quote: typeof import("./devis/route");
let spendMonth: typeof import("@/lib/dataforseo/spend").monthKey;
let capUsd: number;

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

const savedEnv = { login: process.env.DATAFORSEO_LOGIN, password: process.env.DATAFORSEO_PASSWORD };

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-originalite-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  overview = await import("./route");
  quote = await import("./devis/route");
  spendMonth = (await import("@/lib/dataforseo/spend")).monthKey;
  capUsd = (await import("@/lib/dataforseo/config")).DEFAULT_MONTHLY_CAP_USD;
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  if (savedEnv.login === undefined) delete process.env.DATAFORSEO_LOGIN;
  else process.env.DATAFORSEO_LOGIN = savedEnv.login;
  if (savedEnv.password === undefined) delete process.env.DATAFORSEO_PASSWORD;
  else process.env.DATAFORSEO_PASSWORD = savedEnv.password;
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  h.computeInputs.length = 0;
  h.readCalls.length = 0;
  h.transportCalls.length = 0;
  h.gate = null;
  h.entered = null;
  h.realEngine = false;
  h.aiConfigured = true;
  h.aiCalls = 0;
  h.aiCostPerCall = 0.003;
  fetchSpy.mockClear();
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  await db.prisma.seoOriginalityRun.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.seoLabsCache.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.site.deleteMany();
});

const withCreds = () => {
  process.env.DATAFORSEO_LOGIN = "login-test";
  process.env.DATAFORSEO_PASSWORD = "mot-de-passe-test";
};

const words = (n: number, prefix = "mot") => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
const html = (n: number, prefix = "mot") => `<p>${words(n, prefix)}</p>`;

const PATH = (siteId: string, docId: string) => `http://localhost/api/seo/${siteId}/redaction/documents/${docId}/originalite`;
const params = (siteId: string, docId: string) => ({ params: Promise.resolve({ siteId, docId }) }) as never;

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const mkDoc = (siteId: string, data: Record<string, unknown> = {}) =>
  db.prisma.seoWritingDocument.create({
    data: { siteId, siteDomain: "exemple.com", keyword: "logiciel immo", locationCode: 2250, languageCode: "fr", title: "Guide", content: html(150), ...data },
  });

/** Toute réponse réussie (ou erreur applicative avec code) doit porter `Cache-Control: no-store` ; les 404/400 génériques d'`apiHandler` n'en ont pas (comportement commun à toutes les routes). */
function noStore(res: Response): Response {
  if (res.ok) expect(res.headers.get("Cache-Control")).toBe("no-store");
  return res;
}
const getOverview = async (siteId: string, docId: string) => noStore(await overview.GET(new Request(PATH(siteId, docId)) as never, params(siteId, docId)));
const getQuote = async (siteId: string, docId: string, query = "") => noStore(await quote.GET(new Request(`${PATH(siteId, docId)}/devis${query}`) as never, params(siteId, docId)));
const postRun = async (siteId: string, docId: string, body?: unknown) =>
  noStore(
    await overview.POST(
      new Request(PATH(siteId, docId), {
        method: "POST",
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }),
      }) as never,
      params(siteId, docId),
    ),
  );
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = async (res: Response) => (await res.json()) as any;

describe("GET : dernier relevé et historique", () => {
  it("404 (site inconnu, document d'un autre site), puis { latest: null, history: [] }", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    expect((await getOverview("inconnu", doc.id)).status).toBe(404);
    expect((await getOverview(site.id, "inconnu")).status).toBe(404);
    expect((await getOverview(other.id, doc.id)).status).toBe(404);
    const res = await getOverview(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(await read(res)).toEqual({ latest: null, history: [] });
  });

  it("après un POST, latest est renseigné et frais ; modifier le contenu le rend périmé", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    expect((await postRun(site.id, doc.id, { maxCostUsd: 1 })).status).toBe(200);

    const fresh = await read(await getOverview(site.id, doc.id));
    expect(fresh.latest).toMatchObject({ documentId: doc.id, stale: false, report: { score: 80, level: "watch" } });
    expect(fresh.history).toHaveLength(1);
    expect(fresh.history[0]).toMatchObject({ id: fresh.latest.id, score: 80, level: "watch", stale: false });

    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { content: html(150, "autre") } });
    const stale = await read(await getOverview(site.id, doc.id));
    expect(stale.latest.stale).toBe(true);
    expect(stale.history[0].stale).toBe(true);
  });
});

describe("GET devis", () => {
  it("404 pour un site inconnu, un document inconnu ou d'un autre site", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    expect((await getQuote("inconnu", doc.id)).status).toBe(404);
    expect((await getQuote(site.id, "inconnu")).status).toBe(404);
    expect((await getQuote(other.id, doc.id)).status).toBe(404);
  });

  it("sans effet de bord : ni cache, ni dépense, ni transport, ni relevé", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const res = await getQuote(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(await read(res)).toEqual({
      quote: { pagesToRead: 10, serpCached: false, estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD, siteDocuments: 0, mode: "full", message: null, block: null },
    });
    expect(await db.prisma.seoLabsCache.count()).toBe(0);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
    expect(h.transportCalls).toHaveLength(0);
    expect(h.readCalls).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reflète le cache frais : serpCached true, coût 0 (même sans identifiants)", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    expect((await postRun(site.id, doc.id, { maxCostUsd: 1 })).status).toBe(200);
    delete process.env.DATAFORSEO_LOGIN;
    delete process.env.DATAFORSEO_PASSWORD;
    h.transportCalls.length = 0;

    const body = await read(await getQuote(site.id, doc.id));
    expect(body.quote).toMatchObject({ serpCached: true, estimatedCostUsd: 0, pagesToRead: 3 });
    expect(body.quote.mode).toBe("full");
    expect(body.quote.block).toBeNull();
    expect(h.transportCalls).toHaveLength(0);
  });

  it("sans identifiants : block 503 sans autre texte, mode « sans concurrents » avec un autre texte", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const blocked = await getQuote(site.id, doc.id);
    expect(blocked.status).toBe(200);
    const body = await read(blocked);
    expect(body.quote.mode).toBe("site_only");
    expect(body.quote.block).toMatchObject({ code: "not_configured", status: 503 });

    await mkDoc(site.id, { title: "Autre texte", keyword: "autre", content: html(100, "voisin") });
    const open = await read(await getQuote(site.id, doc.id));
    expect(open.quote.mode).toBe("site_only");
    expect(open.quote).toMatchObject({ siteDocuments: 1, estimatedCostUsd: 0, serpCached: false });
    expect(open.quote.block).toBeNull();
  });
});

describe("GET devis : localisation manquante", () => {
  it("sans mot-clé ni pays et sans autre texte : block no_location 400 (comme le POST), pas not_configured", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id, { keyword: "", locationCode: null });
    const body = await read(await getQuote(site.id, doc.id));
    expect(body.quote.block).toMatchObject({ code: "no_location", status: 400 });
    const post = await postRun(site.id, doc.id, { maxCostUsd: 1 });
    expect(post.status).toBe(400);
    expect((await read(post)).error).toBe(body.quote.block.message);
  });
});

describe("contrat : les vrais JSON passent les lecteurs de l'interface", () => {
  it("GET, GET devis et POST après un relevé", async () => {
    withCreds();
    const { parseOriginalityOverview, parseOriginalityQuote, parseOriginalityRun } = await import("@/components/seo/writing/writing-api");
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const quoteBody = await read(await getQuote(site.id, doc.id));
    expect(parseOriginalityQuote(quoteBody)).toMatchObject({ mode: "full", block: null });
    const runBody = await read(await postRun(site.id, doc.id, { maxCostUsd: 1 }));
    const run = parseOriginalityRun(runBody);
    expect(run.report.score).toBe(80);
    const ov = parseOriginalityOverview(await read(await getOverview(site.id, doc.id)));
    expect(ov.latest?.id).toBe(run.id);
    expect(ov.history).toHaveLength(1);
    delete process.env.DATAFORSEO_LOGIN;
    delete process.env.DATAFORSEO_PASSWORD;
    const lone = await mkSite({ name: "Seul", domain: "seul.com", scopeValue: "seul.com" });
    const blocked = await mkDoc(lone.id, { title: "Sans lieu", keyword: "", locationCode: null });
    expect(parseOriginalityQuote(await read(await getQuote(lone.id, blocked.id))).block?.code).toBe("no_location");
  });
});

describe("POST : ordre des contrôles", () => {
  it("404 : site inconnu, puis document inconnu ou d'un autre site (corps non lu)", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    expect((await postRun("inconnu", doc.id, "{pas du json")).status).toBe(404);
    expect((await postRun(site.id, "inconnu", "{pas du json")).status).toBe(404);
    expect((await postRun(other.id, doc.id, { maxCostUsd: 1 })).status).toBe(404);
  });

  it("409 site_archived, avant la lecture du corps", async () => {
    withCreds();
    const site = await mkSite({ archivedAt: new Date() });
    const doc = await mkDoc(site.id);
    const res = await postRun(site.id, doc.id, "{pas du json");
    expect(res.status).toBe(409);
    expect(await read(res)).toMatchObject({ code: "site_archived" });
    expect(h.transportCalls).toHaveLength(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });

  it("409 run_running : un second POST pendant que le premier est bloqué, puis le verrou est libéré", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    let release!: () => void;
    h.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      h.entered = resolve;
    });

    const first = postRun(site.id, doc.id, { maxCostUsd: 1 });
    await entered; // le premier est à l'intérieur du verrou, bloqué dans la lecture des pages
    const second = await postRun(site.id, doc.id, { maxCostUsd: 1 });
    expect(second.status).toBe(409);
    expect(await read(second)).toMatchObject({ code: "run_running" });

    release();
    expect((await first).status).toBe(200);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(1);
    h.gate = null;
    expect((await postRun(site.id, doc.id, { maxCostUsd: 1 })).status).toBe(200);
  });

  it("400 : maxCostUsd manquant, négatif ou chaîne", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    for (const body of [{}, { maxCostUsd: -1 }, { maxCostUsd: "0.002" }, "{pas du json"]) {
      const res = await postRun(site.id, doc.id, body);
      expect(res.status).toBe(400);
      expect(typeof (await read(res)).error).toBe("string");
    }
    expect(h.transportCalls).toHaveLength(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });

  it("400 no_text : document vide", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id, { content: "<p>  </p>" });
    const res = await postRun(site.id, doc.id, { maxCostUsd: 1 });
    expect(res.status).toBe(400);
    expect(await read(res)).toMatchObject({ code: "no_text" });
  });

  it("503 not_configured : sans identifiants, sans cache, sans autre texte", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const res = await postRun(site.id, doc.id, { maxCostUsd: 1 });
    expect(res.status).toBe(503);
    expect(await read(res)).toMatchObject({ code: "not_configured" });
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });

  it("402 cap_reached : plafond mensuel DataForSEO atteint, rien n'est envoyé", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    await db.prisma.dataForSeoSpend.create({ data: { month: spendMonth(new Date()), service: "serp", costUsd: capUsd, taskId: null } });
    const res = await postRun(site.id, doc.id, { maxCostUsd: 1 });
    expect(res.status).toBe(402);
    expect(await read(res)).toMatchObject({ code: "cap_reached" });
    expect(h.transportCalls).toHaveLength(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });

  it("409 cost_changed : maxCostUsd 0 alors que le devis est 0,002 $ ; le corps contient le devis", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const res = await postRun(site.id, doc.id, { maxCostUsd: 0 });
    expect(res.status).toBe(409);
    const body = await read(res);
    expect(body.code).toBe("cost_changed");
    expect(body.quote).toMatchObject({ estimatedCostUsd: SERP_LIVE_COST_PER_PAGE_USD, serpCached: false, pagesToRead: 10 });
    expect(h.transportCalls).toHaveLength(0);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });
});

describe("POST : relevé réussi", () => {
  it("200 { run }, ligne en base, dépense « originality_serp », cache écrit ; le second POST vient du cache", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);

    const res = await postRun(site.id, doc.id, { maxCostUsd: SERP_LIVE_COST_PER_PAGE_USD });
    expect(res.status).toBe(200);
    const { run } = await read(res);
    expect(run).toMatchObject({ documentId: doc.id, stale: false, fromCache: false, costUsd: SERP_LIVE_COST_PER_PAGE_USD, report: { score: 80, level: "watch", wordCount: 150 } });
    expect(run.report.sources).toHaveLength(1);
    expect(run.report.sourcesCompared).toBe(3);
    expect(h.transportCalls).toHaveLength(1);
    expect(h.readCalls).toEqual([["https://www.concurrent1.fr/page", "https://www.concurrent2.fr/page", "https://www.concurrent3.fr/page"]]);

    const rows = await db.prisma.seoOriginalityRun.findMany({ where: { documentId: doc.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: run.id, score: 80, level: "watch", fromCache: false, costUsd: SERP_LIVE_COST_PER_PAGE_USD });
    expect(rows[0]!.contentHash).toBe(run.contentHash);
    expect(rows[0]!.contentHash).toMatch(/^[0-9a-f]{64}$/);

    const spends = await db.prisma.dataForSeoSpend.findMany();
    expect(spends).toHaveLength(1);
    expect(spends[0]).toMatchObject({ service: "originality_serp", costUsd: 0.002, month: spendMonth(new Date()) });
    expect(await db.prisma.seoLabsCache.count()).toBe(1);

    const again = await postRun(site.id, doc.id, { maxCostUsd: 0 });
    expect(again.status).toBe(200);
    expect((await read(again)).run).toMatchObject({ fromCache: true, costUsd: 0 });
    expect(h.transportCalls).toHaveLength(1);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(1);
    expect(await db.prisma.seoOriginalityRun.count({ where: { documentId: doc.id } })).toBe(2);
  });

  it("mode sans concurrents : un autre texte du site suffit, aucun appel transport ni lecture de page", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const neighbour = await mkDoc(site.id, { title: "Voisin", keyword: "voisin", content: html(100, "voisin") });
    const short = await mkDoc(site.id, { title: "Court", keyword: "court", content: html(20, "court") });

    const res = await postRun(site.id, doc.id, { maxCostUsd: 0 });
    expect(res.status).toBe(200);
    const { run } = await read(res);
    expect(run).toMatchObject({ costUsd: 0, fromCache: false });
    expect(run.report.failures).toEqual([expect.objectContaining({ url: "", reason: expect.stringContaining("DataForSEO") })]);
    expect(h.transportCalls).toHaveLength(0);
    expect(h.readCalls).toHaveLength(0);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
    expect(await db.prisma.seoLabsCache.count()).toBe(0);

    // Le moteur n'a reçu que l'autre texte (≥ 80 mots), jamais le document analysé ni le texte trop court.
    expect(h.computeInputs).toHaveLength(1);
    const sources = (h.computeInputs[0] as EngineInput).sources;
    expect(sources.map((s) => s.documentId)).toEqual([neighbour.id]);
    expect(sources.map((s) => s.documentId)).not.toContain(doc.id);
    expect(sources.map((s) => s.documentId)).not.toContain(short.id);
    expect(sources[0]).toMatchObject({ kind: "SITE_DOCUMENT", url: null });
  });
});

describe("bout en bout avec le vrai moteur", () => {
  it("un passage repris d'un autre texte du site est repéré, noté, enregistré et relu par GET", async () => {
    h.realEngine = true;
    const site = await mkSite();
    const neighbourText = `${words(40, "voisin")} ${words(30, "commun")} ${words(40, "fin")}`;
    const neighbour = await mkDoc(site.id, { title: "Voisin", keyword: "voisin", content: `<p>${neighbourText}</p>` });
    const own = `${words(60, "propre")} ${words(30, "commun")} ${words(60, "autre")}`;
    const doc = await mkDoc(site.id, { content: `<p>${own}</p>` });

    const res = await postRun(site.id, doc.id, { maxCostUsd: 0 });
    expect(res.status).toBe(200);
    const { run } = await read(res);
    const report = run.report;
    expect(report.wordCount).toBe(150);
    expect(report.copiedWordCount).toBeGreaterThanOrEqual(30);
    expect(report.score).toBeLessThan(90);
    expect(report.sourcesCompared).toBe(1);
    expect(report.sources).toEqual([expect.objectContaining({ documentId: neighbour.id, kind: "SITE_DOCUMENT" })]);
    expect(report.passages.length).toBeGreaterThanOrEqual(1);
    const text = `${own}`;
    const passage = report.passages[0];
    expect(text.slice(passage.start, passage.end)).toContain("commun0");
    expect(passage.sourceId).toBe(report.sources[0].id);
    expect(passage.excerpt.length).toBeLessThanOrEqual(300);
    // Le service remplit `failures` (mode sans concurrents), le moteur le laisse vide.
    expect(report.failures).toEqual([expect.objectContaining({ url: "" })]);

    const overview = await read(await getOverview(site.id, doc.id));
    expect(overview.latest).toMatchObject({ id: run.id, stale: false });
    expect(overview.latest.report.score).toBe(report.score);
    expect(overview.history).toHaveLength(1);
  });

  it("un texte entièrement indépendant des autres obtient 100", async () => {
    h.realEngine = true;
    const site = await mkSite();
    await mkDoc(site.id, { title: "Voisin", keyword: "voisin", content: html(100, "voisin") });
    const doc = await mkDoc(site.id, { content: html(100, "unique") });
    const { run } = await read(await postRun(site.id, doc.id, { maxCostUsd: 0 }));
    expect(run.report).toMatchObject({ score: 100, level: "good", copiedWordCount: 0, passages: [] });
  });
});

describe("isolation entre sites", () => {
  it("un texte de 100 mots du site B n'est jamais une source de l'analyse d'un texte du site A", async () => {
    const siteA = await mkSite();
    const siteB = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const docA = await mkDoc(siteA.id);
    const docB = await mkDoc(siteB.id, { siteDomain: "autre.com", title: "Texte B", keyword: "texte b", content: html(100, "secretb") });
    const ownA = await mkDoc(siteA.id, { title: "Voisin A", keyword: "voisin a", content: html(100, "voisina") });

    const res = await postRun(siteA.id, docA.id, { maxCostUsd: 0 });
    expect(res.status).toBe(200);
    expect(h.computeInputs).toHaveLength(1);
    const input = h.computeInputs[0] as EngineInput;
    const ids = input.sources.map((s) => s.documentId);
    expect(ids).toEqual([ownA.id]);
    expect(ids).not.toContain(docB.id);
    expect(input.sources.some((s) => s.text.includes("secretb"))).toBe(false);
    expect(JSON.stringify((await read(res)).run.report)).not.toContain("secretb");
  });
});

describe("rétention, isolation, cascade", () => {
  it("12 POST successifs : 10 relevés conservés (les plus récents) ; un autre document garde les siens", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const other = await mkDoc(site.id, { title: "Autre", keyword: "autre", content: html(100, "voisin") });

    expect((await postRun(site.id, other.id, { maxCostUsd: 1 })).status).toBe(200);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await postRun(site.id, doc.id, { maxCostUsd: 1 });
      expect(res.status).toBe(200);
      ids.push((await read(res)).run.id);
      await new Promise((r) => setTimeout(r, 3)); // ordre strict des dates de création
    }
    const kept = await db.prisma.seoOriginalityRun.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: "desc" } });
    expect(kept).toHaveLength(10);
    expect(kept.map((r) => r.id).sort()).toEqual(ids.slice(2).sort());
    expect(await db.prisma.seoOriginalityRun.count({ where: { documentId: other.id } })).toBe(1);

    const body = await read(await getOverview(site.id, doc.id));
    expect(body.history).toHaveLength(10);
    expect(body.latest.id).toBe(ids[11]);
  });

  it("un document d'un autre site : 404 sur les trois routes, sans dépense", async () => {
    withCreds();
    const a = await mkSite();
    const b = await mkSite({ name: "B", domain: "b.com", scopeValue: "b.com" });
    const doc = await mkDoc(a.id);
    expect((await getOverview(b.id, doc.id)).status).toBe(404);
    expect((await getQuote(b.id, doc.id)).status).toBe(404);
    expect((await postRun(b.id, doc.id, { maxCostUsd: 1 })).status).toBe(404);
    expect(h.transportCalls).toHaveLength(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });

  it("supprimer le document supprime ses relevés en cascade", async () => {
    withCreds();
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    expect((await postRun(site.id, doc.id, { maxCostUsd: 1 })).status).toBe(200);
    expect(await db.prisma.seoOriginalityRun.count({ where: { documentId: doc.id } })).toBe(1);
    await db.prisma.seoWritingDocument.delete({ where: { id: doc.id } });
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });
});

describe("option « chercher aussi les reformulations »", () => {
  const SOURCE_SENTENCE = "Le logiciel de gestion immobilière permet aux agences de suivre chaque dossier locatif avec précision et rapidité.";
  const REWORDED = "Les agences peuvent suivre précisément chaque dossier locatif grâce au logiciel de gestion immobilière rapide.";
  const neighbourHtml = `<p>${SOURCE_SENTENCE} ${words(90, "Voisin")}.</p>`;
  const ownHtml = `<p>${words(40, "propre")}. ${REWORDED} ${words(40, "Autre")}.</p>`;

  async function seed() {
    const site = await mkSite();
    const neighbour = await mkDoc(site.id, { title: "Voisin", keyword: "voisin", content: neighbourHtml });
    const doc = await mkDoc(site.id, { content: ownHtml });
    return { site, neighbour, doc };
  }
  const aiSpendTotal = async () => (await db.prisma.seoAiSpend.aggregate({ _sum: { costUsd: true } }))._sum.costUsd ?? 0;

  it("GET devis ?paraphrase=1 (et =true) : aiCostUsd inclus dans le total ; sans paramètre, devis inchangé ; aucun effet de bord", async () => {
    withCreds();
    const { site, doc } = await seed();
    const plain = (await read(await getQuote(site.id, doc.id))).quote;
    expect("aiCostUsd" in plain).toBe(false);
    for (const query of ["?paraphrase=1", "?paraphrase=true"]) {
      const q = (await read(await getQuote(site.id, doc.id, query))).quote;
      expect(q.aiCostUsd).toBeGreaterThan(0);
      expect(q.estimatedCostUsd).toBeCloseTo(plain.estimatedCostUsd + q.aiCostUsd, 6);
      expect(q.block).toBeNull();
    }
    expect("aiCostUsd" in (await read(await getQuote(site.id, doc.id, "?paraphrase=0"))).quote).toBe(false);
    expect(h.aiCalls).toBe(0);
    expect(await db.prisma.seoAiSpend.count()).toBe(0);
    expect(h.transportCalls).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("GET devis ?paraphrase=1, IA non configurée : message, pas de blocage, pas de part IA", async () => {
    h.aiConfigured = false;
    const { site, doc } = await seed();
    const q = (await read(await getQuote(site.id, doc.id, "?paraphrase=1"))).quote;
    expect("aiCostUsd" in q).toBe(false);
    expect(q.message).toContain("L'IA n'est pas configurée");
    expect(q.block).toBeNull();
  });

  it("POST withParaphrase:true avec le vrai moteur : reformulations trouvées, note inchangée, relues par GET, dépense IA comptée une seule fois", async () => {
    h.realEngine = true;
    const { site, doc } = await seed();

    const baseline = (await read(await postRun(site.id, doc.id, { maxCostUsd: 0 }))).run;
    expect(baseline.report.passages).toEqual([]);
    expect("paraphrases" in baseline.report).toBe(false);
    expect("paraphraseAnalysis" in baseline.report).toBe(false);
    expect(h.aiCalls).toBe(0);

    const total = (await read(await getQuote(site.id, doc.id, "?paraphrase=1"))).quote.estimatedCostUsd;
    const res = await postRun(site.id, doc.id, { maxCostUsd: total, withParaphrase: true });
    expect(res.status).toBe(200);
    const { run } = await read(res);
    expect(run.report.score).toBe(baseline.report.score);
    expect(run.report.level).toBe(baseline.report.level);
    expect(run.report.passages).toEqual(baseline.report.passages);
    expect(run.report.copiedWordCount).toBe(baseline.report.copiedWordCount);
    expect(run.report.paraphrases.length).toBeGreaterThanOrEqual(1);
    expect(run.report.paraphrases[0]).toMatchObject({ confidence: 92 });
    expect(run.report.paraphraseAnalysis).toMatchObject({ checked: true, message: null });
    expect(run.report.paraphraseAnalysis.pairsJudged).toBeGreaterThanOrEqual(1);
    const text = `${words(40, "propre")}. ${REWORDED} ${words(40, "Autre")}.`;
    const p0 = run.report.paraphrases[0];
    expect(text.slice(p0.start, p0.end)).toBe(REWORDED);
    expect(run.report.sources.map((x: { id: string }) => x.id)).toContain(p0.sourceId);

    // Dépense IA enregistrée par l'appel, une seule fois ; le relevé reprend ce coût sans le recompter ; DataForSEO n'est pas touché.
    expect(h.aiCalls).toBeGreaterThanOrEqual(1);
    expect(await db.prisma.seoAiSpend.count()).toBe(h.aiCalls);
    expect(run.costUsd).toBeCloseTo(await aiSpendTotal(), 6);
    expect(run.costUsd).toBeCloseTo(h.aiCalls * h.aiCostPerCall, 6);
    expect(run.report.paraphraseAnalysis.costUsd).toBeCloseTo(run.costUsd, 6);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
    expect(h.transportCalls).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    const ov = await read(await getOverview(site.id, doc.id));
    expect(ov.latest.id).toBe(run.id);
    expect(ov.latest.report.paraphrases).toEqual(run.report.paraphrases);
    expect(ov.latest.report.paraphraseAnalysis).toEqual(run.report.paraphraseAnalysis);
    expect(ov.latest.report.score).toBe(baseline.report.score);
    expect(ov.history).toHaveLength(2);
  });

  it("POST withParaphrase:true, IA non configurée : relevé exact enregistré, analyse non vérifiée, aucun appel IA", async () => {
    h.realEngine = true;
    h.aiConfigured = false;
    const { site, doc } = await seed();
    const res = await postRun(site.id, doc.id, { maxCostUsd: 0, withParaphrase: true });
    expect(res.status).toBe(200);
    const { run } = await read(res);
    expect(run.report.paraphraseAnalysis).toMatchObject({ checked: false, pairsJudged: 0, costUsd: 0 });
    expect(run.report.paraphraseAnalysis.message).toContain("L'IA n'est pas configurée");
    expect("paraphrases" in run.report).toBe(false);
    expect(run.costUsd).toBe(0);
    expect(h.aiCalls).toBe(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(1);
  });

  it("POST withParaphrase:true avec maxCostUsd trop bas : 409 cost_changed avec le devis à jour (aiCostUsd), rien n'est dépensé", async () => {
    h.realEngine = true;
    const { site, doc } = await seed();
    const res = await postRun(site.id, doc.id, { maxCostUsd: 0, withParaphrase: true });
    expect(res.status).toBe(409);
    const body = await read(res);
    expect(body.code).toBe("cost_changed");
    expect(body.quote.aiCostUsd).toBeGreaterThan(0);
    expect(body.quote.estimatedCostUsd).toBeCloseTo(body.quote.aiCostUsd, 6);
    expect(h.aiCalls).toBe(0);
    expect(await db.prisma.seoOriginalityRun.count()).toBe(0);
  });

  it("POST : withParaphrase mal typé -> 400", async () => {
    const { site, doc } = await seed();
    const res = await postRun(site.id, doc.id, { maxCostUsd: 1, withParaphrase: "oui" });
    expect(res.status).toBe(400);
    expect(h.aiCalls).toBe(0);
  });
});
