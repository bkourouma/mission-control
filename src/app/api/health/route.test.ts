import { describe, expect, it, vi } from "vitest";
import { GET } from "./route";

vi.mock("@/lib/db", () => {
  return {
    prisma: {
      $queryRaw: vi.fn().mockResolvedValue([{ 1: 1 }]),
      systemHeartbeat: {
        findFirst: vi.fn().mockResolvedValue({
          receivedAt: new Date(),
          status: "ONLINE",
        }),
      },
    },
  };
});

describe("GET /api/health", () => {
  it("retourne 200 OK quand la base et le worker sont en ligne", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("OK");
    expect(data.database).toBe("CONNECTED");
    expect(data.worker.status).toBe("ONLINE");
    expect(data.version).toBeDefined();
  });
});
