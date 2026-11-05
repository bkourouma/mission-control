import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { createCollecteBlog } from "./blog";
import type { CollectContext } from "./types";

vi.mock("@/lib/db", () => ({
  prisma: {
    seoRecommendation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    seoIdea: {
      findFirst: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    seoKeyword: {
      findMany: vi.fn(),
    },
  },
}));

describe("collecteBlog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const ctx: CollectContext = {
    site: {
      id: "site-clinique",
      name: "CliniquePro",
      domain: "cliniquepro.ci",
      umamiWebsiteId: null,
      hasWordPress: false,
    },
    now: new Date("2026-11-05T12:00:00Z"),
    since: null,
  };

  it("génère une candidate de recommandation CODE avec cadence et format structuré", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.seoRecommendation.findMany).mockResolvedValue([]);
    vi.mocked(prisma.seoKeyword.findMany).mockResolvedValue([]);

    const collector = createCollecteBlog({
      fetchNews: async () => ({
        title: "Nouvelle plateforme de télédéclaration médicale",
        link: "https://sante.ci/teledecl",
        snippet: "Le ministère de la santé lance un portail pilote.",
      }),
    });

    const res = await collector(ctx);
    expect(res.source).toBe("SUPERVISOR");
    expect(res.unchanged).toBe(false);
    expect(res.candidates).toHaveLength(1);

    const c = res.candidates[0];
    expect(c.kind).toBe("CODE");
    expect(c.priority).toBe("MEDIUM");
    expect(c.title).toContain("Blog :");
    expect(c.title).toContain("Nouvelle plateforme");
    expect(c.detail).toContain("src/lib/blog.ts");
    expect(c.detail).toContain("FAQ");
  });

  it("renvoie unchanged si le dernier blog date de moins de 48h", async () => {
    const recent = new Date("2026-11-04T18:00:00Z"); // moins de 48h
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue({
      createdAt: recent,
    } as unknown as never);

    const collector = createCollecteBlog();
    const res = await collector(ctx);

    expect(res.unchanged).toBe(true);
    expect(res.candidates).toHaveLength(0);
  });
});
