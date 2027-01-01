import { describe, expect, it } from "vitest";
import { PROMPT_VERSION, promptVersionOf, sameMethod } from "./method";

describe("version des invites", () => {
  const avant = { startedAt: "2026-12-30T10:00:00.000Z", promptsSnapshot: JSON.stringify([{ id: "a", text: "t" }]) };
  const apres = { startedAt: "2027-01-01T10:00:00.000Z", promptsSnapshot: null };
  it("version enregistrée, sinon date du relevé", () => {
    expect(promptVersionOf({ startedAt: "2026-12-01T00:00:00.000Z", promptsSnapshot: '[{"v":2}]' })).toBe(PROMPT_VERSION);
    expect(promptVersionOf(avant)).toBe(1);
    expect(promptVersionOf(apres)).toBe(PROMPT_VERSION);
    expect(promptVersionOf({ startedAt: new Date(apres.startedAt), promptsSnapshot: "{cassé" })).toBe(PROMPT_VERSION);
  });
  it("pas de comparaison à cheval sur la rupture", () => {
    expect(sameMethod(avant, apres)).toBe(false);
    expect(sameMethod(apres, apres)).toBe(true);
  });
});
