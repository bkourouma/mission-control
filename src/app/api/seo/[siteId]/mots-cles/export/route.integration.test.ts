import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeasEngineRequest, KeywordEnvelope } from "@/lib/seo/keywords-research/engine-types";
import type { KeywordIdea, KeywordIdeasResult } from "@/lib/seo/keywords-research/types";

/** Export CSV / XLSX des idées et des listes, contre une vraie base SQLite temporaire et un moteur simulé. */

const ideasMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/keywords-research/service-default", () => ({ getKeywordEngine: () => ({ ideas: ideasMock }) }));

let dir: string;
let db: typeof import("@/lib/db");
let lists: typeof import("@/lib/seo/keywords-research/lists");
let route: typeof import("./route");
let siteA: string;
let siteB: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-export-mots-cles-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  lists = await import("@/lib/seo/keywords-research/lists");
  route = await import("./route");
  siteA = (await db.prisma.site.create({ data: { name: "A", domain: "a.com", scopeValue: "a.com", country: "ci", language: "fr" } })).id;
  siteB = (await db.prisma.site.create({ data: { name: "B", domain: "b.com", scopeValue: "b.com", country: "ci", language: "fr" } })).id;
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const idea = (keyword: string, volume: number | null, extra: Partial<KeywordIdea> = {}): KeywordIdea => ({
  keyword,
  volume,
  difficulty: 30,
  difficultyLevel: null,
  intent: null,
  cpc: 1.5,
  competition: null,
  wordCount: keyword.split(" ").length,
  serpFeatures: [],
  ...extra,
});

function envelope(ideas: KeywordIdea[], over: Partial<KeywordEnvelope<KeywordIdeasResult>> = {}): KeywordEnvelope<KeywordIdeasResult> {
  return {
    status: "ready",
    data: { mode: "broad", seed: "chaussures", locationCode: 2250, languageCode: "fr", ideas, total: ideas.length, estimatedCostUsd: 0, actualCostUsd: 0, fromCache: true, collectedAt: "2026-10-01T00:00:00.000Z" },
    fromCache: true,
    fresh: true,
    collectedAt: "2026-10-01T00:00:00.000Z",
    dataDate: "2026-10-01",
    expiresAt: "2026-10-31T00:00:00.000Z",
    estimateUsd: 0,
    estimateParts: [],
    chargedUsd: null,
    spend: {} as never,
    message: null,
    ...over,
  };
}

beforeEach(() => {
  ideasMock.mockReset();
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) }) as never;
const SEARCH = "source=idees&q=chaussures&lieu=2250&langue=fr";
const get = (query: string, siteId = siteA) => route.GET(new Request(`http://localhost/api/seo/x/mots-cles/export?${query}`), ctx(siteId));
const post = (body: unknown, siteId = siteA) =>
  route.POST(new Request("http://localhost/api/seo/x/mots-cles/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), ctx(siteId));

const lines = (csv: string) => csv.replace(/^﻿/, "").split("\r\n").filter((l) => l !== "");

describe("export des idées", () => {
  it("CSV : BOM, séparateur « ; », colonnes choisies, tri par volume décroissant, inconnu en dernier", async () => {
    ideasMock.mockResolvedValue(envelope([idea("bas", 10), idea("sans volume", null), idea("haut", 900)]));
    const res = await get(`${SEARCH}&colonnes=volume,keyword,cpc`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/^text\/csv/);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment;/);
    expect(res.headers.get("Content-Disposition")).toContain("mots-cles-idees-chaussures-");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(lines(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes))).toEqual(["Mot-clé;Volume mensuel;CPC (USD)", "haut;900;1,5", "bas;10;1,5", "sans volume;;1,5"]);
  });

  it("n'appelle le moteur qu'en lecture du cache (jamais de facturation)", async () => {
    ideasMock.mockResolvedValue(envelope([idea("a", 1)]));
    await get(`${SEARCH}&mode=questions&limite=120`);
    expect(ideasMock).toHaveBeenCalledTimes(1);
    expect(ideasMock).toHaveBeenCalledWith({ query: "chaussures", locationCode: 2250, languageCode: "fr", mode: "questions", limit: 120, execute: false, refresh: false } satisfies IdeasEngineRequest);
  });

  it("le filtre s'applique à toutes les idées (pas seulement une page) et le tri demandé est respecté", async () => {
    const many = Array.from({ length: 260 }, (_, i) => idea(`mot ${String(i).padStart(3, "0")}`, i));
    ideasMock.mockResolvedValue(envelope(many));
    const res = await get(`${SEARCH}&colonnes=keyword,volume&volMin=100&tri=keyword:asc`);
    const rows = lines(await res.text());
    expect(rows).toHaveLength(1 + 160);
    expect(rows[1]).toBe("mot 100;100");
    expect(rows[160]).toBe("mot 259;259");
  });

  it("XLSX : vrais nombres, feuille nommée, type de contenu", async () => {
    ideasMock.mockResolvedValue(envelope([idea("bas", 10), idea("haut", 900)]));
    const res = await get(`${SEARCH}&format=xlsx&colonnes=keyword,volume`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(res.headers.get("Content-Disposition")).toContain(".xlsx");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const sheet = wb.worksheets[0];
    expect(sheet.name).toBe("Idées - chaussures");
    expect(sheet.getRow(1).values).toEqual([undefined, "Mot-clé", "Volume mensuel"]);
    expect(sheet.getRow(2).getCell(2).value).toBe(900);
    expect(typeof sheet.getRow(3).getCell(2).value).toBe("number");
  });

  it("recherche absente du cache : 409 search_not_cached, rien n'est exporté", async () => {
    ideasMock.mockResolvedValue(envelope([], { status: "needs_call", data: null, fromCache: false, fresh: false }));
    const res = await get(SEARCH);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "search_not_cached", error: "Cette recherche n'a pas encore été faite : lancez-la d'abord dans l'onglet Idées." });
    expect(ideasMock).toHaveBeenCalledWith(expect.objectContaining({ execute: false }));
  });

  it("POST : filtre long (20 mots de 100 caractères) en corps JSON, mêmes champs que l'adresse", async () => {
    ideasMock.mockResolvedValue(envelope([idea("chaussure rouge", 50), idea("sac", 70), idea("chaussure bleue", 20)]));
    const exclude = ["sac", ...Array.from({ length: 19 }, (_, i) => `${"x".repeat(95)}${String(i).padStart(5, "0")}`)];
    const body = { source: "idees", q: "chaussures", lieu: 2250, langue: "fr", colonnes: ["keyword", "volume"], filtre: { volumeMin: 30, exclude } };
    expect(JSON.stringify(body).length).toBeGreaterThan(1900);
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(lines(await res.text())).toEqual(["Mot-clé;Volume mensuel", "chaussure rouge;50"]);
    expect(ideasMock).toHaveBeenCalledWith(expect.objectContaining({ execute: false, refresh: false }));
    expect((await post({ source: "idees", q: "x", lieu: 2250, langue: "fr", colonnes: ["nope"] })).status).toBe(400);
  });

  it("POST avec une sélection : CSV ne contenant que les mots-clés choisis (normalisés), après filtre, dans le tri demandé", async () => {
    ideasMock.mockResolvedValue(envelope([idea("Alpha", 10), idea("beta", 500), idea("gamma", 300), idea("delta", 40)]));
    const body = { source: "idees", q: "chaussures", lieu: 2250, langue: "fr", colonnes: ["keyword", "volume"], keywords: ["  GAMMA ", "alpha", "inconnu", "alpha", "delta"], filtre: { volumeMin: 20 } };
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(lines(await res.text())).toEqual(["Mot-clé;Volume mensuel", "gamma;300", "delta;40"]);
    expect(ideasMock).toHaveBeenCalledWith(expect.objectContaining({ execute: false, refresh: false }));
    const sorted = await post({ ...body, filtre: {}, tri: "keyword:asc" });
    expect(lines(await sorted.text())).toEqual(["Mot-clé;Volume mensuel", "Alpha;10", "delta;40", "gamma;300"]);
  });

  it("POST avec une sélection : XLSX ne contenant que les mots-clés choisis", async () => {
    ideasMock.mockResolvedValue(envelope([idea("alpha", 10), idea("beta", 500), idea("gamma", 300)]));
    const res = await post({ source: "idees", q: "chaussures", lieu: 2250, langue: "fr", format: "xlsx", colonnes: ["keyword", "volume"], keywords: ["beta", "alpha", "absent"] });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const sheet = wb.worksheets[0];
    expect(sheet.actualRowCount).toBe(3);
    expect(sheet.getRow(2).getCell(1).value).toBe("beta");
    expect(sheet.getRow(2).getCell(2).value).toBe(500);
    expect(sheet.getRow(3).getCell(1).value).toBe("alpha");
  });

  it("sélection de mots-clés tous absents du cache : fichier avec en-têtes seulement ; sans cache : 409 ; sélection vide : 400", async () => {
    ideasMock.mockResolvedValue(envelope([idea("alpha", 10)]));
    const none = await post({ source: "idees", q: "chaussures", lieu: 2250, langue: "fr", colonnes: ["keyword"], keywords: ["autre"] });
    expect(none.status).toBe(200);
    expect(lines(await none.text())).toEqual(["Mot-clé"]);
    expect((await post({ source: "idees", q: "chaussures", lieu: 2250, langue: "fr", keywords: [] })).status).toBe(400);
    ideasMock.mockResolvedValue(envelope([], { status: "needs_call", data: null, fromCache: false, fresh: false }));
    const res = await post({ source: "idees", q: "chaussures", lieu: 2250, langue: "fr", keywords: ["alpha"] });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "search_not_cached" });
    expect(ideasMock).toHaveBeenCalledWith(expect.objectContaining({ execute: false }));
  });

  it("POST : une sélection de 5 000 mots-clés de 100 caractères tient dans la limite du corps", async () => {
    ideasMock.mockResolvedValue(envelope([idea("alpha", 10)]));
    const keywords = Array.from({ length: 5000 }, (_, i) => `${String(i).padStart(5, "0")}${"é".repeat(95)}`);
    keywords.push("alpha");
    const res = await post({ source: "idees", q: "chaussures", lieu: 2250, langue: "fr", colonnes: ["keyword"], keywords: keywords.slice(1) });
    expect(res.status).toBe(200);
    const tooMany = await post({ source: "idees", q: "chaussures", lieu: 2250, langue: "fr", keywords: [...keywords, "z"] });
    expect(tooMany.status).toBe(400);
  });

  it("colonne inconnue, format inconnu, source inconnue : 400 en français", async () => {
    ideasMock.mockResolvedValue(envelope([idea("a", 1)]));
    const col = await get(`${SEARCH}&colonnes=keyword,prix`);
    expect(col.status).toBe(400);
    expect((await col.json()).error).toMatch(/Colonne d'export inconnue/);
    const fmt = await get(`${SEARCH}&format=pdf`);
    expect(fmt.status).toBe(400);
    expect((await fmt.json()).error).toMatch(/format/i);
    expect((await get("source=zzz")).status).toBe(400);
    expect((await get(`${SEARCH}&mode=zzz`)).status).toBe(400);
    expect((await get(`${SEARCH}&volMin=abc`)).status).toBe(400);
  });

  it("neutralise l'injection de formule dans le CSV", async () => {
    ideasMock.mockResolvedValue(envelope([idea('=HYPERLINK("http://mal.example","clic")', 5), idea("+cmd|' /C calc'!A0", 4)]));
    const text = await (await get(`${SEARCH}&colonnes=keyword`)).text();
    expect(text).toContain("'=HYPERLINK");
    expect(text).not.toMatch(/(^|;|")=HYPERLINK/m);
    expect(text).toContain("'+cmd");
  });

  it("coupe à 50 000 lignes et le signale (X-Export-Truncated)", async () => {
    ideasMock.mockResolvedValue(envelope(Array.from({ length: 50_001 }, (_, i) => idea(`k${i}`, i))));
    const res = await get(`${SEARCH}&colonnes=keyword`);
    expect(res.headers.get("X-Export-Truncated")).toBe("1");
    expect(lines(await res.text())).toHaveLength(1 + 50_000);
    ideasMock.mockResolvedValue(envelope([idea("a", 1)]));
    expect((await get(`${SEARCH}&colonnes=keyword`)).headers.get("X-Export-Truncated")).toBeNull();
  }, 60_000);

  it("site inconnu : 404", async () => {
    expect((await get(SEARCH, "inconnu")).status).toBe(404);
    expect(ideasMock).not.toHaveBeenCalled();
  });
});

describe("export d'une liste", () => {
  const overview = (query: string, volume: number | null) => ({
    query,
    locationCode: 2250,
    languageCode: "fr",
    volume,
    globalVolume: null,
    trend: [],
    difficulty: null,
    difficultyLevel: null,
    intent: null,
    cpc: null,
    competition: null,
    serpFeatures: [],
    trafficPotential: null,
    parentTopic: null,
    collectedAt: "2026-10-01T00:00:00.000Z",
  });
  const item = (keyword: string, volume: number | null) => ({ keyword, locationCode: 2250, languageCode: "fr", tags: [], data: overview(keyword, volume) });

  it("exporte les éléments filtrés et triés, en CSV et en XLSX", async () => {
    const list = await lists.createKeywordList(siteA, { name: "Ma liste" });
    await lists.addListItems(siteA, list.id, [item("petit", 5), item("moyen", 50), item("grand", 500)]);
    const csv = await get(`source=liste&liste=${list.id}&colonnes=keyword,volume&volMin=10`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("Content-Disposition")).toContain("mots-cles-liste-ma-liste-");
    expect(lines(await csv.text())).toEqual(["Mot-clé;Volume mensuel", "grand;500", "moyen;50"]);
    const xlsx = await post({ source: "liste", liste: list.id, format: "xlsx", colonnes: ["keyword"], tri: "keyword:asc" });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await xlsx.arrayBuffer());
    expect(wb.worksheets[0].name).toBe("Ma liste");
    expect(wb.worksheets[0].actualRowCount).toBe(4);
    expect(ideasMock).not.toHaveBeenCalled();
  });

  it("isolation : la liste d'un autre site est introuvable (404), liste inconnue aussi", async () => {
    const other = await lists.createKeywordList(siteB, { name: "Secrète" });
    await lists.addListItems(siteB, other.id, [item("confidentiel", 1)]);
    const res = await get(`source=liste&liste=${other.id}`, siteA);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("confidentiel");
    expect((await post({ source: "liste", liste: other.id }, siteA)).status).toBe(404);
    expect((await get("source=liste&liste=inconnue")).status).toBe(404);
    expect((await get(`source=liste&liste=${other.id}`, siteB)).status).toBe(200);
  });

  it("sélection sur une liste : seuls les éléments choisis, isolation par site conservée", async () => {
    const list = await lists.createKeywordList(siteA, { name: "Sélection" });
    await lists.addListItems(siteA, list.id, [item("petit", 5), item("moyen", 50), item("grand", 500)]);
    const res = await post({ source: "liste", liste: list.id, colonnes: ["keyword"], keywords: ["GRAND", "petit", "ailleurs"], tri: "keyword:asc" });
    expect(lines(await res.text())).toEqual(["Mot-clé", "grand", "petit"]);
    expect((await post({ source: "liste", liste: list.id, keywords: ["grand"] }, siteB)).status).toBe(404);
  });

  it("nom de liste hostile : en-tête Content-Disposition sûr", async () => {
    const list = await lists.createKeywordList(siteA, { name: 'Évil"; filename="x.exe\r\nX-Injecte: 1 ../../é' });
    await lists.addListItems(siteA, list.id, [item("a", 1)]);
    const res = await get(`source=liste&liste=${list.id}&format=xlsx`);
    expect(res.status).toBe(200);
    const disposition = res.headers.get("Content-Disposition") ?? "";
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(res.headers.get("X-Injecte")).toBeNull();
    expect(disposition.match(/filename="([^"]*)"/)?.[1]).toMatch(/^mots-cles-liste-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(disposition).not.toContain("x.exe");
  });
});
