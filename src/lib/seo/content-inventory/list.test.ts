import { describe, expect, it } from "vitest";
import {
  INVENTORY_PAGE_SIZE_DEFAULT, INVENTORY_PAGE_SIZE_MAX, applyInventoryQuery, inventoryQueryParams, parseInventoryQuery,
  type InventoryQuery,
} from "./list";
import type { InventoryRow, InventoryStatus } from "./types";

const row = (path: string, o: { status?: InventoryStatus; title?: string; clicks90?: number | null; words?: number | null } = {}): InventoryRow => ({
  key: `e.com${path}`, url: `https://e.com${path}`, path,
  audit: { url: `https://e.com${path}`, title: o.title ?? null, wordCount: o.words ?? null, depth: 1, inlinks: 1, statusCode: 200, indexable: true },
  gsc: o.clicks90 === null || o.clicks90 === undefined ? null : {
    clicks28: 0, impressions28: 0, position28: null, clicks90: o.clicks90, impressions90: 0, position90: null, previousClicks90: 0, trend: null, declining: false,
  },
  ga4: null, signals: { strikingQueries: [], cannibalQueries: [], preferredFor: [] }, status: o.status ?? "performant", reasons: [],
});
const q = (o: Partial<InventoryQuery> = {}): InventoryQuery => ({ ...parseInventoryQuery({}), ...o });

describe("parseInventoryQuery", () => {
  it("valeurs par défaut", () => {
    expect(parseInventoryQuery({})).toEqual({ status: null, q: "", sort: "clicks90", dir: "desc", page: 1, pageSize: INVENTORY_PAGE_SIZE_DEFAULT });
  });
  it("lit un objet ou URLSearchParams", () => {
    const expected = { status: "a-fusionner", q: "café", sort: "wordCount", dir: "asc", page: 3, pageSize: 20 };
    expect(parseInventoryQuery({ statut: "a-fusionner", q: " café ", tri: "wordCount:asc", page: "3", taille: "20" })).toEqual(expected);
    expect(parseInventoryQuery(new URLSearchParams("statut=a-fusionner&q=café&tri=wordCount:asc&page=3&taille=20"))).toEqual(expected);
    expect(parseInventoryQuery({ q: ["a", "b"] }).q).toBe("a");
  });
  it("valeurs invalides → défauts, taille plafonnée", () => {
    const p = parseInventoryQuery({ statut: "nimporte", tri: "inconnu:asc", page: "-2", taille: "abc" });
    expect(p).toEqual(parseInventoryQuery({}));
    expect(parseInventoryQuery({ tri: "path:up" }).sort).toBe("clicks90");
    expect(parseInventoryQuery({ taille: "5000" }).pageSize).toBe(INVENTORY_PAGE_SIZE_MAX);
    expect(parseInventoryQuery({ tri: "path" })).toMatchObject({ sort: "path", dir: "asc" });
  });
  it("aller-retour, défauts omis", () => {
    expect(inventoryQueryParams(parseInventoryQuery({})).toString()).toBe("");
    const query = q({ status: "sans-trafic", q: "a b", sort: "path", dir: "asc", page: 2, pageSize: 100 });
    expect(parseInventoryQuery(inventoryQueryParams(query))).toEqual(query);
  });
});

describe("applyInventoryQuery", () => {
  const rows = [
    row("/b", { clicks90: 5, title: "Café du matin" }),
    row("/a", { clicks90: 50, status: "sans-trafic" }),
    row("/c", { clicks90: null }),
    row("/d", { clicks90: 5, status: "sans-trafic", title: "Autre" }),
  ];
  it("filtre par statut et compte AVANT le filtre de statut", () => {
    const r = applyInventoryQuery(rows, q({ status: "sans-trafic" }));
    expect(r.rows.map((x) => x.path)).toEqual(["/a", "/d"]);
    expect(r.total).toBe(2);
    expect(r.counts.performant).toBe(2);
    expect(r.counts["sans-trafic"]).toBe(2);
  });
  it("recherche insensible à la casse et aux accents, counts après recherche", () => {
    const r = applyInventoryQuery(rows, q({ q: "CAFE" }));
    expect(r.rows.map((x) => x.path)).toEqual(["/b"]);
    expect(r.counts.performant).toBe(1);
    expect(r.counts["sans-trafic"]).toBe(0);
    expect(applyInventoryQuery(rows, q({ q: "/a" })).rows.map((x) => x.path)).toEqual(["/a"]);
  });
  it("tri : null en dernier dans les deux sens, départage par chemin", () => {
    expect(applyInventoryQuery(rows, q({ sort: "clicks90", dir: "desc" })).rows.map((x) => x.path)).toEqual(["/a", "/b", "/d", "/c"]);
    expect(applyInventoryQuery(rows, q({ sort: "clicks90", dir: "asc" })).rows.map((x) => x.path)).toEqual(["/b", "/d", "/a", "/c"]);
    expect(applyInventoryQuery(rows, q({ sort: "path", dir: "desc" })).rows.map((x) => x.path)).toEqual(["/d", "/c", "/b", "/a"]);
  });
  it("tri par statut suit l'ordre des statuts", () => {
    expect(applyInventoryQuery(rows, q({ sort: "status", dir: "asc" })).rows[0].status).toBe("sans-trafic");
  });
  it("pagination et bornes", () => {
    const many = Array.from({ length: 5 }, (_, i) => row(`/p${i}`, { clicks90: i }));
    const p2 = applyInventoryQuery(many, q({ pageSize: 2, page: 2 }));
    expect(p2).toMatchObject({ page: 2, pageCount: 3, total: 5 });
    expect(p2.rows).toHaveLength(2);
    const over = applyInventoryQuery(many, q({ pageSize: 2, page: 99 }));
    expect(over.page).toBe(3);
    expect(over.rows).toHaveLength(1);
    const empty = applyInventoryQuery([], q());
    expect(empty).toMatchObject({ rows: [], total: 0, page: 1, pageCount: 1 });
  });
  it("ne modifie pas l'entrée", () => {
    const copy = [...rows];
    applyInventoryQuery(rows, q({ sort: "path", dir: "asc" }));
    expect(rows).toEqual(copy);
  });
});
