import { describe, expect, it } from "vitest";
import { exportParamsFromBody, exportParamsFromSearchParams } from "./export-params";

const fromUrl = (query: string) => exportParamsFromSearchParams(new URLSearchParams(query));
const status = (fn: () => unknown): { status: number; message: string } => {
  try {
    fn();
  } catch (err) {
    return err as { status: number; message: string };
  }
  throw new Error("une erreur était attendue");
};

describe("paramètres d'export (adresse)", () => {
  it("idées : valeurs par défaut (csv, mode large, tri volume décroissant, limite par défaut)", () => {
    const p = fromUrl("source=idees&q=Chaussures%20Running&lieu=2250&langue=FR");
    expect(p.source).toBe("idees");
    expect(p.format).toBe("csv");
    expect(p.columns).toEqual([]);
    expect(p.sort).toEqual({ field: "volume", direction: "desc" });
    expect(p.search).toMatchObject({ query: "chaussures running", locationCode: 2250, languageCode: "fr", mode: "broad", limit: 700 });
  });

  it("lit mode (identifiant anglais ou nom français), limite, colonnes, tri, format et filtre", () => {
    const p = fromUrl("source=idees&q=x&lieu=2250&langue=fr&mode=large&limite=50&colonnes=keyword,volume,keyword&tri=keyword&format=xlsx&volMin=100&inclure=prix");
    expect(p.search).toMatchObject({ mode: "broad", limit: 50 });
    expect(p.columns).toEqual(["keyword", "volume"]);
    expect(p.sort).toEqual({ field: "keyword", direction: "asc" });
    expect(p.format).toBe("xlsx");
    expect(p.filter).toMatchObject({ volumeMin: 100, include: ["prix"] });
    expect(fromUrl("source=idees&q=x&lieu=2250&langue=fr&mode=questions").search?.mode).toBe("questions");
  });

  it("liste : identifiant requis", () => {
    expect(fromUrl("source=liste&liste=abc").listId).toBe("abc");
    expect(status(() => fromUrl("source=liste")).status).toBe(400);
  });

  it("refuse en 400 source, format, mode, lieu, langue, limite, tri et filtre invalides", () => {
    const base = "source=idees&q=x&lieu=2250&langue=fr";
    expect(status(() => fromUrl("q=x")).message).toMatch(/source/);
    expect(status(() => fromUrl("source=autre")).status).toBe(400);
    expect(status(() => fromUrl(`${base}&format=pdf`)).message).toMatch(/format/);
    expect(status(() => fromUrl(`${base}&mode=zzz`)).message).toMatch(/mode/);
    expect(status(() => fromUrl("source=idees&q=x&langue=fr")).message).toMatch(/lieu/);
    expect(status(() => fromUrl("source=idees&q=x&lieu=abc&langue=fr")).status).toBe(400);
    expect(status(() => fromUrl("source=idees&q=x&lieu=2250")).message).toMatch(/langue/);
    expect(status(() => fromUrl("source=idees&q=x&lieu=2250&langue=!!")).status).toBe(400);
    expect(status(() => fromUrl("source=idees&lieu=2250&langue=fr")).status).toBe(400);
    expect(status(() => fromUrl(`${base}&limite=0`)).status).toBe(400);
    expect(status(() => fromUrl(`${base}&limite=5000`)).status).toBe(400);
    expect(status(() => fromUrl(`${base}&tri=prix:asc`)).status).toBe(400);
    expect(status(() => fromUrl(`${base}&volMin=abc`)).status).toBe(400);
  });
});

describe("paramètres d'export (corps JSON)", () => {
  it("mêmes champs, colonnes en tableau, filtre en objet", () => {
    const p = exportParamsFromBody({ source: "idees", q: "x", lieu: 2250, langue: "fr", mode: "exact", colonnes: ["keyword", "cpc"], filtre: { volumeMin: 10, include: ["a", "b"] }, tri: "cpc:asc" });
    expect(p.search).toMatchObject({ query: "x", locationCode: 2250, mode: "exact" });
    expect(p.columns).toEqual(["keyword", "cpc"]);
    expect(p.filter).toEqual({ volumeMin: 10, include: ["a", "b"] });
    expect(p.sort).toEqual({ field: "cpc", direction: "asc" });
  });

  it("refuse un corps qui n'est pas un objet, un filtre ou des colonnes invalides", () => {
    expect(status(() => exportParamsFromBody([])).status).toBe(400);
    expect(status(() => exportParamsFromBody(null)).status).toBe(400);
    expect(status(() => exportParamsFromBody({ source: "liste", liste: "a", filtre: { volumeMin: -3 } })).status).toBe(400);
    expect(status(() => exportParamsFromBody({ source: "liste", liste: "a", colonnes: [1] })).status).toBe(400);
    expect(status(() => exportParamsFromBody({ source: "liste", liste: { id: 1 } })).status).toBe(400);
  });
});

describe("paramètres d'export (sélection de mots-clés)", () => {
  const base = { source: "idees", q: "x", lieu: 2250, langue: "fr" };

  it("sans sélection, le champ est absent ; l'adresse (GET) ne lit jamais de sélection", () => {
    expect(exportParamsFromBody(base).keywords).toBeUndefined();
    expect(fromUrl("source=idees&q=x&lieu=2250&langue=fr&keywords=a").keywords).toBeUndefined();
  });

  it("normalise (casse, espaces, accents composés) et retire les doublons en gardant l'ordre", () => {
    const p = exportParamsFromBody({ ...base, keywords: ["  Chaussures   Running ", "chaussures running", "Café", "café", "", "   ", "Sac"] });
    expect(p.keywords).toEqual(["chaussures running", "café", "sac"]);
  });

  it("accepte 5 000 mots-clés de 100 caractères et refuse 5 001", () => {
    const make = (n: number) => Array.from({ length: n }, (_, i) => `${String(i).padStart(5, "0")}${"x".repeat(95)}`);
    expect(exportParamsFromBody({ ...base, keywords: make(5000) }).keywords).toHaveLength(5000);
    const tooMany = status(() => exportParamsFromBody({ ...base, keywords: make(5001) }));
    expect(tooMany.status).toBe(400);
    expect(tooMany.message).toMatch(/trop de mots-clés/);
  });

  it("refuse une sélection vide, sans mot exploitable, mal formée ou avec un mot trop long", () => {
    expect(status(() => exportParamsFromBody({ ...base, keywords: [] })).message).toMatch(/aucun mot-clé/);
    expect(status(() => exportParamsFromBody({ ...base, keywords: ["", "  "] })).status).toBe(400);
    expect(status(() => exportParamsFromBody({ ...base, keywords: "a" })).message).toMatch(/liste/);
    expect(status(() => exportParamsFromBody({ ...base, keywords: ["a", 3] })).status).toBe(400);
    expect(status(() => exportParamsFromBody({ ...base, keywords: ["x".repeat(101)] })).message).toMatch(/dépasse/);
  });

  it("se combine avec la source « liste »", () => {
    expect(exportParamsFromBody({ source: "liste", liste: "abc", keywords: ["A"] }).keywords).toEqual(["a"]);
  });
});
