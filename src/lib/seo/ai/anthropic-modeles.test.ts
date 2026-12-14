import { describe, expect, it } from "vitest";
import { AiError } from "./errors";
import { coutAnthropicUsd, estimerCoutMaxAnthropicUsd, IDENTIFIANTS_ANTHROPIC, jetonsInvite, MODELES_ANTHROPIC, resoudreModeleAnthropic } from "./anthropic-modeles";

describe("resoudreModeleAnthropic", () => {
  it("convertit l'identifiant OpenRouter et accepte l'identifiant natif", () => {
    expect(resoudreModeleAnthropic("anthropic/claude-sonnet-5.5").id).toBe("claude-sonnet-5-5");
    expect(resoudreModeleAnthropic("claude-sonnet-5-5").id).toBe("claude-sonnet-5-5");
    expect(resoudreModeleAnthropic("  anthropic/claude-haiku-5.5 ").id).toBe("claude-haiku-5-5");
    expect(resoudreModeleAnthropic("anthropic/claude-opus-5.5").id).toBe("claude-opus-5-5");
    expect(resoudreModeleAnthropic("anthropic/claude-sonnet-5").id).toBe("claude-sonnet-5");
  });

  it("modèle inconnu : erreur claire, sans deviner", () => {
    for (const inconnu of ["deepseek/deepseek-v4.1-flash-1017", "anthropic/claude-sonnet-9.9", "", "constructor", "__proto__"]) {
      expect(() => resoudreModeleAnthropic(inconnu)).toThrow(AiError);
    }
    try {
      resoudreModeleAnthropic("anthropic/claude-sonnet-9.9");
    } catch (e) {
      expect((e as AiError).code).toBe("bad_request");
      expect((e as AiError).message).toContain("SEO_CHAT_MODEL");
      for (const id of IDENTIFIANTS_ANTHROPIC) expect((e as AiError).message).toContain(id);
    }
  });

  it("chaque identifiant Anthropic de la table est valide (sans date, tirets)", () => {
    for (const m of Object.values(MODELES_ANTHROPIC)) expect(m.id).toMatch(/^claude-[a-z]+-\d+(-\d+)?$/);
  });
});

describe("coutAnthropicUsd", () => {
  const sonnet = resoudreModeleAnthropic("claude-sonnet-5-5");

  it("Sonnet 5.5 : entrée 2 $, sortie 10 $, lecture de cache 0,10 $, écriture de cache 2,50 $ par million", () => {
    expect(coutAnthropicUsd(sonnet, { input: 1_000_000, cacheLu: 0, cacheEcrit: 0, output: 0 })).toBe(2);
    expect(coutAnthropicUsd(sonnet, { input: 0, cacheLu: 1_000_000, cacheEcrit: 0, output: 0 })).toBe(0.1);
    expect(coutAnthropicUsd(sonnet, { input: 0, cacheLu: 0, cacheEcrit: 1_000_000, output: 0 })).toBe(2.5);
    expect(coutAnthropicUsd(sonnet, { input: 0, cacheLu: 0, cacheEcrit: 0, output: 1_000_000 })).toBe(10);
    expect(coutAnthropicUsd(sonnet, { input: 600, cacheLu: 400, cacheEcrit: 1000, output: 20 })).toBe(0.00394);
  });

  it("valeurs invalides ou négatives ignorées", () => {
    expect(coutAnthropicUsd(sonnet, { input: -5, cacheLu: Number.NaN, cacheEcrit: 0, output: 100 })).toBe(0.001);
  });

  it("Sonnet 5 : lecture de cache à 0,20 $ ; Opus 5.5 à 4 $ / 20 $", () => {
    expect(coutAnthropicUsd(resoudreModeleAnthropic("claude-sonnet-5"), { input: 0, cacheLu: 1_000_000, cacheEcrit: 0, output: 0 })).toBe(0.2);
    expect(coutAnthropicUsd(resoudreModeleAnthropic("claude-opus-5-5"), { input: 1_000_000, cacheLu: 0, cacheEcrit: 0, output: 1_000_000 })).toBe(24);
  });

  it("Haiku 5.5 : palier haut au-delà de 100 000 jetons d'invite, cache compris, pour toute la requête", () => {
    const haiku = resoudreModeleAnthropic("claude-haiku-5-5");
    expect(coutAnthropicUsd(haiku, { input: 100_000, cacheLu: 0, cacheEcrit: 0, output: 1_000_000 })).toBe(0.51);
    // 60 000 + 50 000 en cache lu = 110 000 > 100 000 : tarifs hauts (0,50 $ en entrée, 0,05 $ en lecture, 2,50 $ en sortie)
    expect(coutAnthropicUsd(haiku, { input: 60_000, cacheLu: 50_000, cacheEcrit: 0, output: 1000 })).toBe(0.035);
    expect(jetonsInvite({ input: 60_000, cacheLu: 50_000, cacheEcrit: 0, output: 1000 })).toBe(110_000);
  });
});

describe("estimerCoutMaxAnthropicUsd", () => {
  it("entrée au prix le plus cher (écriture de cache) + sortie au plafond", () => {
    const sonnet = resoudreModeleAnthropic("claude-sonnet-5-5");
    // 25 000 caractères -> 10 000 jetons à 2,50 $/M = 0,025 ; 8 000 jetons de sortie à 10 $/M = 0,08
    expect(estimerCoutMaxAnthropicUsd(sonnet, { caracteres: 25_000, maxJetonsSortie: 8000 })).toBe(0.105);
  });
});
