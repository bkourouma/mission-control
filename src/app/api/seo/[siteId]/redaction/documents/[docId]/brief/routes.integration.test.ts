import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import type { ContentBrief, WritingDocumentDto } from "@/lib/seo/writing/types";

/** Route POST /api/seo/[siteId]/redaction/documents/[docId]/brief contre une VRAIE base SQLite temporaire, avec client IA, relevé SERP et lecture de pages simulés. */

const ai = vi.hoisted(() => ({ getAiState: vi.fn(), aiStream: vi.fn(), aiComplete: vi.fn() }));
vi.mock("@/lib/seo/ai/client", () => ai);

const serp = vi.hoisted(() => ({ getSerpTop10: vi.fn(), peekSerpTop10: vi.fn() }));
vi.mock("@/lib/seo/writing/serp-top10", () => serp);

const reader = vi.hoisted(() => ({ readCompetitorPages: vi.fn() }));
vi.mock("@/lib/seo/writing/page-reader", () => reader);

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let devisRoute: typeof import("./devis/route");
let docRoute: typeof import("../route");
let docs: typeof import("@/lib/seo/writing/documents");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-brief-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  docs = await import("@/lib/seo/writing/documents");
  route = await import("./route");
  devisRoute = await import("./devis/route");
  docRoute = await import("../route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

function page(n: number): ReadPage {
  const url = `https://site${n}.fr/plomberie`;
  return {
    url,
    finalUrl: url,
    title: `Plomberie page ${n}`,
    metaDescription: null,
    h1: null,
    lang: "fr",
    headings: [{ level: 2, text: "Tarifs du dépannage" }],
    text: "Le plombier intervient pour une fuite. Le tarif du dépannage dépend de l'urgence. Un devis gratuit est remis. ".repeat(20),
    wordCount: 500,
    imagesCount: 0,
    readAt: "2026-10-22T08:00:00.000Z",
  };
}

beforeEach(async () => {
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
  ai.getAiState.mockReset().mockReturnValue({ configured: true, model: "m", message: null });
  ai.aiStream.mockReset();
  ai.aiComplete.mockReset().mockResolvedValue({
    data: { topics: [{ label: "Tarifs", terms: ["tarif", "devis gratuit"], pageCount: 9 }], outline: [{ level: 2, title: "Les tarifs" }], questions: ["Combien ça coûte ?"], tone: 4 },
    usage: { inputTokens: 300, outputTokens: 100, cachedTokens: 0, costUsd: 0.004, costSource: "reported" },
    model: "modele-test",
    truncated: false,
  });
  serp.getSerpTop10.mockReset().mockResolvedValue({
    keyword: "plombier lyon",
    locationCode: 2250,
    languageCode: "fr",
    rows: [1, 2].map((n) => ({ position: n, url: page(n).url, domain: `site${n}.fr`, title: `T${n}`, description: null })),
    collectedAt: "2026-10-20T10:00:00.000Z",
    fromCache: false,
    costUsd: 0.002,
    peopleAlsoAsk: ["Quel est le tarif d'un plombier ?"],
    relatedSearches: [],
  });
  serp.peekSerpTop10.mockReset().mockResolvedValue(null);
  reader.readCompetitorPages.mockReset().mockResolvedValue({ pages: [page(1), page(2)], failures: [] });
});

const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const mkDoc = (site: { id: string; domain: string }, extra: Record<string, unknown> = {}) =>
  docs.createDocument(site, { keyword: "plombier lyon", ...extra } as Parameters<typeof docs.createDocument>[1]);
const call = (siteId: string, docId: string, body?: unknown) =>
  route.POST(
    new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}/brief`, {
      method: "POST",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve({ siteId, docId }) } as unknown as Parameters<typeof route.POST>[1],
  );
const getDoc = async (siteId: string, docId: string) => {
  const res = await docRoute.GET(new NextRequest("http://localhost/x"), { params: Promise.resolve({ siteId, docId }) } as unknown as Parameters<typeof docRoute.GET>[1]);
  return ((await res.json()) as { document: WritingDocumentDto }).document;
};
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

describe("POST /api/seo/[siteId]/redaction/documents/[docId]/brief", () => {
  it("construit le brief, l'enregistre dans le document et le rend relisible", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { brief: ContentBrief; unreadable: unknown[]; serp: { count: number; fromCache: boolean }; costUsd: { serp: number; ai: number } };
    expect(body.brief.keyword).toBe("plombier lyon");
    expect(body.brief.outline).toEqual([{ level: 2, title: "Les tarifs" }]);
    expect(body.brief.topics[0].pageCount).toBe(2);
    expect(body.brief.questions).toEqual(["Quel est le tarif d'un plombier ?", "Combien ça coûte ?"]);
    expect(body.brief.questionDetails!.map((q) => q.origin)).toEqual(["google", "ai"]);
    expect(body.brief.sources).toHaveLength(2);
    expect(body.unreadable).toEqual([]);
    expect(body.serp).toMatchObject({ count: 2, fromCache: false });
    expect(body.costUsd).toEqual({ serp: 0.002, ai: 0.004 });
    expect(res.headers.get("cache-control")).toBe("no-store");

    expect(serp.getSerpTop10.mock.calls[0][0]).toMatchObject({ keyword: "plombier lyon", locationCode: 2250, languageCode: "fr" });
    expect(ai.aiComplete.mock.calls[0][0]).toMatchObject({ usage: "brief", siteId: site.id, documentId: doc.id });

    const stored = await getDoc(site.id, doc.id);
    expect(stored.brief).toEqual(body.brief);
    // Bilan de lecture enregistré avec le brief et relu tel quel.
    expect(stored.brief.reading).toMatchObject({ results: 2, fragile: true, prudentWordCount: true });
    expect(stored.brief.reading!.pages.map((p) => p.status)).toEqual(["read", "read"]);
  });

  it("sans lieu sur le document, utilise le pays du site ; `refresh` est transmis", async () => {
    const site = await mkSite("france.example.com", { country: "fr" });
    const doc = await mkDoc(site);
    expect((await call(site.id, doc.id, { refresh: true })).status).toBe(200);
    expect(serp.getSerpTop10.mock.calls[0][0]).toMatchObject({ locationCode: 2250, refresh: true });
  });

  it("pays inconnu et document sans lieu : 400, rien n'est dépensé", async () => {
    const site = await mkSite("sans-pays.com", { country: "zz" });
    const doc = await mkDoc(site);
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/^Indiquez le pays du document/);
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
  });

  it("document d'un autre site ou inconnu : 404", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await mkDoc(a);
    expect((await call(b.id, doc.id)).status).toBe(404);
    expect((await call(a.id, "inconnu")).status).toBe(404);
    expect((await call("site-inconnu", doc.id)).status).toBe(404);
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
  });

  it("site archivé : 409 sans dépense", async () => {
    const site = await mkSite("vieux.com", { archivedAt: new Date() });
    const doc = await mkDoc(site);
    expect((await call(site.id, doc.id)).status).toBe(409);
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
  });

  it("IA non configurée : 503 avant tout relevé des résultats", async () => {
    ai.getAiState.mockReturnValue({ configured: false, model: "m", message: "L'IA n'est pas configurée." });
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(503);
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
    expect(reader.readCompetitorPages).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
  });

  it("plafond mensuel déjà atteint : 402 JSON avant toute dépense, brief inchangé", async () => {
    await db.prisma.seoAiSpend.create({ data: { month: new Date().toISOString().slice(0, 7), usage: "brief", model: "m", costUsd: 100 } });
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(402);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await errorOf(res)).toContain("plafond mensuel d'IA est atteint");
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
    expect(reader.readCompetitorPages).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
    expect((await getDoc(site.id, doc.id)).brief).toEqual(doc.brief);
  });

  it("aucune page lisible : 422 et brief inchangé, sans appel IA", async () => {
    reader.readCompetitorPages.mockResolvedValue({ pages: [], failures: [{ url: page(1).url, reason: "La page a répondu 403." }] });
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toBe("Aucune page du top 10 n'a pu être lue : le brief n'a pas été créé (0 page lue sur 2 : 1 refusée par le site, 1 illisible).");
    expect(ai.aiComplete).not.toHaveBeenCalled();
    expect((await getDoc(site.id, doc.id)).brief).toEqual(doc.brief);
  });

  it("échec de l'IA après la lecture : statut de l'erreur IA, brief précédent conservé (dit dans le message), bilan de lecture renvoyé", async () => {
    const { AiError } = await import("@/lib/seo/ai/errors");
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    expect((await call(site.id, doc.id)).status).toBe(200);
    const before = (await getDoc(site.id, doc.id)).brief;
    ai.aiComplete.mockRejectedValueOnce(
      new AiError("invalid_output", "La réponse de l'IA a été tronquée (limite de longueur atteinte) et n'est pas exploitable : réduisez la demande ou réessayez."),
    );
    reader.readCompetitorPages.mockResolvedValueOnce({ pages: [page(1)], failures: [{ url: page(2).url, reason: "La page répond avec une erreur (statut 403)." }] });
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string; code: string; reading: { pages: { status: string }[] } };
    expect(body.code).toBe("brief_ai_failed");
    expect(body.error).toBe(
      "La réponse de l'IA a été tronquée (limite de longueur atteinte) et n'est pas exploitable : réduisez la demande ou réessayez. Le brief précédent est conservé tel quel : il n'a pas été remplacé.",
    );
    expect(body.reading.pages.map((p) => p.status)).toEqual(["read", "failed"]);
    expect((await getDoc(site.id, doc.id)).brief).toEqual(before);
    // Raisonnement coupé pour le brief (le client IA l'adapte au modèle).
    expect(ai.aiComplete.mock.calls[0][0]).toMatchObject({ reasoning: "off" });
  });

  it("échec de l'IA sans brief précédent : le message dit qu'aucun brief n'a été enregistré", async () => {
    const { AiError } = await import("@/lib/seo/ai/errors");
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    ai.aiComplete.mockRejectedValueOnce(new AiError("cap_reached", "Le plafond mensuel d'IA ne permet pas cet appel."));
    const res = await call(site.id, doc.id);
    expect(res.status).toBe(402);
    expect(await errorOf(res)).toBe("Le plafond mensuel d'IA ne permet pas cet appel. Aucun brief n'a été enregistré : le document est inchangé.");
    expect((await getDoc(site.id, doc.id)).brief).toEqual(doc.brief);
  });

  it("devis confirmé suffisant : le brief est construit", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    const res = await call(site.id, doc.id, { maxCostUsd: 1 });
    expect(res.status).toBe(200);
    expect(ai.aiComplete).toHaveBeenCalledTimes(1);
  });

  it("devis dépassé depuis la confirmation : 409 cost_changed avec le devis à jour, rien n'est dépensé", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    const res = await call(site.id, doc.id, { maxCostUsd: 0 });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string; code: string; quote: { totalUsd: number } };
    expect(body.code).toBe("cost_changed");
    expect(body.error).toMatch(/^Le coût estimé a changé/);
    expect(body.quote.totalUsd).toBeGreaterThan(0);
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
    expect(reader.readCompetitorPages).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
  });

  it("refresh : la garde compte le relevé en direct même si un relevé est en cache (même calcul que le devis ?refresh=1)", async () => {
    serp.peekSerpTop10.mockResolvedValue({ collectedAt: "2026-12-01T00:00:00.000Z", rows: [] });
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    type Refused = { code: string; quote: { totalUsd: number; serp: { cached: boolean; usd: number } } };

    const cached = (await (await call(site.id, doc.id, { maxCostUsd: 0 })).json()) as Refused;
    expect(cached.quote.serp).toMatchObject({ cached: true, usd: 0 });

    serp.peekSerpTop10.mockClear();
    const res = await call(site.id, doc.id, { maxCostUsd: 0, refresh: true });
    expect(res.status).toBe(409);
    const refreshed = (await res.json()) as Refused;
    expect(refreshed.code).toBe("cost_changed");
    expect(refreshed.quote.serp).toEqual({ cached: false, collectedAt: null, usd: 0.002 });
    expect(refreshed.quote.totalUsd).toBeGreaterThanOrEqual(cached.quote.totalUsd);
    // Le cache n'est même pas consulté : un nouveau relevé est demandé.
    expect(serp.peekSerpTop10).not.toHaveBeenCalled();
    expect(serp.getSerpTop10).not.toHaveBeenCalled();

    // Même calcul des deux côtés : le devis ?refresh=1 donne le même total.
    const devis = await devisRoute.GET(new NextRequest("http://localhost/x?refresh=1"), { params: Promise.resolve({ siteId: site.id, docId: doc.id }) } as unknown as Parameters<typeof devisRoute.GET>[1]);
    expect(((await devis.json()) as Refused).quote).toMatchObject({ totalUsd: refreshed.quote.totalUsd, serp: refreshed.quote.serp });

    // Le total du devis ?refresh=1, confirmé, laisse partir la construction avec un nouveau relevé.
    const ok = await call(site.id, doc.id, { maxCostUsd: refreshed.quote.totalUsd, refresh: true });
    expect(ok.status).toBe(200);
    expect(serp.getSerpTop10.mock.calls[0][0]).toMatchObject({ refresh: true });
  });

  it("corps invalide : 400 sans dépense", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    expect((await call(site.id, doc.id, { refresh: "oui" })).status).toBe(400);
    expect((await call(site.id, doc.id, { maxCostUsd: -1 })).status).toBe(400);
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
  });
});

describe("GET /api/seo/[siteId]/redaction/documents/[docId]/brief/devis", () => {
  const quoteOf = async (siteId: string, docId: string) => {
    const res = await devisRoute.GET(new NextRequest("http://localhost/x"), { params: Promise.resolve({ siteId, docId }) } as unknown as Parameters<typeof devisRoute.GET>[1]);
    return { res, body: (await res.json()) as { quote: { totalUsd: number; serp: { cached: boolean; usd: number }; block: { code: string } | null }; error?: string } };
  };

  it("devis sans aucune dépense : relevé à faire, coût au plus, aucun appel", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    const { res, body } = await quoteOf(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.quote.serp).toMatchObject({ cached: false });
    expect(body.quote.totalUsd).toBeGreaterThanOrEqual(0.01);
    expect(serp.peekSerpTop10.mock.calls[0][0]).toMatchObject({ keyword: "plombier lyon", locationCode: 2250, languageCode: "fr" });
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
    expect(reader.readCompetitorPages).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
  });

  it("relevé en cache : gratuit ; site archivé : obstacle signalé sans erreur", async () => {
    serp.peekSerpTop10.mockResolvedValue({ collectedAt: "2026-12-01T00:00:00.000Z", rows: [] });
    const site = await mkSite("vieux.com", { archivedAt: new Date() });
    const doc = await mkDoc(site, { locationCode: 2250 });
    const { res, body } = await quoteOf(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(body.quote.serp).toMatchObject({ cached: true, usd: 0 });
    expect(body.quote.block?.code).toBe("site_archived");
  });

  it("document d'un autre site : 404", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await mkDoc(a);
    expect((await quoteOf(b.id, doc.id)).res.status).toBe(404);
  });

  it("?refresh=1 ou ?refresh=true : nouveau relevé compté malgré le cache ; autre valeur : cache utilisé", async () => {
    serp.peekSerpTop10.mockResolvedValue({ collectedAt: "2026-12-01T00:00:00.000Z", rows: [] });
    const site = await mkSite();
    const doc = await mkDoc(site, { locationCode: 2250 });
    const at = async (query: string) => {
      const res = await devisRoute.GET(new NextRequest(`http://localhost/x${query}`), { params: Promise.resolve({ siteId: site.id, docId: doc.id }) } as unknown as Parameters<typeof devisRoute.GET>[1]);
      return ((await res.json()) as { quote: { totalUsd: number; serp: { cached: boolean; usd: number } } }).quote;
    };
    const plain = await at("");
    expect(plain.serp).toMatchObject({ cached: true, usd: 0 });
    for (const query of ["?refresh=1", "?refresh=true"]) {
      const fresh = await at(query);
      expect(fresh.serp).toMatchObject({ cached: false, usd: 0.002 });
      expect(fresh.totalUsd).toBeGreaterThanOrEqual(plain.totalUsd);
    }
    expect((await at("?refresh=0")).serp).toMatchObject({ cached: true, usd: 0 });
    expect(serp.getSerpTop10).not.toHaveBeenCalled();
  });
});
