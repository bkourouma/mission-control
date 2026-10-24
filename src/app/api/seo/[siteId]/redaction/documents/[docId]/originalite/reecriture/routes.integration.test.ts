import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { contentHashOfHtml } from "@/lib/seo/originality/fingerprint";
import type { CopiedPassage, OriginalityReport, RewriteQuoteView, RewriteResult } from "@/lib/seo/originality/types";

/**
 * Routes de réécriture anti-reprise (POST devis, POST réécriture) contre une VRAIE base SQLite temporaire.
 * Simulé : le client IA (`aiComplete`, `getAiState`). `fetch` est interdit : le moindre appel réseau réel fait échouer le test.
 */

const h = vi.hoisted(() => ({
  configured: true,
  aiCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/seo/ai/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/ai/client")>();
  return {
    ...actual,
    getAiState: () => ({
      configured: h.configured,
      model: "deepseek/deepseek-v4.1-flash-1017",
      message: h.configured ? null : "L'IA n'est pas configurée dans ce test.",
    }),
    /** Renvoie, pour chaque passage demandé dans l'invite, une réécriture de 10 mots sans rapport avec la source. */
    aiComplete: async (options: Record<string, unknown>) => {
      h.aiCalls.push(options);
      const indexes = [...String(options.user).matchAll(/### Passage (\d+)/g)].map((m) => Number(m[1]));
      const rewrites = indexes.map((index) => ({
        index,
        text: Array.from({ length: 10 }, (_, k) => `neuf${index}x${k}`).join(" "),
        note: null,
      }));
      return {
        data: { rewrites },
        usage: { inputTokens: 1000, outputTokens: 200, cachedTokens: 0, costUsd: 0.004, costSource: "reported" },
        model: "deepseek/deepseek-v4.1-flash-1017",
        truncated: false,
      };
    },
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let quoteRoute: typeof import("./devis/route");
let runRoute: typeof import("./route");
let month: string;

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-reecriture-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  quoteRoute = await import("./devis/route");
  runRoute = await import("./route");
  month = (await import("@/lib/seo/ai/spend")).currentMonth();
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  h.configured = true;
  h.aiCalls.length = 0;
  fetchSpy.mockClear();
  await db.prisma.seoOriginalityRun.deleteMany();
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoWritingVersion.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

// ---- Données ----
/** 200 mots « w0 … w199 » ; le passage k couvre les mots [15k, 15k + 10). */
const WORDS = Array.from({ length: 200 }, (_, i) => `w${i}`);
const CONTENT = `<p>${WORDS.join(" ")}</p>`;
const PLAIN = WORDS.join(" ");
const wordStart = (i: number) => (i === 0 ? 0 : WORDS.slice(0, i).join(" ").length + 1);
const passage = (k: number): CopiedPassage => {
  const start = wordStart(15 * k);
  const end = start + WORDS.slice(15 * k, 15 * k + 10).join(" ").length;
  return { start, end, wordCount: 10, sourceId: "s1", excerpt: `extrait concurrent numero ${k} sans rapport avec le texte du site` };
};
const PASSAGE_COUNT = 12;
const report = (): OriginalityReport => ({
  score: 55,
  level: "low",
  wordCount: 200,
  copiedWordCount: PASSAGE_COUNT * 10,
  sources: [{ id: "s1", kind: "COMPETITOR", label: "Page concurrente", url: "https://concurrent.fr/page", documentId: null, position: 1, wordCount: 500 }],
  sourcesCompared: 3,
  passages: Array.from({ length: PASSAGE_COUNT }, (_, k) => passage(k)),
  repeats: [],
  failures: [],
});

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const mkDoc = (siteId: string, data: Record<string, unknown> = {}) =>
  db.prisma.seoWritingDocument.create({
    data: { siteId, siteDomain: "exemple.com", keyword: "logiciel immo", locationCode: 2250, languageCode: "fr", title: "Guide", content: CONTENT, ...data },
  });
const mkRun = (documentId: string, content = CONTENT) =>
  db.prisma.seoOriginalityRun.create({
    data: { documentId, contentHash: contentHashOfHtml(content), score: 55, level: "low", costUsd: 0, fromCache: false, report: JSON.stringify(report()) },
  });
const fillCap = (costUsd = 31) =>
  db.prisma.seoAiSpend.create({ data: { month, usage: "article", model: "deepseek/deepseek-v4.1-flash-1017", costUsd, costSource: "reported" } });

async function setup(siteData: Record<string, unknown> = {}) {
  const site = await mkSite(siteData);
  const doc = await mkDoc(site.id);
  const run = await mkRun(doc.id);
  return { site, doc, run };
}

const ctx = (siteId: string, docId: string) => ({ params: Promise.resolve({ siteId, docId }) }) as never;
const URL_BASE = (siteId: string, docId: string) => `http://localhost/api/seo/${siteId}/redaction/documents/${docId}/originalite/reecriture`;
const request = (url: string, body?: unknown) =>
  new Request(url, {
    method: "POST",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }),
  }) as never;

/** Les réponses réussies portent `Cache-Control: no-store`. */
function noStore(res: Response): Response {
  if (res.ok) expect(res.headers.get("Cache-Control")).toBe("no-store");
  return res;
}
const postQuote = async (siteId: string, docId: string, body?: unknown) =>
  noStore(await quoteRoute.POST(request(`${URL_BASE(siteId, docId)}/devis`, body), ctx(siteId, docId)));
const postRun = async (siteId: string, docId: string, body?: unknown) =>
  noStore(await runRoute.POST(request(URL_BASE(siteId, docId), body), ctx(siteId, docId)));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = async (res: Response) => (await res.json()) as any;

/** Devis courant pour des indices donnés (sert à confirmer le coût). */
async function currentQuote(siteId: string, docId: string, runId: string, passageIndexes: number[]): Promise<RewriteQuoteView> {
  const res = await postQuote(siteId, docId, { runId, passageIndexes });
  expect(res.status).toBe(200);
  return read(res);
}

async function snapshot(docId: string) {
  return {
    doc: await db.prisma.seoWritingDocument.findUnique({ where: { id: docId } }),
    runs: await db.prisma.seoOriginalityRun.count(),
    versions: await db.prisma.seoWritingVersion.count(),
  };
}

describe.each([
  ["devis", postQuote],
  ["réécriture", postRun],
] as const)("%s : ordre des contrôles", (_name, post) => {
  const body = (runId: string) => ({ runId, passageIndexes: [0], maxCostUsd: 5 });

  it("404 : site inconnu, document inconnu ou d'un autre site, relevé inconnu ou d'un autre document", async () => {
    const { site, doc, run } = await setup();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const doc2 = await mkDoc(site.id);
    expect((await post("inconnu", doc.id, "{pas du json")).status).toBe(404); // corps non lu
    expect((await post(site.id, "inconnu", "{pas du json")).status).toBe(404);
    expect((await post(other.id, doc.id, body(run.id))).status).toBe(404);
    expect((await post(site.id, doc.id, body("inconnu"))).status).toBe(404);
    expect((await post(site.id, doc2.id, body(run.id))).status).toBe(404); // relevé d'un autre document
    expect(h.aiCalls).toHaveLength(0);
  });

  it("409 site archivé, après la lecture du corps et la recherche du relevé", async () => {
    const { site, doc, run } = await setup({ archivedAt: new Date() });
    expect((await post(site.id, doc.id, "{pas du json")).status).toBe(400);
    expect((await post(site.id, doc.id, body("inconnu"))).status).toBe(404);
    const res = await post(site.id, doc.id, body(run.id));
    expect(res.status).toBe(409);
    expect((await read(res)).code).toBeUndefined();
    expect(h.aiCalls).toHaveLength(0);
  });

  it("409 site archivé l'emporte sur un relevé périmé (sans code run_stale)", async () => {
    const { site, doc, run } = await setup({ archivedAt: new Date() });
    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { content: "<p>autre texte</p>" } });
    const res = await post(site.id, doc.id, body(run.id));
    expect(res.status).toBe(409);
    expect((await read(res)).code).not.toBe("run_stale");
  });

  it("409 run_stale avec code, quand le contenu a changé après le relevé", async () => {
    const { site, doc, run } = await setup();
    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { content: `${CONTENT}<p>ajout</p>` } });
    const res = await post(site.id, doc.id, body(run.id));
    expect(res.status).toBe(409);
    expect(await read(res)).toMatchObject({ code: "run_stale", error: expect.any(String) });
    expect(h.aiCalls).toHaveLength(0);
  });

  it("run_stale l'emporte sur des indices invalides, une IA non configurée et un plafond atteint", async () => {
    const { site, doc, run } = await setup();
    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { content: "<p>nouveau</p>" } });
    h.configured = false;
    await fillCap();
    const res = await post(site.id, doc.id, { runId: run.id, passageIndexes: [], maxCostUsd: -1 });
    expect(res.status).toBe(409);
    expect((await read(res)).code).toBe("run_stale");
  });

  it("400 : indices vides, hors bornes, négatifs, non entiers, doublons, plus de 10, liste manquante, JSON invalide", async () => {
    const { site, doc, run } = await setup();
    const bad: unknown[] = [
      { runId: run.id, passageIndexes: [], maxCostUsd: 5 },
      { runId: run.id, passageIndexes: [PASSAGE_COUNT], maxCostUsd: 5 },
      { runId: run.id, passageIndexes: [-1], maxCostUsd: 5 },
      { runId: run.id, passageIndexes: [1.5], maxCostUsd: 5 },
      { runId: run.id, passageIndexes: ["0"], maxCostUsd: 5 },
      { runId: run.id, passageIndexes: [1, 1], maxCostUsd: 5 },
      { runId: run.id, passageIndexes: Array.from({ length: 11 }, (_, i) => i), maxCostUsd: 5 },
      { runId: run.id, maxCostUsd: 5 },
      { passageIndexes: [0], maxCostUsd: 5 },
      "{pas du json",
    ];
    for (const b of bad) {
      const res = await post(site.id, doc.id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expect(typeof (await read(res)).error).toBe("string");
    }
    expect(h.aiCalls).toHaveLength(0);
  });

  it("400 (indices invalides) l'emporte sur 503 (IA non configurée) et 402 (plafond)", async () => {
    const { site, doc, run } = await setup();
    h.configured = false;
    await fillCap();
    expect((await post(site.id, doc.id, { runId: run.id, passageIndexes: [], maxCostUsd: 5 })).status).toBe(400);
    expect((await post(site.id, doc.id, { runId: run.id, passageIndexes: [99], maxCostUsd: 5 })).status).toBe(400);
  });

  it("503 : IA non configurée, avant le plafond (503 et 402 donnent 503)", async () => {
    const { site, doc, run } = await setup();
    h.configured = false;
    await fillCap();
    const res = await post(site.id, doc.id, body(run.id));
    expect(res.status).toBe(503);
    expect(h.aiCalls).toHaveLength(0);
  });

  it("402 cap_reached : plafond mensuel IA atteint, aucun appel IA", async () => {
    const { site, doc, run } = await setup();
    await fillCap();
    const res = await post(site.id, doc.id, body(run.id));
    expect(res.status).toBe(402);
    expect(await read(res)).toMatchObject({ code: "cap_reached" });
    expect(h.aiCalls).toHaveLength(0);
    expect(await db.prisma.seoAiSpend.count()).toBe(1); // seulement la ligne insérée par le test
  });
});

describe("réécriture : contrôles propres au montant confirmé", () => {
  it("400 : maxCostUsd manquant, négatif, chaîne, null ou trop grand", async () => {
    const { site, doc, run } = await setup();
    for (const maxCostUsd of [undefined, -1, "0.5", null, 1000]) {
      const res = await postRun(site.id, doc.id, { runId: run.id, passageIndexes: [0], ...(maxCostUsd === undefined ? {} : { maxCostUsd }) });
      expect(res.status, String(maxCostUsd)).toBe(400);
    }
    expect(h.aiCalls).toHaveLength(0);
  });

  it("400 (maxCostUsd manquant) avant 503 (IA non configurée)", async () => {
    const { site, doc, run } = await setup();
    h.configured = false;
    expect((await postRun(site.id, doc.id, { runId: run.id, passageIndexes: [0] })).status).toBe(400);
  });

  it("le devis ne demande pas maxCostUsd", async () => {
    const { site, doc, run } = await setup();
    expect((await postQuote(site.id, doc.id, { runId: run.id, passageIndexes: [0] })).status).toBe(200);
  });

  it("409 cost_changed : le corps contient le devis à jour, aucun appel IA", async () => {
    const { site, doc, run } = await setup();
    const quote = await currentQuote(site.id, doc.id, run.id, [0, 1]);
    const res = await postRun(site.id, doc.id, { runId: run.id, passageIndexes: [0, 1], maxCostUsd: 0 });
    expect(res.status).toBe(409);
    const body = await read(res);
    expect(body.code).toBe("cost_changed");
    expect(body.quote).toEqual(quote);
    expect(body.quote.estimatedCostUsd).toBeGreaterThan(0);
    expect(h.aiCalls).toHaveLength(0);
    expect(await db.prisma.seoAiSpend.count()).toBe(0);
  });

  it("402 l'emporte sur cost_changed", async () => {
    const { site, doc, run } = await setup();
    await fillCap();
    const res = await postRun(site.id, doc.id, { runId: run.id, passageIndexes: [0], maxCostUsd: 0 });
    expect(res.status).toBe(402);
    expect((await read(res)).code).toBe("cap_reached");
  });
});

describe("succès", () => {
  it("devis : { passages, estimatedCostUsd } sans appel IA, rien d'écrit", async () => {
    const { site, doc, run } = await setup();
    const before = await snapshot(doc.id);
    const res = await postQuote(site.id, doc.id, { runId: run.id, passageIndexes: [0, 3, 5] });
    expect(res.status).toBe(200);
    const body = await read(res);
    expect(Object.keys(body).sort()).toEqual(["estimatedCostUsd", "passages"]);
    expect(body.passages).toBe(3);
    expect(body.estimatedCostUsd).toBeGreaterThan(0);
    expect(h.aiCalls).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await snapshot(doc.id)).toEqual(before);
  });

  it("réécriture : 200, propositions, aiComplete appelé avec l'usage rewrite, le site et le document ; rien d'écrit côté serveur", async () => {
    const { site, doc, run } = await setup();
    const before = await snapshot(doc.id);
    const quote = await currentQuote(site.id, doc.id, run.id, [4, 0, 9]);
    const res = await postRun(site.id, doc.id, { runId: run.id, passageIndexes: [4, 0, 9], maxCostUsd: quote.estimatedCostUsd });
    expect(res.status).toBe(200);
    const body = (await read(res)) as RewriteResult;
    expect(Object.keys(body).sort()).toEqual(["costUsd", "proposals"]);
    expect(body.proposals.map((p) => p.passageIndex)).toEqual([0, 4, 9]);
    for (const p of body.proposals) {
      const pas = passage(p.passageIndex);
      expect(p).toMatchObject({ start: pas.start, end: pas.end, stillCopied: false });
      expect(p.original).toBe(PLAIN.slice(pas.start, pas.end));
      expect(p.rewritten).toContain(`neuf${p.passageIndex}x0`);
    }
    expect(body.costUsd).toBeCloseTo(0.004, 6);

    expect(h.aiCalls).toHaveLength(1);
    expect(h.aiCalls[0]).toMatchObject({ usage: "rewrite", siteId: site.id, documentId: doc.id });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Rien n'est écrit : texte, relevés, versions.
    expect(await snapshot(doc.id)).toEqual(before);
  });

  it("le JSON de succès est conforme aux types RewriteQuoteView et RewriteResult lus par l'interface", async () => {
    const { site, doc, run } = await setup();
    const quote = (await read(await postQuote(site.id, doc.id, { runId: run.id, passageIndexes: [1, 2] }))) as RewriteQuoteView;
    const result = (await read(await postRun(site.id, doc.id, { runId: run.id, passageIndexes: [1, 2], maxCostUsd: quote.estimatedCostUsd }))) as RewriteResult;
    expect(Number.isInteger(quote.passages)).toBe(true);
    expect(Number.isFinite(quote.estimatedCostUsd)).toBe(true);
    expect(Number.isFinite(result.costUsd)).toBe(true);
    expect(result.proposals).toHaveLength(2);
    for (const p of result.proposals) {
      expect(Number.isInteger(p.passageIndex) && Number.isInteger(p.start) && Number.isInteger(p.end)).toBe(true);
      expect(typeof p.original).toBe("string");
      expect(typeof p.rewritten).toBe("string");
      expect(typeof p.stillCopied).toBe("boolean");
      expect(p.note === null || typeof p.note === "string").toBe(true);
    }
  });
});
