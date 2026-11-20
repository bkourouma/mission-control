import { NextRequest } from "next/server";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { proxy } from "@/proxy";
import {
  newClaims,
  SESSION_COOKIE,
  sessionSecret,
  signSession,
} from "@/lib/session";

const mocked = vi.hoisted(() => ({
  ingest: vi.fn(async () => ({ accepted: 1, rejected: 0, retentionDays: 30 })),
}));
vi.mock("@/lib/seo/operations/collectes-indexation", () => ({
  ingestRobotEvents: mocked.ingest,
}));
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ INGEST_TOKEN: "robot-token" }),
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { POST } from "@/app/api/ingest/seo-robots/route";

const secret = sessionSecret({
  DASHBOARD_PASSWORD: "password",
  ENCRYPTION_KEY: "key",
})!;
const cookie = (mfa: boolean) =>
  `${SESSION_COOKIE}=${signSession(newClaims(mfa), secret)}`;
beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", "password");
  vi.stubEnv("ENCRYPTION_KEY", "key");
  vi.stubEnv("INGEST_TOKEN", "robot-token");
  mocked.ingest.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

describe("operation routes through the real Next proxy", () => {
  it.each([
    "/api/seo/sites/site/operations",
    "/api/seo/sites/site/operations/publications",
    "/api/seo/site/collectes",
    "/api/seo/site/collectes/indexation",
  ])("requires MFA and rejects cross-site writes for %s", (path) => {
    expect(proxy(new NextRequest(`https://dashboard.test${path}`)).status).toBe(
      401,
    );
    expect(
      proxy(
        new NextRequest(`https://dashboard.test${path}`, {
          headers: { cookie: cookie(false) },
        }),
      ).status,
    ).toBe(401);
    const allowed = proxy(
      new NextRequest(`https://dashboard.test${path}`, {
        method: "POST",
        headers: {
          cookie: cookie(true),
          host: "dashboard.test",
          origin: "https://dashboard.test",
        },
      }),
    );
    expect(allowed.headers.get("x-middleware-next")).toBe("1");
    expect(
      proxy(
        new NextRequest(`https://dashboard.test${path}`, {
          method: "POST",
          headers: {
            cookie: cookie(true),
            host: "dashboard.test",
            origin: "https://attacker.example",
          },
        }),
      ).status,
    ).toBe(403);
  });

  it("authenticates bot ingestion with its own Bearer token before processing events", async () => {
    expect(
      (
        await POST(
          new Request("https://dashboard.test/api/ingest/seo-robots", {
            method: "POST",
            body: "{}",
          }),
        )
      ).status,
    ).toBe(401);
    expect(mocked.ingest).not.toHaveBeenCalled();
    const response = await POST(
      new Request("https://dashboard.test/api/ingest/seo-robots", {
        method: "POST",
        headers: { authorization: "Bearer robot-token" },
        body: JSON.stringify({ siteId: "site", events: [] }),
      }),
    );
    expect(response.status).toBe(200);
    expect(mocked.ingest).toHaveBeenCalledOnce();
    const oversized = await POST(
      new Request("https://dashboard.test/api/ingest/seo-robots", {
        method: "POST",
        headers: {
          authorization: "Bearer robot-token",
          "content-length": "500001",
        },
        body: "{}",
      }),
    );
    expect(oversized.status).toBe(413);
    expect(mocked.ingest).toHaveBeenCalledOnce();
    const oversizedStream = await POST(
      new Request("https://dashboard.test/api/ingest/seo-robots", {
        method: "POST",
        headers: { authorization: "Bearer robot-token" },
        body: "x".repeat(500_001),
      }),
    );
    expect(oversizedStream.status).toBe(400);
    expect(mocked.ingest).toHaveBeenCalledOnce();
  });
});
