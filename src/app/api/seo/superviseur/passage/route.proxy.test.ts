import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

/** Le passage à la demande est protégé par le proxy (même mécanique que src/proxy.test.ts) : 401 sans session, 403 CSRF. */

const PATH = "/api/seo/superviseur/passage";
const secret = sessionSecret({ DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" })!;
const cookie = `${SESSION_COOKIE}=${signSession(newClaims(true), secret)}`;
const req = (method: string, headers: Record<string, string> = {}) => new NextRequest(`http://dashboard.test${PATH}`, { method, headers });
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
  vi.stubEnv("ENCRYPTION_KEY", "cle");
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy : passage du superviseur à la demande", () => {
  it("répond 401 JSON à GET et POST sans session", async () => {
    for (const method of ["GET", "POST"]) {
      const res = proxy(req(method));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Non authentifié." });
    }
  });

  it("refuse le POST d'un autre site (403) et laisse passer une session complète de la même origine", () => {
    expect(proxy(req("POST", { cookie, origin: "https://evil.example" })).status).toBe(403);
    expect(passes(proxy(req("POST", { cookie, origin: "http://dashboard.test", host: "dashboard.test" })))).toBe(true);
    expect(passes(proxy(req("GET", { cookie })))).toBe(true);
  });
});
