import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { toActionRunDto, toRecommendationDto } from "./serialisation";

const D = new Date("2026-10-27T10:00:00.000Z");
const SECRET = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
const base = { id: "r", siteId: "s", firstSeenAt: D, lastSeenAt: D, decidedAt: null, createdAt: D, updatedAt: D };

describe("masquage des secrets à la lecture", () => {
  it("lastError d'une recommandation", () => {
    const dto = toRecommendationDto({ ...base, lastError: `push refusé avec ${SECRET}` } as never, new Map());
    expect(dto.lastError).toBe("push refusé avec [masqué]");
    expect(JSON.stringify(dto)).not.toContain(SECRET);
  });
  it("lastError absent reste null", () => {
    expect(toRecommendationDto({ ...base, lastError: null } as never, new Map()).lastError).toBeNull();
  });
  it("journal d'une exécution", () => {
    const dto = toActionRunDto({
      id: "a",
      recommendationId: "r",
      kind: "CODE",
      status: "FAILED",
      startedAt: D,
      finishedAt: null,
      log: `Authorization: Bearer ${SECRET}\nfin`,
      costUsd: null,
    } as never);
    expect(dto.log).not.toContain(SECRET);
    expect(dto.log).toContain("[masqué]");
    expect(dto.log).toContain("fin");
  });
});
