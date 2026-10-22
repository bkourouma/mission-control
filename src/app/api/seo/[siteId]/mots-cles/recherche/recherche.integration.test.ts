import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { NOW } from "@/lib/dataforseo/test-helpers";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";
import { estimateIdeasCost, estimateKeywordCardCost } from "@/lib/seo/keywords-research/cost";
import type { Billed, KeywordEngine, KeywordEnvelope, KeywordLabsClient } from "@/lib/seo/keywords-research/engine-types";
import { createKeywordEngine } from "@/lib/seo/keywords-research/service";
import type { KeywordIdea, KeywordOverview, SerpOverviewRow } from "@/lib/seo/keywords-research/types";
import type { IdeasView } from "./recherche-types";

/**
 * Routes de recherche (fiche, dix premiers résultats, idées) contre une vraie base SQLite temporaire et le VRAI moteur,
 * avec un client DataForSEO simulé, un cache et un compteur de dépense en mémoire. Aucun réseau.
 */

const holder = vi.hoisted(() => ({ engine: null as unknown as KeywordEngine }));
vi.mock("@/lib/seo/keywords-research/service-default", () => ({ getKeywordEngine: () => holder.engine }));

let dir: string;
let db: typeof import("@/lib/db");
let fiche: typeof import("./fiche/route");
let serp: typeof import("./serp/route");
let idees: typeof import("./idees/route");
let siteA: string;
let siteB: string;
let siteArchive: string;
let siteSansLieu: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-recherche-mots-cles-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  fiche = await import("./fiche/route");
  serp = await import("./serp/route");
  idees = await import("./idees/route");
  const make = (name: string, extra: Record<string, unknown>) => db.prisma.site.create({ data: { name, domain: `${name}.com`, scopeValue: `${name}.com`, country: "fr", language: "fr", ...extra } });
  siteA = (await make("a", {})).id;
  siteB = (await make("b", {})).id;
  siteArchive = (await make("archive", { archivedAt: new Date() })).id;
  siteSansLieu = (await make("sanslieu", { country: "zz" })).id;
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────
// Client simulé et moteur réel
// ─────────────────────────────────────────────────────────────

const PLACE = { locationCode: 2250, languageCode: "fr" };
const SEED = "chaussures";

const OVERVIEW: KeywordOverview = {
  query: SEED,
  ...PLACE,
  volume: 5000,
  globalVolume: null,
  trend: [],
  difficulty: 40,
  difficultyLevel: "doable",
  intent: "commercial",
  cpc: 0.5,
  competition: 0.3,
  serpFeatures: [],
  trafficPotential: null,
  parentTopic: null,
  collectedAt: NOW.toISOString(),
};

const serpRow = (position: number): SerpOverviewRow => ({
  position,
  url: `https://site${position}.fr/page`,
  domain: `site${position}.fr`,
  title: `Titre ${position}`,
  estimatedTraffic: null,
  keywordsCount: null,
});

const idea = (keyword: string, volume: number | null, difficulty: number | null, extra: Partial<KeywordIdea> = {}): KeywordIdea => ({
  keyword,
  volume,
  difficulty,
  difficultyLevel: null,
  intent: null,
  cpc: null,
  competition: null,
  wordCount: keyword.split(" ").length,
  serpFeatures: [],
  ...extra,
});

const IDEAS: KeywordIdea[] = [
  idea("chaussures running homme", 1000, 40, { intent: "commercial", serpFeatures: ["featured_snippet"] }),
  idea("chaussures running femme", 800, 35, { intent: "commercial" }),
  idea("chaussures de running", 2000, 60, { intent: "informational", serpFeatures: ["local_pack"] }),
  idea("chaussures trail", 500, 20, { intent: "transactional" }),
  idea("chaussures pas cher", 300, 10, { intent: "transactional" }),
  idea("chaussures sans volume", null, null),
  idea("comment laver ses chaussures", 150, 15, { intent: "informational" }),
  idea("chaussures running", 3000, 55, { intent: "commercial" }),
];


let calls: string[] = [];

function fakeClient(): KeywordLabsClient {
  const billed = async <T,>(data: T, costUsd: number): Promise<Billed<T>> => ({ data, costUsd });
  return {
    async overview() {
      calls.push("overview");
      return billed(OVERVIEW, 0.0105);
    },
    async serpTop10() {
      calls.push("serpTop10");
      return billed([3, 1, 2].map(serpRow), 0.0021);
    },
    async pageMetrics(p) {
      calls.push("pageMetrics");
      return billed(
        p.urls.map((url, i) => ({ url, estimatedTraffic: 1000 - i * 100, keywordsCount: 10 })),
        0.0131,
      );
    },
    async rankedKeywordCount() {
      calls.push("rankedKeywordCount");
      return billed(42, 0.0123);
    },
    async ideas() {
      calls.push("ideas");
      return billed({ ideas: IDEAS, total: 5000 }, 0.0777);
    },
  };
}

function setup(opts: { client?: boolean; capUsd?: number; spentUsd?: number } = {}): void {
  calls = [];
  holder.engine = createKeywordEngine({
    client: opts.client === false ? null : fakeClient(),
    cache: createMemoryKeywordCache(),
    ledger: createMemorySpendLedger(opts.spentUsd ? [{ service: "x", costUsd: opts.spentUsd, at: NOW }] : []),
    now: () => NOW,
    capUsd: opts.capUsd,
  });
}

beforeEach(() => {
  setup();
});

// ─────────────────────────────────────────────────────────────
// Appels
// ─────────────────────────────────────────────────────────────

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) }) as never;
const BASE = "http://localhost/api/seo/x/mots-cles/recherche";
const SEARCH = `q=${SEED}&lieu=2250&langue=fr`;
const BODY = { query: SEED, locationCode: 2250, languageCode: "fr" };

type Route = { GET: (req: Request, ctx: never) => Promise<Response>; POST: (req: Request, ctx: never) => Promise<Response> };
const get = (route: Route, path: string, query: string, siteId = siteA) => route.GET(new Request(`${BASE}/${path}?${query}`), ctx(siteId));
const post = (route: Route, path: string, body: unknown, siteId = siteA, raw?: string) =>
  route.POST(new Request(`${BASE}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw ?? JSON.stringify(body) }), ctx(siteId));

const ficheGet = (query = SEARCH, siteId = siteA) => get(fiche, "fiche", query, siteId);
const fichePost = (body: unknown = BODY, siteId = siteA) => post(fiche, "fiche", body, siteId);
const ideasGet = (query: string, siteId = siteA) => get(idees, "idees", `${SEARCH}&${query}`, siteId);
const ideasPost = (extra: Record<string, unknown> = {}, siteId = siteA) => post(idees, "idees", { ...BODY, ...extra }, siteId);

async function view(res: Response): Promise<{ body: KeywordEnvelope<IdeasView>; data: IdeasView }> {
  expect(res.status).toBe(200);
  const body = (await res.json()) as KeywordEnvelope<IdeasView>;
  expect(body.data).not.toBeNull();
  return { body, data: body.data as IdeasView };
}

// ─────────────────────────────────────────────────────────────
// Fiche
// ─────────────────────────────────────────────────────────────

describe("fiche", () => {
  it("GET : devis sans aucun appel du client, jamais de cache-control public", async () => {
    const res = await ficheGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = (await res.json()) as KeywordEnvelope<unknown>;
    expect(body).toMatchObject({ status: "needs_call", data: null, chargedUsd: null });
    expect(body.estimateUsd).toBeCloseTo(estimateKeywordCardCost().usd, 6);
    expect(calls).toEqual([]);
  });

  it("GET : lieu et langue absents reprennent ceux du site", async () => {
    const res = await ficheGet(`q=${SEED}`);
    expect(res.status).toBe(200);
    expect(calls).toEqual([]);
  });

  it("GET : pays du site sans code de lieu connu : 400 en français", async () => {
    const res = await ficheGet(`q=${SEED}`, siteSansLieu);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Choisissez un lieu : le pays de ce site n'a pas de code de lieu connu.");
  });

  it("POST exécute, puis un second POST et un GET sont servis par le cache avec la date des données", async () => {
    const first = await fichePost();
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as KeywordEnvelope<{ overview: KeywordOverview; serp: { rows: SerpOverviewRow[] } }>;
    expect(firstBody).toMatchObject({ status: "ready", fromCache: false });
    expect(firstBody.chargedUsd).toBeGreaterThan(0);
    expect(firstBody.data?.serp.rows.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(calls).toEqual(["overview", "serpTop10", "pageMetrics"]);

    calls.length = 0;
    const second = (await (await fichePost()).json()) as KeywordEnvelope<unknown>;
    expect(second).toMatchObject({ status: "ready", fromCache: true, chargedUsd: null, dataDate: "2026-10-21" });
    const peek = (await (await ficheGet()).json()) as KeywordEnvelope<unknown>;
    expect(peek).toMatchObject({ status: "ready", fromCache: true, dataDate: "2026-10-21" });
    expect(calls).toEqual([]);
  });

  it("refresh : refait les appels même si le cache est valide", async () => {
    await fichePost();
    calls.length = 0;
    const res = await fichePost({ ...BODY, refresh: true });
    expect(res.status).toBe(200);
    expect(calls).toEqual(["overview", "serpTop10", "pageMetrics"]);
    expect(((await res.json()) as KeywordEnvelope<unknown>).fromCache).toBe(false);
  });

  it("plafond atteint : 402 en POST (rien envoyé), 200 cap_reached en GET", async () => {
    setup({ capUsd: 1, spentUsd: 1 });
    const res = await fichePost();
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body).toMatchObject({ code: "cap_reached", envelope: { status: "cap_reached", data: null } });
    expect(body.error).toBe(body.envelope.message);
    const peek = await ficheGet();
    expect(peek.status).toBe(200);
    expect(((await peek.json()) as KeywordEnvelope<unknown>).status).toBe("cap_reached");
    expect(calls).toEqual([]);
  });

  it("identifiants absents : 503 en POST, 200 not_configured en GET", async () => {
    setup({ client: false });
    const res = await fichePost();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "not_configured", envelope: { status: "not_configured" } });
    const peek = await ficheGet();
    expect(peek.status).toBe(200);
    expect(((await peek.json()) as KeywordEnvelope<unknown>).status).toBe("not_configured");
  });

  it("maxCostUsd inférieur au devis : 409 cost_changed, rien n'est envoyé", async () => {
    const res = await fichePost({ ...BODY, maxCostUsd: 0.0001 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "cost_changed" });
    expect(calls).toEqual([]);
  });

  it("site inconnu : 404 ; site archivé : 409 en POST, GET autorisé", async () => {
    expect((await ficheGet(SEARCH, "inconnu")).status).toBe(404);
    expect((await fichePost(BODY, "inconnu")).status).toBe(404);
    const res = await fichePost(BODY, siteArchive);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "site_archived" });
    expect((await ficheGet(SEARCH, siteArchive)).status).toBe(200);
    expect(calls).toEqual([]);
  });

  it("paramètres invalides : 400 ; corps trop gros ou illisible : 400", async () => {
    expect((await ficheGet("lieu=2250")).status).toBe(400);
    expect((await fichePost({ ...BODY, locationCode: "x" })).status).toBe(400);
    expect((await fichePost({ ...BODY, refresh: "oui" })).status).toBe(400);
    expect((await post(fiche, "fiche", null, siteA, "pas du json")).status).toBe(400);
    const big = await post(fiche, "fiche", null, siteA, JSON.stringify({ ...BODY, bruit: "x".repeat(3 * 1024 * 1024) }));
    expect(big.status).toBe(400);
    expect(calls).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────
// Dix premiers résultats
// ─────────────────────────────────────────────────────────────

describe("serp", () => {
  it("GET : devis par niveau de détail, sans appel", async () => {
    const urls = (await (await get(serp, "serp", `${SEARCH}&detail=urls`)).json()) as KeywordEnvelope<unknown>;
    const counts = (await (await get(serp, "serp", `${SEARCH}&detail=counts`)).json()) as KeywordEnvelope<unknown>;
    expect(urls.status).toBe("needs_call");
    expect(counts.estimateUsd).toBeGreaterThan(urls.estimateUsd);
    expect(calls).toEqual([]);
  });

  it("niveau inconnu : 400", async () => {
    expect((await get(serp, "serp", `${SEARCH}&detail=tout`)).status).toBe(400);
    expect((await post(serp, "serp", { ...BODY, detail: "tout" })).status).toBe(400);
  });

  it("POST exécute avec le trafic par défaut, puis le cache sert la lecture", async () => {
    const res = await post(serp, "serp", BODY);
    expect(res.status).toBe(200);
    const body = (await res.json()) as KeywordEnvelope<{ rows: SerpOverviewRow[] }>;
    expect(body.status).toBe("ready");
    expect(body.data?.rows[0].estimatedTraffic).not.toBeNull();
    expect(calls).toEqual(["serpTop10", "pageMetrics"]);
    calls.length = 0;
    const peek = (await (await get(serp, "serp", SEARCH)).json()) as KeywordEnvelope<unknown>;
    expect(peek).toMatchObject({ status: "ready", fromCache: true, dataDate: "2026-10-21" });
    expect(calls).toEqual([]);
  });

  it("plafond atteint : 402 ; identifiants absents : 503 ; site archivé : 409", async () => {
    setup({ capUsd: 1, spentUsd: 1 });
    expect((await post(serp, "serp", BODY)).status).toBe(402);
    setup({ client: false });
    expect((await post(serp, "serp", BODY)).status).toBe(503);
    expect((await post(serp, "serp", BODY, siteArchive)).status).toBe(409);
    expect((await post(serp, "serp", BODY, "inconnu")).status).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────
// Idées
// ─────────────────────────────────────────────────────────────

describe("idées : exécution et cache", () => {
  it("GET : devis de la limite demandée, sans appel ; data nul", async () => {
    const res = await ideasGet("limite=300");
    expect(res.status).toBe(200);
    const body = (await res.json()) as KeywordEnvelope<IdeasView>;
    expect(body).toMatchObject({ status: "needs_call", data: null });
    expect(body.estimateUsd).toBeCloseTo(estimateIdeasCost("broad", 300).usd, 6);
    expect(calls).toEqual([]);
  });

  it("POST exécute, puis POST et GET sont servis par le cache avec 0 appel", async () => {
    const { body, data } = await view(await ideasPost());
    expect(body).toMatchObject({ status: "ready", fromCache: false });
    expect(body.chargedUsd).toBeGreaterThan(0);
    expect(data).toMatchObject({ mode: "broad", seed: SEED, locationCode: 2250, languageCode: "fr", providerTotal: 5000, page: 1, pageSize: 50, pageCount: 1, sort: "volume:desc", clusters: null });
    expect(data.fetchedCount).toBe(8); // « comment laver ses chaussures » contient aussi « chaussures » : le mode large garde tout
    expect(calls).toEqual(["ideas"]);

    calls.length = 0;
    const second = await view(await ideasPost());
    expect(second.body).toMatchObject({ status: "ready", fromCache: true, chargedUsd: null, dataDate: "2026-10-21" });
    const peek = await view(await ideasGet(""));
    expect(peek.body).toMatchObject({ fromCache: true, dataDate: "2026-10-21" });
    expect(calls).toEqual([]);
  });

  it("forçage : refresh refait l'appel", async () => {
    await ideasPost();
    calls.length = 0;
    const { body } = await view(await ideasPost({ refresh: true }));
    expect(calls).toEqual(["ideas"]);
    expect(body.fromCache).toBe(false);
  });

  it("changement de mode large vers expression : servi par le cache, sans nouvel appel", async () => {
    await ideasPost();
    calls.length = 0;
    const { data } = await view(await ideasGet("mode=phrase"));
    expect(data.mode).toBe("phrase");
    expect(calls).toEqual([]);
    const post2 = await view(await ideasPost({ mode: "exact" }));
    expect(post2.data.mode).toBe("exact");
    expect(calls).toEqual([]);
  });

  it("une autre limite est une autre cible de cache : nouvel appel", async () => {
    await ideasPost();
    calls.length = 0;
    const peek = (await (await ideasGet("limite=100")).json()) as KeywordEnvelope<IdeasView>;
    expect(peek.status).toBe("needs_call");
    await ideasPost({ limit: 100 });
    expect(calls).toEqual(["ideas"]);
  });

  it("plafond atteint : 402 en POST, 200 cap_reached en GET ; identifiants absents : 503 / 200", async () => {
    setup({ capUsd: 1, spentUsd: 1 });
    const res = await ideasPost();
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: "cap_reached", envelope: { status: "cap_reached", data: null } });
    const peek = await ideasGet("");
    expect(peek.status).toBe(200);
    expect(((await peek.json()) as KeywordEnvelope<IdeasView>).status).toBe("cap_reached");

    setup({ client: false });
    const res2 = await ideasPost();
    expect(res2.status).toBe(503);
    expect(await res2.json()).toMatchObject({ code: "not_configured" });
    const peek2 = await ideasGet("");
    expect(peek2.status).toBe(200);
    expect(((await peek2.json()) as KeywordEnvelope<IdeasView>).status).toBe("not_configured");
    expect(calls).toEqual([]);
  });

  it("maxCostUsd inférieur au devis : 409 cost_changed", async () => {
    const res = await ideasPost({ maxCostUsd: 0.0001 });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "cost_changed" });
    expect(calls).toEqual([]);
  });
});

describe("idées : filtre, tri, pagination, groupes", () => {
  beforeEach(async () => {
    await ideasPost();
  });

  const keywords = (d: IdeasView) => d.ideas.map((i) => i.keyword);

  it("tri par défaut : volume décroissant, inconnu en dernier", async () => {
    const { data } = await view(await ideasGet(""));
    expect(keywords(data)).toEqual([
      "chaussures running",
      "chaussures de running",
      "chaussures running homme",
      "chaussures running femme",
      "chaussures trail",
      "chaussures pas cher",
      "comment laver ses chaussures",
      "chaussures sans volume",
    ]);
    expect(data.ideas.at(-1)?.volume).toBeNull();
    expect(data.filteredCount).toBe(data.fetchedCount);
  });

  it("volume et difficulté", async () => {
    const { data } = await view(await ideasGet("volMin=500&kdMax=45"));
    expect(keywords(data)).toEqual(["chaussures running homme", "chaussures running femme", "chaussures trail"]);
    expect(data.filteredCount).toBe(3);
    expect(data.fetchedCount).toBe(8);
  });

  it("intentions", async () => {
    const { data } = await view(await ideasGet("intentions=transactional,informational&tri=keyword"));
    expect(keywords(data)).toEqual(["chaussures de running", "chaussures pas cher", "chaussures trail", "comment laver ses chaussures"]);
  });

  it("mots à inclure et à exclure", async () => {
    const { data } = await view(await ideasGet("inclure=running&exclure=homme&exclure=femme&tri=keyword"));
    expect(keywords(data)).toEqual(["chaussures de running", "chaussures running"]);
  });

  it("éléments de la page de résultats", async () => {
    const any = await view(await ideasGet("elements=featured_snippet,local_pack&tri=keyword"));
    expect(keywords(any.data)).toEqual(["chaussures de running", "chaussures running homme"]);
    const all = await view(await ideasGet("elements=featured_snippet,local_pack&elementsMode=all"));
    expect(keywords(all.data)).toEqual([]);
    expect(all.data).toMatchObject({ filteredCount: 0, pageCount: 1, page: 1 });
  });

  it("tri croissant par difficulté", async () => {
    const { data } = await view(await ideasGet("tri=difficulty:asc&volMin=1"));
    expect(data.sort).toBe("difficulty:asc");
    expect(data.ideas.map((i) => i.difficulty)).toEqual([10, 15, 20, 35, 40, 55, 60]);
  });

  it("pagination : taille, page, page hors bornes ramenée", async () => {
    const p1 = await view(await ideasGet("taille=3&page=1"));
    expect(p1.data).toMatchObject({ page: 1, pageSize: 3, pageCount: 3, filteredCount: 8 });
    expect(p1.data.ideas).toHaveLength(3);
    const p3 = await view(await ideasGet("taille=3&page=3"));
    expect(p3.data.ideas).toHaveLength(2);
    const p9 = await view(await ideasGet("taille=3&page=9"));
    expect(p9.data.page).toBe(3);
  });

  it("groupes : calculés sur toutes les idées filtrées, pas seulement la page", async () => {
    const { data } = await view(await ideasGet("groupes=1&taille=1&inclure=running"));
    expect(data.ideas).toHaveLength(1);
    expect(data.filteredCount).toBe(4);
    const total = (data.clusters ?? []).reduce((sum, c) => sum + c.totalVolume, 0);
    expect(total).toBe(1000 + 800 + 2000 + 3000);
    const plain = await view(await ideasGet("taille=1"));
    expect(plain.data.clusters).toBeNull();
  });

  it("POST : filtre, tri, pagination et groupes en corps JSON", async () => {
    const { data } = await view(await ideasPost({ filter: { volumeMin: 500, include: ["running"] }, sort: "keyword:asc", page: 1, pageSize: 2, clusters: true }));
    expect(keywords(data)).toEqual(["chaussures de running", "chaussures running"]);
    expect(data).toMatchObject({ filteredCount: 4, pageCount: 2, sort: "keyword:asc" });
    expect(data.clusters).not.toBeNull();
  });

  it("limite hors bornes, mode inconnu, filtre ou tri invalides : 400", async () => {
    for (const query of ["limite=0", "limite=1001", "limite=abc", "mode=zzz", "tri=prix", "volMin=abc", "volMin=10&volMax=5", "page=0", "taille=500", "groupes=x"]) {
      const res = await ideasGet(query);
      expect(res.status, query).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    for (const extra of [{ limit: 5000 }, { mode: "zzz" }, { sort: "prix" }, { filter: { volumeMin: -1 } }, { clusters: "oui" }, { pageSize: 0 }]) {
      expect((await ideasPost(extra)).status, JSON.stringify(extra)).toBe(400);
    }
  });
});

describe("idées : site et corps", () => {
  it("site inconnu : 404 ; site archivé : 409 en POST, GET autorisé", async () => {
    expect((await ideasGet("", "inconnu")).status).toBe(404);
    expect((await ideasPost({}, "inconnu")).status).toBe(404);
    const res = await ideasPost({}, siteArchive);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "site_archived" });
    expect((await ideasGet("", siteArchive)).status).toBe(200);
    expect(calls).toEqual([]);
  });

  it("corps trop gros : 400, aucun appel", async () => {
    const res = await post(idees, "idees", null, siteA, JSON.stringify({ ...BODY, bruit: "x".repeat(3 * 1024 * 1024) }));
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("isolation : le site de l'URL est celui contrôlé (archivé refusé, autre site accepté, même cache de moteur)", async () => {
    expect((await ideasPost({}, siteB)).status).toBe(200);
    expect((await ideasPost({}, siteArchive)).status).toBe(409);
    // pays sans code de lieu connu : le GET d'un site ne reprend jamais le lieu d'un autre
    expect((await get(idees, "idees", `q=${SEED}`, siteSansLieu)).status).toBe(400);
    expect((await get(idees, "idees", `q=${SEED}`, siteB)).status).toBe(200);
  });
});
