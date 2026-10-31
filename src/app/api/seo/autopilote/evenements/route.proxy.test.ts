import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

/** Le journal des actions est protégé par le proxy (même mécanique que src/proxy.test.ts) : 401 sans session. */

const PATH = "/api/seo/autopilote/evenements";
const secret = sessionSecret({ DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" })!;
const cookie = `${SESSION_COOKIE}=${signSession(newClaims(true), secret)}`;
const req = (headers: Record<string, string> = {}, path = PATH) => new NextRequest(`http://dashboard.test${path}`, { method: "GET", headers });
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
  vi.stubEnv("ENCRYPTION_KEY", "cle");
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy : journal des actions de l'autopilote", () => {
  it("répond 401 JSON sans session", async () => {
    for (const path of [PATH, `${PATH}?site=s1&gravite=CRITICAL`]) {
      const res = proxy(req({}, path));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Non authentifié." });
    }
  });

  it("laisse passer une session complète", () => {
    expect(passes(proxy(req({ cookie })))).toBe(true);
  });
});
