import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { BlogCreationRefusee, createCollecteBlog, createKeywordBlogRecommendation } from "./blog";
import { GithubIndisponible } from "../github";
import type { CollectContext } from "./types";

vi.mock("@/lib/db", () => ({
  prisma: {
    site: {
      findUnique: vi.fn(),
    },
    seoRecommendation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    seoIdea: {
      findFirst: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    seoKeyword: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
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
      prepareTopic: async (site, topic) => ({...topic,editorialPlanId:"isolated-plan",editorialAction:"CREATE",targetUrl:`https://${site.domain}/blog/${topic.slug}`}),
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

  it("createKeywordBlogRecommendation crée le mot-clé s'il est absent et dépose la recommandation de blog", async () => {
    vi.mocked(prisma.site.findUnique).mockResolvedValueOnce({
      id: "site-clinique",
      name: "CliniquePro",
      domain: "cliniquepro-web.allianceconsultants.net",
      umamiWebsiteId: "umami-clinique",
      archivedAt: null,
    } as unknown as never);
    vi.mocked(prisma.seoKeyword.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.seoKeyword.create).mockResolvedValueOnce({ id: "kw-1" } as unknown as never);
    vi.mocked(prisma.seoRecommendation.findUnique).mockResolvedValueOnce(null);
    const now = new Date("2026-11-12T10:00:00Z");
    vi.mocked(prisma.seoRecommendation.create).mockImplementationOnce((async ({ data }: { data: Record<string, unknown> }) => ({
      id: "rec-blog-1",
      ...data,
      claudeRunId: null,
      prUrl: null,
      prNumber: null,
      prState: null,
      ciState: null,
      reviewState: null,
      hasConflicts: null,
      fixState: null,
      integrationState: null,
      previewUrl: null,
      integrationBranch: null,
      lastError: null,
      dismissReason: null,
      seenCount: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      decidedAt: null,
      createdAt: now,
      updatedAt: now,
    })) as unknown as never);

    const res = await createKeywordBlogRecommendation({
      siteId: "site-clinique",
      keyword: "dossier patient informatisé Abidjan",
    }, {prepareTopic: async (site, topic) => ({...topic,editorialPlanId:"isolated-manual-plan",editorialAction:"CREATE",targetUrl:`https://${site.domain}/blog/${topic.slug}`})});

    expect(prisma.seoKeyword.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          seoSiteId: "site-clinique",
          query: "dossier patient informatisé abidjan",
          status: "TRACKED",
        }),
      })
    );
    expect(res.created).toBe(true);
    expect(res.topic.targetKeyword).toBe("dossier patient informatisé Abidjan");
    expect(res.recommendation.source).toBe("SUPERVISOR");
    expect(res.recommendation.kind).toBe("CODE");
    expect(res.recommendation.pageUrl).toBe(`https://cliniquepro-web.allianceconsultants.net/blog/${res.topic.slug}`);
    expect(res.appliedResult).toBeNull();
  });

  it("createKeywordBlogRecommendation lève une erreur explicite si le site n'a pas de profil de blog configuré", async () => {
    vi.mocked(prisma.site.findUnique).mockResolvedValueOnce({
      id: "site-inconnu",
      name: "Site Inconnu",
      domain: "inconnu.example.com",
      umamiWebsiteId: null,
      archivedAt: null,
    } as unknown as never);

    await expect(
      createKeywordBlogRecommendation({
        siteId: "site-inconnu",
        keyword: "test mot clé",
      })
    ).rejects.toThrow(/profil de blog/i);
    // Refus attendu : l'API le traduit en 422 (message clair), jamais en 500.
    await expect(
      createKeywordBlogRecommendation({ siteId: "site-inconnu", keyword: "test mot clé" }),
    ).rejects.toBeInstanceOf(BlogCreationRefusee);
  });

  it("createKeywordBlogRecommendation traduit un dépôt GitHub inaccessible en refus attendu (jamais une erreur serveur)", async () => {
    vi.mocked(prisma.site.findUnique).mockResolvedValueOnce({
      id: "site-clinique",
      name: "CliniquePro",
      domain: "cliniquepro-web.allianceconsultants.net",
      umamiWebsiteId: null,
      archivedAt: null,
    } as unknown as never);
    vi.mocked(prisma.seoKeyword.findFirst).mockResolvedValueOnce(null);
    vi.mocked(prisma.seoKeyword.create).mockResolvedValueOnce({ id: "kw-2" } as unknown as never);

    await expect(
      createKeywordBlogRecommendation(
        { siteId: "site-clinique", keyword: "dossier patient" },
        { prepareTopic: async () => { throw new GithubIndisponible("Dépôt introuvable sur GitHub."); } },
      ),
    ).rejects.toThrow(/dépôt GitHub du site « CliniquePro » n'est pas accessible \(Dépôt introuvable sur GitHub\.\)/);
  });
});
