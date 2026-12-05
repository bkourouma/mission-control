import { describe, expect, it } from "vitest";
import { boundedError, generateIndexNowKey, interpretIndexNowResponse, isValidIndexNowKey, keyFileMatches, keyFileUrl, validateIndexNowUrls } from "./logic";

describe("clé", () => {
  it("32 caractères hexadécimaux, valides, différentes à chaque appel", () => {
    const a = generateIndexNowKey();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(isValidIndexNowKey(a)).toBe(true);
    expect(generateIndexNowKey()).not.toBe(a);
  });
  it("validation : 8 à 128 caractères [a-zA-Z0-9-]", () => {
    expect(isValidIndexNowKey("abcd-123")).toBe(true);
    expect(isValidIndexNowKey("a".repeat(128))).toBe(true);
    expect(isValidIndexNowKey("a".repeat(129))).toBe(false);
    expect(isValidIndexNowKey("abcdefg")).toBe(false);
    expect(isValidIndexNowKey("abcd efgh")).toBe(false);
    expect(isValidIndexNowKey("abcdefgh.txt")).toBe(false);
    expect(isValidIndexNowKey(null)).toBe(false);
  });
  it("adresse du fichier et comparaison du contenu", () => {
    expect(keyFileUrl("exemple.com", "k1234567")).toBe("https://exemple.com/k1234567.txt");
    expect(keyFileMatches("k1234567\n", "k1234567")).toBe(true);
    expect(keyFileMatches("\uFEFFk1234567", "k1234567")).toBe(true);
    expect(keyFileMatches("k1234567 autre", "k1234567")).toBe(false);
    expect(keyFileMatches("<html>", "k1234567")).toBe(false);
  });
});

describe("validateIndexNowUrls", () => {
  it("accepte le domaine, sa variante www, retire le fragment et dédoublonne", () => {
    const r = validateIndexNowUrls(["https://exemple.com/a#x", " https://exemple.com/a ", "", "http://exemple.com/b"], "exemple.com");
    expect(r).toEqual({ ok: true, urls: ["https://exemple.com/a", "http://exemple.com/b"], host: "exemple.com" });
    const w = validateIndexNowUrls(["https://www.exemple.com/a"], "exemple.com");
    expect(w).toMatchObject({ ok: true, host: "www.exemple.com" });
  });
  it("refuse un autre hôte, un sous-domaine, un schéma non http, des identifiants, une adresse illisible", () => {
    for (const bad of ["https://autre.com/a", "https://blog.exemple.com/a", "https://exemple.com.evil.net/a", "ftp://exemple.com/a", "javascript:alert(1)", "https://u:p@exemple.com/a", "/page", "pas une adresse"]) {
      const r = validateIndexNowUrls([bad], "exemple.com");
      expect(r.ok, bad).toBe(false);
    }
  });
  it("refuse le mélange avec et sans www", () => {
    expect(validateIndexNowUrls(["https://exemple.com/a", "https://www.exemple.com/b"], "exemple.com").ok).toBe(false);
  });
  it("bornes : vide refusé, 100 acceptées, 101 refusées, borne configurable", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `https://exemple.com/p${i}`);
    expect(validateIndexNowUrls([], "exemple.com").ok).toBe(false);
    expect(validateIndexNowUrls(["", "  "], "exemple.com").ok).toBe(false);
    expect(validateIndexNowUrls(many(100), "exemple.com").ok).toBe(true);
    expect(validateIndexNowUrls(many(101), "exemple.com").ok).toBe(false);
    expect(validateIndexNowUrls(many(101), "exemple.com", 10_000).ok).toBe(true);
    // les doublons ne comptent qu'une fois
    expect(validateIndexNowUrls([...many(100), ...many(100)], "exemple.com").ok).toBe(true);
  });
});

describe("interpretIndexNowResponse (lecture défensive)", () => {
  it("200 et 202 acceptés", () => {
    expect(interpretIndexNowResponse(200)).toMatchObject({ ok: true, httpStatus: 200 });
    expect(interpretIndexNowResponse(202)).toMatchObject({ ok: true, httpStatus: 202 });
  });
  it.each([400, 403, 422, 429, 500, 503, 404, 301])("%i refusé avec un message français", (code) => {
    const r = interpretIndexNowResponse(code);
    expect(r.ok).toBe(false);
    expect(r.httpStatus).toBe(code);
    expect(r.message).toContain(String(code));
  });
  it("réseau en échec : httpStatus nul", () => {
    expect(interpretIndexNowResponse(null)).toMatchObject({ ok: false, httpStatus: null });
  });
});

describe("boundedError", () => {
  it("nul, une ligne, borné", () => {
    expect(boundedError(null)).toBeNull();
    expect(boundedError("a\n  b")).toBe("a b");
    expect(boundedError("x".repeat(1000))!.length).toBe(300);
  });
});
