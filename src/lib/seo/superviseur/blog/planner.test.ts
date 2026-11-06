import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { isBlogDueForSite, planNextBlogTopic, slugify } from "./planner";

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

describe("planner", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("slugify normalise proprement les titres avec accents", () => {
    expect(slugify("Réforme fiscale & gestion 2026 !")).toBe("reforme-fiscale-gestion-2026");
    expect(slugify("L'école numérique en Côte d'Ivoire")).toBe("l-ecole-numerique-en-cote-d-ivoire");
  });

  it("isBlogDueForSite renvoie true si aucun blog n'a encore été créé", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce(null);
    const due = await isBlogDueForSite("site-1");
    expect(due).toBe(true);
  });

  it("isBlogDueForSite renvoie false si le dernier blog date de moins de 48h", async () => {
    const now = new Date("2026-11-05T12:00:00Z");
    const recent = new Date("2026-11-04T12:00:00Z"); // 24h avant
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce({
      createdAt: recent,
    } as unknown as never);

    const due = await isBlogDueForSite("site-1", now);
    expect(due).toBe(false);
  });

  it("isBlogDueForSite renvoie true si le dernier blog date de plus de 48h", async () => {
    const now = new Date("2026-11-05T12:00:00Z");
    const old = new Date("2026-11-02T12:00:00Z"); // 72h avant
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce({
      createdAt: old,
    } as unknown as never);

    const due = await isBlogDueForSite("site-1", now);
    expect(due).toBe(true);
  });

  it("planNextBlogTopic génère un sujet de type NEWS si une actualité est disponible", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.seoRecommendation.findMany).mockResolvedValue([]);

    const mockNews = {
      title: "Nouvelle directive fiscale pour les entreprises ivoiriennes",
      link: "https://presse.ci/fiscalite",
      snippet: "La direction des impôts précise les modalités.",
      date: "05/11/2026",
      source: "Presse Éco",
    };

    const topic = await planNextBlogTopic(
      { id: "site-alliance", name: "Alliance Consultants", domain: "allianceconsultants.net" },
      {
        getNow: () => new Date("2026-11-05T12:00:00Z"),
        fetchNews: async () => mockNews,
      }
    );

    expect(topic).not.toBeNull();
    expect(topic?.type).toBe("NEWS");
    expect(topic?.title).toContain("Nouvelle directive fiscale");
    expect(topic?.targetFilePath).toBe("src/lib/blog.ts");
    expect(topic?.newsSource?.link).toBe("https://presse.ci/fiscalite");
  });

  it("planNextBlogTopic bascule sur KEYWORD pour EcoleDigitale au format MDX si aucune actualité n'est trouvée", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.seoIdea.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.seoKeyword.findMany).mockResolvedValueOnce([
      { query: "bulletin de notes numérique école privée" } as unknown as never,
    ]);

    const topic = await planNextBlogTopic(
      { id: "site-ecole", name: "EcoleDigitale", domain: "ecoledigitale.ci" },
      {
        getNow: () => new Date("2026-11-05T12:00:00Z"),
        fetchNews: async () => null, // aucune actu
      }
    );

    expect(topic).not.toBeNull();
    expect(topic?.type).toBe("KEYWORD");
    expect(topic?.targetKeyword).toBe("bulletin de notes numérique école privée");
    expect(topic?.targetFilePath).toContain("content/ressources/blog/");
    expect(topic?.targetFilePath).toContain(".mdx");
    expect(topic?.suggestedFaq.length).toBeGreaterThan(0);
  });

  it("planNextBlogTopic bloque strictement la génération de contenu pour les domaines inconnus (ex: cliniquepro.example)", async () => {
    const topic = await planNextBlogTopic(
      { id: "site-inconnu", name: "CliniquePro Faux", domain: "cliniquepro.example" },
      {
        getNow: () => new Date("2026-11-05T12:00:00Z"),
        fetchNews: async () => ({
          title: "Santé numérique",
          link: "https://example.com",
          snippet: "Actu",
          date: "05/11/2026",
          source: "Presse",
        }),
      }
    );

    // Strictement nul : aucun plan d'article ni publication pour un domaine non approuvé
    expect(topic).toBeNull();
  });
});
