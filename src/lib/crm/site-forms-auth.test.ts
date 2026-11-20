import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

const env = { DASHBOARD_PASSWORD: "isolated-password", ENCRYPTION_KEY: "isolated-key" };
const secret = sessionSecret(env)!;
const cookie = (mfa: boolean) => `${SESSION_COOKIE}=${signSession(newClaims(mfa), secret)}`;
const request = (path: string, method = "GET", headers: Record<string, string> = {}) => new NextRequest(`https://mc.test${path}`, { method, headers });
const passes = (response: Response) => response.headers.get("x-middleware-next") === "1";
beforeEach(() => { vi.stubEnv("DASHBOARD_PASSWORD", env.DASHBOARD_PASSWORD); vi.stubEnv("ENCRYPTION_KEY", env.ENCRYPTION_KEY); });
afterEach(() => vi.unstubAllEnvs());

describe("boîte de réception privée", () => {
  it("ne rend ni les demandes réelles ni les recettes publiques", () => {
    expect(proxy(request("/crm/demandes")).status).toBe(307);
    for (const path of ["/api/crm/site-forms", "/api/crm/site-forms?mode=test", "/api/crm/site-forms/receipt"])
      expect(proxy(request(path)).status).toBe(401);
  });
  it("exige la session MFA pour la boîte et sa modification", () => {
    expect(proxy(request("/api/crm/site-forms", "GET", { cookie: cookie(false) })).status).toBe(401);
    expect(passes(proxy(request("/crm/demandes", "GET", { cookie: cookie(true) })))).toBe(true);
    expect(passes(proxy(request("/api/crm/site-forms?mode=test", "GET", { cookie: cookie(true) })))).toBe(true);
    expect(passes(proxy(request("/api/crm/site-forms/receipt", "PATCH", { cookie: cookie(true), origin: "https://mc.test", host: "mc.test" })))).toBe(true);
  });
  it("refuse le changement d'état cross-origin même avec MFA", () => {
    expect(proxy(request("/api/crm/site-forms/receipt", "PATCH", { cookie: cookie(true), origin: "https://foreign.test", host: "mc.test" })).status).toBe(403);
  });
  it("confie l'ingestion au bearer de sa route, sans la rendre accessible à un navigateur tiers", () => {
    expect(passes(proxy(request("/api/ingest/site-forms/site-form-clinique-v1", "POST")))).toBe(true);
    expect(proxy(request("/api/ingest/site-forms/site-form-clinique-v1", "POST", { origin: "https://foreign.test", host: "mc.test" })).status).toBe(403);
  });
});
