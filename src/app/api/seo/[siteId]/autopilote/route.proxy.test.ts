import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

/** Les routes de l'état des lieux sont protégées par le proxy (même mécanique que src/proxy.test.ts) : 401 sans session. */

const PATHS = ["/api/seo/s1/autopilote/rapports", "/api/seo/s1/autopilote/rapports?limit=5", "/api/seo/s1/autopilote/rapports/2026-W44"];
const secret = sessionSecret({ DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" })!;
const cookie = `${SESSION_COOKIE}=${signSession(newClaims(true), secret)}`;
const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(`http://dashboard.test${path}`, { method: "GET", headers });
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
  vi.stubEnv("ENCRYPTION_KEY", "cle");
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy : état des lieux de l'autopilote", () => {
  it("répond 401 JSON sans session", async () => {
    for (const path of PATHS) {
      const res = proxy(req(path));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Non authentifié." });
    }
  });

  it("laisse passer une session complète", () => {
    for (const path of PATHS) expect(passes(proxy(req(path, { cookie })))).toBe(true);
  });
});
