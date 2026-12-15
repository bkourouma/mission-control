import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

/** Les routes du top 10 sont derrière la session du proxy : 401 sans session ou sans code, 403 pour une écriture d'origine étrangère. */

const env = { DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" };
const secret = sessionSecret(env)!;
const cookieFor = (mfa: boolean) => `${SESSION_COOKIE}=${signSession(newClaims(mfa), secret)}`;

const req = (path: string, init: { method?: string; cookie?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://dashboard.test${path}`, { method: init.method, headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers } });
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", env.DASHBOARD_PASSWORD);
  vi.stubEnv("ENCRYPTION_KEY", env.ENCRYPTION_KEY);
});
afterEach(() => vi.unstubAllEnvs());

const CIBLES: Array<[string, string]> = [
  ["GET", "/api/seo/s1/positions/top10?motCleId=k1"],
  ["POST", "/api/seo/s1/positions/top10"],
  ["GET", "/api/seo/s1/positions/top10-reglage"],
  ["PUT", "/api/seo/s1/positions/top10-reglage"],
];
const ECRITURES = CIBLES.filter(([m]) => m !== "GET");

describe("accès aux routes du top 10", () => {
  it.each(CIBLES)("%s %s : 401 sans session", async (method, path) => {
    const res = proxy(req(path, { method }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Non authentifié." });
  });

  it.each(CIBLES)("%s %s : 401 avec une session sans code (mfa false)", async (method, path) => {
    expect(proxy(req(path, { method, cookie: cookieFor(false) })).status).toBe(401);
  });

  it.each(ECRITURES)("%s %s : 403 pour une écriture d'origine étrangère", (method, path) => {
    const res = proxy(req(path, { method, cookie: cookieFor(true), headers: { origin: "https://evil.example" } }));
    expect(res.status).toBe(403);
  });

  it.each(CIBLES)("%s %s : passe avec une session complète", (method, path) => {
    const headers: Record<string, string> = method === "GET" ? {} : { origin: "http://dashboard.test", host: "dashboard.test" };
    expect(passes(proxy(req(path, { method, cookie: cookieFor(true), headers })))).toBe(true);
  });
});
