import { describe, expect, it } from "vitest";
import { defaultKeywordEngineDeps, getKeywordEngine } from "./service-default";

describe("defaultKeywordEngineDeps", () => {
  it("sans identifiants DATAFORSEO_*, le client est nul", () => {
    expect(defaultKeywordEngineDeps({}).client).toBeNull();
    expect(defaultKeywordEngineDeps({ DATAFORSEO_LOGIN: "  ", DATAFORSEO_PASSWORD: "" }).client).toBeNull();
  });

  it("avec des identifiants, construit un client sans aucun appel réseau", () => {
    const deps = defaultKeywordEngineDeps({ DATAFORSEO_LOGIN: "login-test", DATAFORSEO_PASSWORD: "mdp-test" });
    expect(deps.client).not.toBeNull();
    expect(typeof deps.client?.overview).toBe("function");
  });

  it("partage un seul cache Prisma entre les appels, mais recrée le client", () => {
    const env = { DATAFORSEO_LOGIN: "login-test", DATAFORSEO_PASSWORD: "mdp-test" };
    const a = defaultKeywordEngineDeps(env);
    const b = defaultKeywordEngineDeps(env);
    expect(a.cache).toBe(b.cache);
    expect(a.ledger).not.toBe(b.ledger);
    expect(a.client).not.toBe(b.client);
  });

  it("getKeywordEngine expose les quatre méthodes", () => {
    const engine = getKeywordEngine();
    expect(Object.keys(engine).sort()).toEqual(["card", "ideas", "overview", "serp"]);
  });
});
