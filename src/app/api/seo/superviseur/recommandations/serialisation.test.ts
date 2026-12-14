import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { toActionRunDto, toFusionDto, toRecommendationDto } from "./serialisation";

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
  it("dismissReason masqué, absent reste null", () => {
    const dto = toRecommendationDto({ ...base, dismissReason: `refusé, token=${SECRET}` } as never, new Map());
    expect(JSON.stringify(dto)).not.toContain(SECRET);
    expect(dto.dismissReason).toContain("[masqué]");
    expect(toRecommendationDto({ ...base, dismissReason: null } as never, new Map()).dismissReason).toBeNull();
    expect(toRecommendationDto({ ...base, dismissReason: "Hors sujet" } as never, new Map()).dismissReason).toBe("Hors sujet");
  });
  it("integrationBranch renvoyé tel quel, null par défaut", () => {
    expect(toRecommendationDto({ ...base, integrationBranch: "claude/seo-x" } as never, new Map()).integrationBranch).toBe("claude/seo-x");
    expect(toRecommendationDto({ ...base, integrationBranch: null } as never, new Map()).integrationBranch).toBeNull();
    expect(toRecommendationDto({ ...base } as never, new Map()).integrationBranch).toBeNull();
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

describe("toFusionDto", () => {
  it("pas de fusion : null", () => {
    expect(toFusionDto(null)).toBeNull();
  });
  it("date en ISO, login conservé", () => {
    const dto = toFusionDto({ origine: "GITHUB", libelle: "À la main, sur GitHub, par octocat", login: "octocat", le: D, commit: "abc1234" });
    expect(dto).toEqual({ origine: "GITHUB", libelle: "À la main, sur GitHub, par octocat", login: "octocat", le: "2026-10-27T10:00:00.000Z", commit: "abc1234" });
  });
  it("date inconnue : null", () => {
    expect(toFusionDto({ origine: "INCONNUE", libelle: "x", login: null, le: null, commit: null })?.le).toBeNull();
  });
  it("login masqué s'il ressemble à un secret, et borné à 60 caractères", () => {
    const dto = toFusionDto({ origine: "GITHUB", libelle: `par ${SECRET}`, login: SECRET, le: D, commit: null });
    expect(JSON.stringify(dto)).not.toContain(SECRET);
    expect(dto?.login).toBe("[masqué]");
    expect(toFusionDto({ origine: "GITHUB", libelle: "x", login: "a".repeat(100), le: D, commit: null })?.login).toHaveLength(60);
  });
});
