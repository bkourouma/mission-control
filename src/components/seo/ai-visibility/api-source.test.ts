import { describe, expect, it, vi } from "vitest";
import { aiErrorFromHttp } from "@/lib/seo/ai/errors";
import {
  createVisibilityApi,
  describeVisibilityError,
  isCapReached,
  isCostChanged,
  isNotConfigured,
  isRunRunning,
  isSiteArchived,
  VisibilityApiError,
} from "./api-source";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function setup(res: Response | (() => Promise<Response>)) {
  const fetchImpl = vi.fn(async () => (typeof res === "function" ? res() : res.clone()));
  return { fetchImpl, api: createVisibilityApi("site 1", fetchImpl) };
}

const call = (f: { mock: { calls: unknown[][] } }) => {
  const [url, init] = f.mock.calls[0] as [string, RequestInit];
  return { url, init };
};

describe("createVisibilityApi", () => {
  it("overview : GET sur la racine, identifiant du site encodé", async () => {
    const { api, fetchImpl } = setup(json({ site: { id: "s" } }));
    await expect(api.overview()).resolves.toEqual({ site: { id: "s" } });
    expect(call(fetchImpl).url).toBe("/api/seo/site%201/visibilite-ia");
    expect(call(fetchImpl).init.method).toBe("GET");
  });

  it("quote : GET devis", async () => {
    const { api, fetchImpl } = setup(json({ quote: {}, block: null }));
    await api.quote();
    expect(call(fetchImpl).url).toBe("/api/seo/site%201/visibilite-ia/devis");
  });

  it("startRun : POST releves avec le corps JSON", async () => {
    const { api, fetchImpl } = setup(json({ run: { id: "r1" } }, 202));
    await expect(api.startRun({ maxCostUsd: 0.51 })).resolves.toEqual({ run: { id: "r1" } });
    const { url, init } = call(fetchImpl);
    expect(url).toBe("/api/seo/site%201/visibilite-ia/releves");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ maxCostUsd: 0.51 }));
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
  });

  it("runStatus, addPrompt, updatePrompt, resultDetail : bonnes routes et méthodes", async () => {
    const cases: [(a: ReturnType<typeof createVisibilityApi>) => Promise<unknown>, string, string, string | undefined][] = [
      [(a) => a.runStatus("r/1"), "/releves/r%2F1", "GET", undefined],
      [(a) => a.cancelRun("r/1"), "/releves/r%2F1/annuler", "POST", "{}"],
      [(a) => a.addPrompt("Quelle agence ?"), "/invites", "POST", JSON.stringify({ text: "Quelle agence ?" })],
      [(a) => a.updatePrompt("p1", { active: false }), "/invites/p1", "PATCH", JSON.stringify({ active: false })],
      [(a) => a.resultDetail("x1"), "/reponses/x1", "GET", undefined],
      [(a) => a.importKeywords(), "/invites/import", "POST", "{}"],
      [(a) => a.addPrompt("Quelle agence ?", "un acheteur"), "/invites", "POST", JSON.stringify({ text: "Quelle agence ?", persona: "un acheteur" })],
      [(a) => a.updatePrompt("p1", { persona: null }), "/invites/p1", "PATCH", JSON.stringify({ persona: null })],
      [(a) => a.suggestPrompts(), "/invites/generer", "POST", "{}"],
      [(a) => a.addPrompts([{ text: "Quelle agence ?", origin: "keyword" }]), "/invites/lot", "POST", JSON.stringify({ prompts: [{ text: "Quelle agence ?", origin: "keyword" }] })],
    ];
    for (const [run, path, method, body] of cases) {
      const { api, fetchImpl } = setup(json({}));
      await run(api);
      const { url, init } = call(fetchImpl);
      expect(url).toBe(`/api/seo/site%201/visibilite-ia${path}`);
      expect(init.method).toBe(method);
      expect(init.body).toBe(body);
    }
  });

  it("deletePrompt : DELETE, réponse 204 acceptée", async () => {
    const { api, fetchImpl } = setup(() => Promise.resolve(new Response(null, { status: 204 })));
    await expect(api.deletePrompt("p1")).resolves.toBeUndefined();
    expect(call(fetchImpl).url).toBe("/api/seo/site%201/visibilite-ia/invites/p1");
    expect(call(fetchImpl).init.method).toBe("DELETE");
  });

  it("exportUrl : adresse du CSV, avec ou sans relevé", () => {
    const { api } = setup(json({}));
    expect(api.exportUrl()).toBe("/api/seo/site%201/visibilite-ia/export");
    expect(api.exportUrl("r 1")).toBe("/api/seo/site%201/visibilite-ia/export?releve=r%201");
  });
});

describe("erreurs", () => {
  it("corps JSON { error, code } → VisibilityApiError", async () => {
    const { api } = setup(json({ error: "Plafond atteint.", code: "cap_reached" }, 402));
    const err = await api.quote().catch((e) => e);
    expect(err).toBeInstanceOf(VisibilityApiError);
    expect(err).toMatchObject({ status: 402, message: "Plafond atteint.", code: "cap_reached" });
  });

  it("corps non JSON : message par défaut", async () => {
    const { api } = setup(() => Promise.resolve(new Response("<html>", { status: 500 })));
    await expect(api.overview()).rejects.toMatchObject({ status: 500, message: "Erreur 500", code: undefined });
  });

  it("réseau coupé : erreur de statut 0", async () => {
    const api = createVisibilityApi("s", () => Promise.reject(new TypeError("fetch failed")));
    await expect(api.overview()).rejects.toMatchObject({ status: 0, code: "network" });
  });

  it("reconnaît les cas métier par des fonctions pures", () => {
    expect(isCapReached(new VisibilityApiError(402, "x"))).toBe(true);
    expect(isCapReached(new VisibilityApiError(409, "x", "cap_reached"))).toBe(true);
    expect(isNotConfigured(new VisibilityApiError(503, "x"))).toBe(true);
    expect(isCostChanged(new VisibilityApiError(409, "x", "cost_changed"))).toBe(true);
    expect(isCostChanged(new VisibilityApiError(409, "x", "run_running"))).toBe(false);
    expect(isSiteArchived(new VisibilityApiError(409, "x", "site_archived"))).toBe(true);
    expect(isRunRunning(new VisibilityApiError(409, "x", "run_running"))).toBe(true);
    expect(isCapReached(new Error("x"))).toBe(false);
  });

  it("messages en français", () => {
    expect(describeVisibilityError(new VisibilityApiError(402, "x", "cap_reached"))).toContain("plafond mensuel");
    expect(describeVisibilityError(new VisibilityApiError(503, "x", "not_configured"))).toContain("n'est pas configurée");
    expect(describeVisibilityError(new VisibilityApiError(400, "Invite trop courte."))).toBe("Question trop courte.");
    expect(describeVisibilityError(new Error("boom"))).toContain("inattendue");
  });

  it("402 pour un crédit épuisé et 503 d'un intermédiaire : ni plafond, ni réglage manquant", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const credit = describeVisibilityError(new VisibilityApiError(402, aiErrorFromHttp(402).message));
    expect(credit).toContain("crédit");
    expect(credit).not.toMatch(/plafond|OpenRouter/i);
    expect(describeVisibilityError(new VisibilityApiError(503, "Erreur 503"))).toContain("panne passagère");
    expect(describeVisibilityError(new VisibilityApiError(503, "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur."))).toContain("n'est pas configurée");
    const unknown = aiErrorFromHttp(422, { providerMessage: "Anthropic returned an error" }).message;
    expect(describeVisibilityError(new VisibilityApiError(502, unknown))).toBe("Une erreur est survenue. Réessayez dans un instant.");
    warn.mockRestore();
  });
});
