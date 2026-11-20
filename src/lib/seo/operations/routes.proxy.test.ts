import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import {
  newClaims,
  SESSION_COOKIE,
  sessionSecret,
  signSession,
} from "@/lib/session";

const env = {
  DASHBOARD_PASSWORD: "test-operations-password",
  ENCRYPTION_KEY: "test-operations-key",
};
const cookie = (mfa: boolean) =>
  SESSION_COOKIE + "=" + signSession(newClaims(mfa), sessionSecret(env)!);
const paths = [
  "/api/seo/sites/site/operations",
  "/api/seo/sites/site/operations/publications",
];
beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", env.DASHBOARD_PASSWORD);
  vi.stubEnv("ENCRYPTION_KEY", env.ENCRYPTION_KEY);
});
afterEach(() => vi.unstubAllEnvs());
describe("protection des commandes d'opérations SEO", () => {
  it.each(paths)("exige une session MFA pour lire et écrire %s", (path) => {
    for (const method of ["GET", "POST"]) {
      const unauthenticated: HeadersInit[] = [
        {},
        { cookie: cookie(false) },
        { authorization: "Bearer test-agent-token" },
      ];
      for (const headers of unauthenticated) {
        expect(
          proxy(
            new NextRequest("https://dashboard.example" + path, {
              method,
              headers,
            }),
          ).status,
        ).toBe(401);
      }
      const response = proxy(
        new NextRequest("https://dashboard.example" + path, {
          method,
          headers: {
            cookie: cookie(true),
            origin: "https://dashboard.example",
            host: "dashboard.example",
          },
        }),
      );
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
  });
  it.each(paths)(
    "refuse une écriture cross-origin avec session complète %s",
    (path) => {
      expect(
        proxy(
          new NextRequest("https://dashboard.example" + path, {
            method: "POST",
            headers: {
              cookie: cookie(true),
              origin: "https://evil.example",
              host: "dashboard.example",
            },
          }),
        ).status,
      ).toBe(403);
    },
  );
});
