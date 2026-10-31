import { describe, expect, it } from "vitest";
import { isAutoMergeEnabledByEnv, isAutopilotCycleEnabled, mergeToken } from "./config";

const env = (vars: Record<string, string | undefined>) => vars as NodeJS.ProcessEnv;

describe.each([
  ["isAutopilotCycleEnabled", isAutopilotCycleEnabled, "MC_SEO_AUTONOMY_ENABLED", true],
  ["isAutoMergeEnabledByEnv", isAutoMergeEnabledByEnv, "MC_SEO_AUTONOMY_MERGE_ENABLED", false],
] as const)("%s", (_nom, fn, variable, optIn) => {
  it("active avec une valeur vraie, quelle que soit la casse et les espaces", () => {
    for (const v of ["true", "1", "on", "oui", "yes", " TRUE ", "Actif", "activé"]) expect(fn(env({ [variable]: v })), v).toBe(true);
  });

  it("désactive avec une valeur non vide non reconnue (en cas de doute, rien ne tourne)", () => {
    for (const v of ["false", "0", "off", "non", "faux", "disabled", "tru", "2", "nope"]) expect(fn(env({ [variable]: v })), v).toBe(false);
  });

  it(optIn ? "est DÉSACTIVÉ quand la variable est absente ou vide (mise en service volontaire), même en production" : "est actif quand la variable est absente ou vide hors test", () => {
    expect(fn(env({}))).toBe(!optIn);
    expect(fn(env({ [variable]: "" }))).toBe(!optIn);
    expect(fn(env({ [variable]: "  " }))).toBe(!optIn);
    expect(fn(env({ NODE_ENV: "production" }))).toBe(!optIn);
  });

  it("est inactif quand la variable est absente pendant les tests", () => {
    expect(fn(env({ NODE_ENV: "test" }))).toBe(false);
    expect(fn(env({ VITEST: "true" }))).toBe(false);
    expect(fn(env({ NODE_ENV: "test", [variable]: "true" }))).toBe(true);
  });
});

describe("mergeToken", () => {
  it("lit GITHUB_MERGE_TOKEN rogné", () => {
    expect(mergeToken(env({ GITHUB_MERGE_TOKEN: "  ghp_abc  " }))).toBe("ghp_abc");
  });
  it("renvoie null si absent ou vide", () => {
    expect(mergeToken(env({}))).toBeNull();
    expect(mergeToken(env({ GITHUB_MERGE_TOKEN: "   " }))).toBeNull();
  });
  it("ignore GITHUB_TOKEN et GH_TOKEN", () => {
    expect(mergeToken(env({ GITHUB_TOKEN: "x", GH_TOKEN: "y" }))).toBeNull();
  });
});
