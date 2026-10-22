import { describe, expect, it } from "vitest";
import { AiError, aiErrorFromHttp, aiErrorFromStreamPayload, scrubSecrets } from "./errors";

describe("scrubSecrets", () => {
  it("retire la clé, les motifs sk-or et Bearer", () => {
    const out = scrubSecrets("clé sk-or-v1-abcDEF123 et Bearer abc.def-ghi et MAXLE", "MAXLE");
    expect(out).not.toContain("sk-or-v1");
    expect(out).not.toContain("abc.def");
    expect(out).not.toContain("MAXLE");
  });
});

describe("aiErrorFromHttp", () => {
  const cases: Array<[number, string]> = [
    [400, "bad_request"],
    [401, "auth"],
    [402, "credit"],
    [403, "refused"],
    [408, "timeout"],
    [429, "rate_limited"],
    [500, "server"],
    [503, "server"],
  ];
  it.each(cases)("traduit %i en %s", (status, code) => {
    const err = aiErrorFromHttp(status);
    expect(err).toBeInstanceOf(AiError);
    expect(err.code).toBe(code);
    expect(err.status).toBe(status);
  });

  it("dit « clé refusée » et « crédit épuisé »", () => {
    expect(aiErrorFromHttp(401).message).toContain("a refusé la clé");
    expect(aiErrorFromHttp(402).message).toContain("crédit OpenRouter est épuisé");
  });

  it("porte le délai conseillé (secondes ou date)", () => {
    expect(aiErrorFromHttp(429, { retryAfter: "7" }).retryAfterSeconds).toBe(7);
    expect(aiErrorFromHttp(429, { retryAfter: "n'importe quoi" }).retryAfterSeconds).toBeUndefined();
    const future = new Date(Date.now() + 30_000).toUTCString();
    const s = aiErrorFromHttp(429, { retryAfter: future }).retryAfterSeconds ?? 0;
    expect(s).toBeGreaterThan(20);
    expect(s).toBeLessThanOrEqual(30);
  });

  it("nettoie et tronque le message du fournisseur", () => {
    const long = `Mauvais paramètre sk-or-SECRET123 ${"x".repeat(500)}`;
    const err = aiErrorFromHttp(400, { providerMessage: long, key: "SECRET" });
    expect(err.message).not.toContain("sk-or-SECRET123");
    expect(err.message.length).toBeLessThan(400);
  });
});

describe("aiErrorFromStreamPayload", () => {
  it("traduit le code numérique de l'erreur en cours de flux", () => {
    expect(aiErrorFromStreamPayload({ error: { code: 429, message: "trop vite" } }).code).toBe("rate_limited");
    expect(aiErrorFromStreamPayload({ error: { code: "402", message: "x" } }).code).toBe("credit");
  });

  it("repli en server et masque la clé", () => {
    const err = aiErrorFromStreamPayload({ error: { code: "provider_error", message: "oups sk-or-ABC" } });
    expect(err.code).toBe("server");
    expect(err.message).not.toContain("sk-or-ABC");
  });
});
