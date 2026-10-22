import { describe, expect, it } from "vitest";
import { MAX_FILTER_CONDITIONS, type FilterGroup } from "@/lib/seo/audit/types-filter";
import { DEFAULT_EXPLORER_COLUMNS } from "./columns-logic";
import {
  DEFAULT_EXPLORER_STATE,
  FILTER_PARAM_MAX_LENGTH,
  buildExplorerSearch,
  decodeFilterParam,
  encodeFilterParam,
  filterFitsInUrl,
  filterUrlError,
  readExplorerSearch,
} from "./filter-url";
import { FILTER_AND, FILTER_INVALID, FILTER_NESTED, FILTER_TEXT_LIST, VALID_FILTERS } from "./fixtures-filter";

describe("encodeFilterParam / decodeFilterParam", () => {
  it("aller-retour sur toutes les maquettes valides", () => {
    for (const f of VALID_FILTERS) {
      const param = encodeFilterParam(f);
      expect(param).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeFilterParam(param)).toEqual({ ok: true, filter: f });
    }
  });
  it("aller-retour avec accents et caractères non latins", () => {
    const f: FilterGroup = { combinator: "and", children: [{ field: "title", op: "contains", value: "Été à Paris — ça été ✓ 東京" }] };
    expect(decodeFilterParam(encodeFilterParam(f))).toEqual({ ok: true, filter: f });
  });
  it("sans remplissage « = »", () => {
    for (const f of VALID_FILTERS) expect(encodeFilterParam(f)).not.toContain("=");
  });
  it("texte qui n'est pas du base64url : erreur en français", () => {
    for (const brut of ["", "pas du base64!", "a b", "é"]) {
      const r = decodeFilterParam(brut);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("illisible");
    }
  });
  it("base64url valide mais pas du JSON", () => {
    const r = decodeFilterParam(btoa("bonjour").replace(/=+$/, ""));
    expect(r.ok).toBe(false);
  });
  it("paramètre tronqué : erreur sans exception", () => {
    const param = encodeFilterParam(FILTER_NESTED);
    for (const n of [1, 5, param.length - 3, param.length - 1]) {
      const r = decodeFilterParam(param.slice(0, n));
      expect(r.ok).toBe(false);
    }
  });
  it("filtre invalide : passe par parsePageFilter et renvoie son message", () => {
    const param = encodeFilterParam(FILTER_INVALID as FilterGroup);
    const r = decodeFilterParam(param);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("n'est pas permis");
  });
  it("octets UTF-8 invalides : erreur", () => {
    // 0xC3 0x28 est une séquence UTF-8 invalide
    const r = decodeFilterParam(btoa(String.fromCharCode(0xc3, 0x28)).replace(/=+$/, ""));
    expect(r.ok).toBe(false);
  });
  it("trop gros : refusé avant tout décodage", () => {
    const r = decodeFilterParam("A".repeat(FILTER_PARAM_MAX_LENGTH + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("trop long");
  });
  it("filterFitsInUrl / filterUrlError signalent un filtre trop gros", () => {
    expect(filterFitsInUrl(FILTER_AND)).toBe(true);
    expect(filterUrlError(FILTER_AND)).toBeNull();
    const gros: FilterGroup = {
      combinator: "and",
      children: Array.from({ length: MAX_FILTER_CONDITIONS }, () => ({ field: "url" as const, op: "contains" as const, value: "x".repeat(200) })),
    };
    expect(filterFitsInUrl(gros)).toBe(false);
    expect(filterUrlError(gros)).toContain("trop long");
  });
});

describe("buildExplorerSearch / readExplorerSearch", () => {
  it("état par défaut : chaîne vide", () => {
    expect(buildExplorerSearch(DEFAULT_EXPLORER_STATE)).toBe("");
  });
  it("aller-retour complet", () => {
    const state = { filter: FILTER_TEXT_LIST, columns: ["url", "title", "depth"] as const, page: 3, sort: "responseMs" as const, dir: "desc" as const };
    const search = buildExplorerSearch(state);
    const lu = readExplorerSearch(new URLSearchParams(search));
    expect(lu.filterError).toBeNull();
    expect(lu).toMatchObject({ filter: FILTER_TEXT_LIST, columns: ["url", "title", "depth"], page: 3, sort: "responseMs", dir: "desc" });
  });
  it("accepte l'objet searchParams de Next (valeur tableau)", () => {
    const lu = readExplorerSearch({ colonnes: ["title,url"], page: "2" });
    expect(lu.columns).toEqual(["title", "url"]);
    expect(lu.page).toBe(2);
  });
  it("valeurs absentes : défauts", () => {
    const lu = readExplorerSearch(new URLSearchParams());
    expect(lu).toEqual({ ...DEFAULT_EXPLORER_STATE, filterError: null });
    expect(lu.columns).toBe(DEFAULT_EXPLORER_COLUMNS);
  });
  it("valeurs invalides : défauts sûrs et erreur de filtre signalée", () => {
    const lu = readExplorerSearch(new URLSearchParams("filtre=%%%&page=-4&tri=inconnu&sens=bizarre&colonnes=zzz,title"));
    expect(lu.filter).toBeNull();
    expect(lu.filterError).toContain("illisible");
    expect(lu.page).toBe(1);
    expect(lu.sort).toBeNull();
    expect(lu.dir).toBe("asc");
    expect(lu.columns).toEqual(["url", "title"]);
  });
  it("un filtre trop gros pour l'adresse est omis", () => {
    const gros: FilterGroup = {
      combinator: "and",
      children: Array.from({ length: MAX_FILTER_CONDITIONS }, () => ({ field: "url" as const, op: "contains" as const, value: "x".repeat(200) })),
    };
    expect(buildExplorerSearch({ filter: gros })).toBe("");
  });
});
