import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSpeedSummary, requestMeasure } from "./speed-client";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.restoreAllMocks());

describe("requestMeasure", () => {
  it("202 : série lancée, sans corps", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(json(202, { started: true, planned: 6, alreadyMeasured: 2, forceLimit: { used: 1, max: 10, resetsOnRestart: true } }));
    const o = await requestMeasure("s1");
    expect(o).toEqual({ kind: "started", planned: 6, alreadyMeasured: 2, forceLimit: { used: 1, max: 10 } });
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("/api/seo/s1/audit/speed/mesure");
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeUndefined();
  });

  it("corps JSON avec url et force", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(202, { started: true, planned: 1, alreadyMeasured: 0, forceLimit: null }));
    await requestMeasure("s1", { url: "https://a.test/x", force: true });
    expect(JSON.parse(spy.mock.calls[0][1]?.body as string)).toEqual({ url: "https://a.test/x", force: true });
  });

  it("200 : tout est déjà mesuré", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(200, { started: false, planned: 0, alreadyMeasured: 4, message: "Déjà fait.", forceLimit: { used: 3, max: 10 } }));
    expect(await requestMeasure("s1", { url: "u" })).toEqual({ kind: "nothing", message: "Déjà fait.", alreadyMeasured: 4, forceLimit: { used: 3, max: 10 } });
  });

  it("409 : déjà en cours", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(409, { error: "Une mesure est déjà en cours." }));
    expect(await requestMeasure("s1")).toEqual({ kind: "running", message: "Une mesure est déjà en cours." });
  });

  it("429 : limite atteinte", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(429, { error: "Limite atteinte." }));
    expect(await requestMeasure("s1", { url: "u", force: true })).toEqual({ kind: "limit", message: "Limite atteinte." });
  });

  it("500 : message du serveur", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(500, { error: "Erreur interne." }));
    expect(await requestMeasure("s1")).toEqual({ kind: "error", message: "Erreur interne." });
  });

  it("réseau coupé : ne lève pas, aucun secret journalisé", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("fetch failed key=SECRET123"));
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    const o = await requestMeasure("s1");
    expect(o.kind).toBe("error");
    expect(JSON.stringify(o)).not.toContain("SECRET123");
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
});

describe("fetchSpeedSummary", () => {
  it("lit la synthèse en GET", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(json(200, { siteId: "s1", running: true }));
    const s = await fetchSpeedSummary("s1");
    expect(s.running).toBe(true);
    expect(spy.mock.calls[0][0]).toBe("/api/seo/s1/audit/speed");
  });
});
