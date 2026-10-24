import { describe, expect, it, vi } from "vitest";
import { DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import { HttpError } from "@/lib/http";
import { AiError } from "@/lib/seo/ai/errors";
import { visibilityHandler } from "./route-kit";
import { VisibilityHttpError } from "./service";

const run = (fn: () => Promise<Response>) => visibilityHandler(fn)();

describe("visibilityHandler", () => {
  it("laisse passer une réponse normale", async () => {
    const res = await run(async () => Response.json({ ok: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("transforme une VisibilityHttpError en { error, code } avec son statut, sans cache", async () => {
    const res = await run(async () => {
      throw new VisibilityHttpError(409, "Un relevé est déjà en cours pour ce site.", "run_running");
    });
    expect(res.status).toBe(409);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "Un relevé est déjà en cours pour ce site.", code: "run_running" });
  });

  it.each([
    [402, "cap_reached"],
    [503, "not_configured"],
    [409, "cost_changed"],
    [409, "site_archived"],
  ])("garde le statut %i et le code %s", async (status, code) => {
    const res = await run(async () => {
      throw new VisibilityHttpError(status, "Message.", code);
    });
    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
  });

  it("traduit une erreur du client IA en français, sans code applicatif ni secret", async () => {
    const res = await run(async () => {
      throw new AiError("rate_limited", "Trop de demandes : réessayez dans un instant.");
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Trop de demandes : réessayez dans un instant." });
  });

  it("traduit le plafond DataForSEO et une HttpError simple", async () => {
    const cap = await run(async () => {
      throw new DataForSeoCapReachedError({ spentUsd: 5, capUsd: 5, estimatedUsd: 1, month: "2026-10" });
    });
    expect(cap.status).toBe(402);
    const nf = await run(async () => {
      throw new HttpError(404, "Site introuvable.");
    });
    expect(nf.status).toBe(404);
    expect(await nf.json()).toEqual({ error: "Site introuvable." });
  });

  it("répond 500 générique sans fuite pour une erreur inconnue", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await run(async () => {
      throw new Error("sk-or-secret détail technique");
    });
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("sk-or");
  });
});
