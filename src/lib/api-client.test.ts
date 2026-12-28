import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api-client";

const failFetch = (error: unknown) => vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error));
const caught = () => api("/api/x").then(() => null, (e: unknown) => e as Error);

afterEach(() => vi.unstubAllGlobals());

describe("api : panne réseau", () => {
  it("message français, qui reste une TypeError", async () => {
    const raw = new TypeError("Failed to fetch");
    failFetch(raw);
    const error = await caught();
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.message).toBe("Impossible de joindre le serveur. Vérifiez votre connexion, puis réessayez.");
    expect(error?.cause).toBe(raw);
  });

  it("une annulation n'est pas convertie", async () => {
    const abort = new DOMException("Aborted", "AbortError");
    failFetch(abort);
    expect(await caught()).toBe(abort);
  });

  it("le message du serveur passe tel quel", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Nom déjà pris." }), { status: 409 })));
    const error = await caught();
    expect(error).toBeInstanceOf(ApiError);
    expect(error?.message).toBe("Nom déjà pris.");
  });
});
