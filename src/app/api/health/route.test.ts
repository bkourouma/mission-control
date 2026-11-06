import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

describe("GET /api/health", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GIT_COMMIT_SHA = "abc1234def";
    process.env.npm_package_version = "0.1.0";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("nominal : retourne 200 OK avec le commitSha, base CONNECTED et worker ONLINE", async () => {
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({
      receivedAt: new Date(),
      status: "ONLINE",
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("OK");
    expect(data.commitSha).toBe("abc1234def");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("ONLINE");
    expect(data.worker.lastHeartbeatAt).toBeDefined();
  });

  it("dégradé : retourne 200 DEGRADED quand le worker a un battement ancien (> 5 min)", async () => {
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue({
      receivedAt: new Date(Date.now() - 10 * 60 * 1000), // il y a 10 minutes
      status: "ONLINE",
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("DEGRADED");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("STALE");
  });

  it("dégradé : retourne 200 DEGRADED quand aucun battement worker n'existe", async () => {
    mockQueryRaw.mockResolvedValue([{ 1: 1 }]);
    mockFindFirst.mockResolvedValue(null);

    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("DEGRADED");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("ABSENT");
  });

  it("critique : retourne 503 UNHEALTHY quand la base est inaccessible", async () => {
    mockQueryRaw.mockRejectedValue(new Error("Connection refused"));

    const res = await GET();
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.status).toBe("UNHEALTHY");
    expect(data.database).toBe("DISCONNECTED");
  });
});
