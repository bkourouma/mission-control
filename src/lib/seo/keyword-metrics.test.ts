import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { refreshKeywordMetrics } from "@/lib/seo/keyword-metrics";

/** Cas sans base : client absent, rien à faire. Le reste est dans keyword-metrics.integration.test.ts. */

function fakePrisma(keywords: unknown[]) {
  const findMetrics = vi.fn(async () => []);
  const prisma = {
    seoKeyword: { findMany: vi.fn(async () => keywords) },
    seoKeywordMetric: { findMany: findMetrics },
    dataForSeoSpend: { aggregate: vi.fn(async () => ({ _sum: { costUsd: 0 } })) },
  };
  return prisma as unknown as PrismaClient;
}

describe("refreshKeywordMetrics (sans base)", () => {
  it("sans client : not_configured, requêtes à rafraîchir comptées, aucun appel", async () => {
    const prisma = fakePrisma([
      { query: "a", locationCode: null, languageCode: null, seoSite: { country: "ci", language: "fr" } },
      { query: "A ", locationCode: null, languageCode: null, seoSite: { country: "ci", language: "fr" } },
      { query: "b", locationCode: null, languageCode: null, seoSite: { country: "zz", language: "fr" } }, // lieu inconnu : ignoré
    ]);
    const r = await refreshKeywordMetrics({ client: null, prisma });
    expect(r).toEqual({ state: "not_configured", due: 1, requested: 0, updated: 0, batches: 0, capReached: false });
  });

  it("aucun mot-clé : rien à faire", async () => {
    const client = { keywords: { overview: vi.fn() } };
    const r = await refreshKeywordMetrics({ client: client as never, prisma: fakePrisma([]) });
    expect(r).toMatchObject({ state: "ok", due: 0, batches: 0 });
    expect(client.keywords.overview).not.toHaveBeenCalled();
  });
});
