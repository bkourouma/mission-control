import { afterEach, describe, expect, it, vi } from "vitest";
import { USE_DEMO_DATA, createBrandingApi } from "./api-source";
import { createRemoteBrandingApi } from "./branding-api";

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const base = { name: "Alliance", primaryColor: "#112233", accentColor: "#445566", logoMime: null };

type Call = { url: string; method: string; body: unknown };
/** Simule `fetch` (aucun appel réel) et renvoie la liste des appels reçus. */
function stubFetch(...answers: Response[]): Call[] {
  const calls: Call[] = [];
  const queue = [...answers];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      const next = queue.shift();
      if (!next) throw new Error("réponse non prévue");
      return next;
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("accès réel au réglage Structure", () => {
  it("n'est pas la démonstration", () => {
    expect(USE_DEMO_DATA).toBe(false);
    expect(createBrandingApi().demo).toBe(false);
  });

  it("lecture sans logo : pas d'adresse d'image", async () => {
    const calls = stubFetch(ok({ branding: { ...base, hasLogo: false, updatedAt: null } }));
    const state = await createRemoteBrandingApi().getBranding();
    expect(calls).toEqual([{ url: "/api/seo/branding", method: "GET", body: undefined }]);
    expect(state.logoSrc).toBeNull();
    expect(state.branding.name).toBe("Alliance");
  });

  it("lecture avec logo : adresse de l'image datée pour le cache", async () => {
    stubFetch(ok({ branding: { ...base, hasLogo: true, logoMime: "image/png", updatedAt: "2026-10-01T10:00:00.000Z" } }));
    const state = await createRemoteBrandingApi().getBranding();
    expect(state.logoSrc).toBe(`/api/seo/branding/logo?v=${encodeURIComponent("2026-10-01T10:00:00.000Z")}`);
  });

  it("enregistrement : PUT du réglage, puis adresse du logo mise à jour", async () => {
    const update = { name: "Alliance", primaryColor: "#112233", accentColor: "#445566", logo: { mime: "image/png" as const, data: "AAAA" } };
    const calls = stubFetch(ok({ branding: { ...base, hasLogo: true, logoMime: "image/png", updatedAt: "2026-10-02T00:00:00.000Z" } }));
    const state = await createRemoteBrandingApi().saveBranding(update);
    expect(calls).toEqual([{ url: "/api/seo/branding", method: "PUT", body: update }]);
    expect(state.logoSrc).toContain("/api/seo/branding/logo?v=2026-10-02");
  });

  it("erreur du serveur : message conservé", async () => {
    stubFetch(ok({ error: "L'image dépasse 300 Ko." }, 400));
    await expect(createRemoteBrandingApi().saveBranding({} as never)).rejects.toMatchObject({ status: 400, message: "L'image dépasse 300 Ko." });
  });
});
