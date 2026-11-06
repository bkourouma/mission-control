import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { newClaims, sessionSecret, signSession } from "@/lib/session";
import { GET } from "./route";

const mockQueryRaw = vi.fn();
const mockFindFirst = vi.fn();

vi.mock("@/lib/db", () => {
  return {
    prisma: {
      get $queryRaw() {
        return mockQueryRaw;
      },
      systemHeartbeat: {
        get findFirst() {
          return mockFindFirst;
        },
      },
    },
  };
});

const reqWith = (headers: Record<string, string> = {}, cookies: Record<string, string> = {}) => {
  const req = new NextRequest("http://127.0.0.1:3000/api/health", { headers });
  for (const [k, v] of Object.entries(cookies)) {
    req.cookies.set(k, v);
  }
  return req;
};

describe("GET /api/health", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GIT_COMMIT_SHA = "abc1234def";
    process.env.npm_package_version = "0.1.0";
    process.env.AGENT_TOKEN = "secret-agent-token";
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    delete process.env.DASHBOARD_PASSWORD;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("nominal sans mot de passe (mode local / test) : retourne 200 OK avec le commitSha, base CONNECTED et worker ONLINE", async () => {
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({
      receivedAt: new Date(),
      status: "ONLINE",
    });

    const res = await GET(reqWith());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("OK");
    expect(data.commitSha).toBe("abc1234def");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("ONLINE");
    expect(data.worker.lastHeartbeatAt).toBeDefined();
  });

  it("sécurité en production sans mot de passe configuré : retourne 503 accès refusé", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.DASHBOARD_PASSWORD;

    const res = await GET(reqWith());
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toContain("DASHBOARD_PASSWORD");
  });

  it("sécurité en production sans mot de passe : un Bearer token interne valide est accepté (200 OK)", async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.DASHBOARD_PASSWORD;
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({ receivedAt: new Date(), status: "ONLINE" });

    const res = await GET(reqWith({ authorization: "Bearer secret-agent-token" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("OK");
  });

  it("avec DASHBOARD_PASSWORD : sans token ni session, retourne 401 Non authentifié", async () => {
    process.env.DASHBOARD_PASSWORD = "test-dashboard-password";
    const res = await GET(reqWith());
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toContain("Non authentifié");
  });

  it("sécurité MFA : une session avec MFA non complétée (mfa=false) retourne 401", async () => {
    process.env.DASHBOARD_PASSWORD = "test-dashboard-password";
    const secret = sessionSecret()!;
    const mfaPendingSession = signSession(newClaims(false), secret);

    const res = await GET(reqWith({}, { mc_session: mfaPendingSession }));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toContain("MFA");
  });

  it("avec DASHBOARD_PASSWORD : un mauvais token renvoie 401", async () => {
    process.env.DASHBOARD_PASSWORD = "test-dashboard-password";
    const res = await GET(reqWith({ authorization: "Bearer mauvais-token" }));
    expect(res.status).toBe(401);
  });

  it("avec DASHBOARD_PASSWORD : avec Authorization: Bearer <AGENT_TOKEN>, retourne 200 OK", async () => {
    process.env.DASHBOARD_PASSWORD = "test-dashboard-password";
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({ receivedAt: new Date(), status: "ONLINE" });

    const res = await GET(reqWith({ authorization: "Bearer secret-agent-token" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("OK");
    expect(data.commitSha).toBe("abc1234def");
  });

  it("avec DASHBOARD_PASSWORD : avec en-tête x-health-token valide, retourne 200 OK", async () => {
    process.env.DASHBOARD_PASSWORD = "test-dashboard-password";
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({ receivedAt: new Date(), status: "ONLINE" });

    const res = await GET(reqWith({ "x-health-token": "secret-agent-token" }));
    expect(res.status).toBe(200);
  });

  it("avec DASHBOARD_PASSWORD : avec cookie de session valide et MFA validé (mfa=true), retourne 200 OK", async () => {
    process.env.DASHBOARD_PASSWORD = "test-dashboard-password";
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({ receivedAt: new Date(), status: "ONLINE" });

    const secret = sessionSecret()!;
    const validSession = signSession(newClaims(true), secret);
    const res = await GET(reqWith({}, { mc_session: validSession }));
    expect(res.status).toBe(200);
  });

  it("dégradé : retourne 200 DEGRADED quand le worker a un battement ancien (> 5 min)", async () => {
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({
      receivedAt: new Date(Date.now() - 10 * 60 * 1000), // il y a 10 minutes
      status: "ONLINE",
    });

    const res = await GET(reqWith());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("DEGRADED");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("STALE");
  });

  it("dégradé : retourne 200 DEGRADED quand aucun battement worker n'existe", async () => {
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue(null);

    const res = await GET(reqWith());
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("DEGRADED");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("ABSENT");
  });

  it("critique : retourne 503 UNHEALTHY quand la base est inaccessible", async () => {
    mockQueryRaw.mockRejectedValue(new Error("Connection refused"));

    const res = await GET(reqWith());
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.status).toBe("UNHEALTHY");
    expect(data.database).toBe("DISCONNECTED");
  });
});
