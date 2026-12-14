import { describe, expect, it, vi } from "vitest";

vi.mock("./spend", () => ({
  createPrismaAiSpendLedger: vi.fn(() => {
    throw new Error("Le compteur réel ne doit pas être utilisé dans ces tests.");
  }),
  getAiSpend: vi.fn(),
  setAiMonthlyCap: vi.fn(),
}));

import { creerPortIaChat, fournisseurChat } from "./fournisseur-chat";

describe("fournisseurChat", () => {
  it("ANTHROPIC_API_KEY présente : Anthropic ; sinon OpenRouter", () => {
    expect(fournisseurChat({ ANTHROPIC_API_KEY: "sk-ant-x" })).toBe("anthropic");
    expect(fournisseurChat({ ANTHROPIC_API_KEY: "sk-ant-x", OPENROUTER_API_KEY: "sk-or-x" })).toBe("anthropic");
    expect(fournisseurChat({ OPENROUTER_API_KEY: "sk-or-x" })).toBe("openrouter");
    expect(fournisseurChat({ ANTHROPIC_API_KEY: "   ", OPENROUTER_API_KEY: "sk-or-x" })).toBe("openrouter");
    expect(fournisseurChat({})).toBe("openrouter");
  });

  it("CHAT_FOURNISSEUR force le fournisseur (casse ignorée) ; une valeur inconnue est ignorée", () => {
    expect(fournisseurChat({ ANTHROPIC_API_KEY: "sk-ant-x", CHAT_FOURNISSEUR: "openrouter" })).toBe("openrouter");
    expect(fournisseurChat({ OPENROUTER_API_KEY: "sk-or-x", CHAT_FOURNISSEUR: " Anthropic " })).toBe("anthropic");
    expect(fournisseurChat({ ANTHROPIC_API_KEY: "sk-ant-x", CHAT_FOURNISSEUR: "gpt" })).toBe("anthropic");
    expect(fournisseurChat({ CHAT_FOURNISSEUR: "" })).toBe("openrouter");
  });
});

describe("creerPortIaChat", () => {
  it("l'état « configuré » suit la clé du fournisseur retenu", () => {
    expect(creerPortIaChat({ env: { ANTHROPIC_API_KEY: "sk-ant-x" } }).etat().configure).toBe(true);
    expect(creerPortIaChat({ env: { OPENROUTER_API_KEY: "sk-or-x" } }).etat().configure).toBe(true);
    // forcé sur Anthropic sans clé Anthropic : non configuré, même si OpenRouter a une clé
    expect(creerPortIaChat({ env: { OPENROUTER_API_KEY: "sk-or-x", CHAT_FOURNISSEUR: "anthropic" } }).etat().configure).toBe(false);
    expect(creerPortIaChat({ env: { ANTHROPIC_API_KEY: "sk-ant-x", CHAT_FOURNISSEUR: "openrouter" } }).etat().configure).toBe(false);
    expect(creerPortIaChat({ env: {} }).etat().configure).toBe(false);
  });

  it("n'envoie jamais la clé d'un fournisseur à l'autre : le port Anthropic appelle api.anthropic.com avec x-api-key, pas OpenRouter", async () => {
    const faux = vi.fn(async (...args: [string, RequestInit?]) => (void args, new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "x" } }), { status: 401 })));
    const port = creerPortIaChat({ fetch: faux, env: { ANTHROPIC_API_KEY: "sk-ant-x", OPENROUTER_API_KEY: "sk-or-x" }, ledger: { monthTotal: async () => 0, getCap: async () => 30, record: async () => undefined } });
    await port
      .flux({ modele: "anthropic/claude-sonnet-5.5", systeme: [], messages: [{ role: "user", content: "a" }], outils: [], sansOutil: false })
      .result()
      .catch(() => undefined);
    const [url, init] = faux.mock.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(JSON.stringify(init)).not.toContain("sk-or-x");
    expect((init!.headers as Record<string, string>)["x-api-key"]).toBe("sk-ant-x");
  });
});
