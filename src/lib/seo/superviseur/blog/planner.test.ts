import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import {
  blogRecommendationWhere,
  buildKeywordBlogTopic,
  getNextTopicType,
  isBlogDueForSite,
  listKeywordTopics,
  BLOG_ANGLES,
  planNextBlogTopic,
  selectTargetKeyword,
  slugify,
} from "./planner";
import { resolveBlogProfile } from "./site-profiles";

vi.mock("@/lib/db", () => ({
  prisma: {
    seoCapability: { findUnique: vi.fn().mockResolvedValue(null) },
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

  it("isBlogDueForSite renvoie false si un blog est déjà en statut PROPOSED, APPROVED ou IN_PROGRESS", async () => {
    const now = new Date("2026-11-05T12:00:00Z");
    const old = new Date("2026-11-01T12:00:00Z"); // plus de 48h mais toujours PROPOSED
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce({
      createdAt: old,
      status: "PROPOSED",
    } as unknown as never);

    const due = await isBlogDueForSite("site-1", now);
    expect(due).toBe(false);
    expect(prisma.seoRecommendation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          ...blogRecommendationWhere("site-1"),
          status: { notIn: ["DISMISSED", "FAILED", "ROLLED_BACK"] },
        }),
      })
    );
  });

  it("getNextTopicType alterne entre NEWS et KEYWORD grâce à sourceRef ou title même si fingerprint est un hash SHA-256", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce({
      sourceRef: "blog-news-2026-11-05",
      fingerprint: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4",
      title: "Blog : Actualité : Réforme digitale",
      rationale: "",
    } as unknown as never);
    expect(await getNextTopicType("site-1")).toBe("KEYWORD");

    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce({
      sourceRef: "blog-keyword-2026-11-05",
      fingerprint: "f6e5d4c3b2a1f6e5d4c3b2a1f6e5d4c3",
      title: "Blog : Guide pratique : Comment optimiser votre GED",
      rationale: "",
    } as unknown as never);
    expect(await getNextTopicType("site-1")).toBe("NEWS");
  });

  it("selectTargetKeyword assure la rotation des mots-clés en vérifiant title et detail des blogs précédents", async () => {
    const profile = resolveBlogProfile("allianceconsultants.net", "Alliance Consultants");
    vi.mocked(prisma.seoKeyword.findMany).mockResolvedValueOnce([
      { query: "logiciel GED archivage électronique" },
      { query: "transformation digitale entreprise Abidjan" },
    ] as unknown as never);
    vi.mocked(prisma.seoRecommendation.findMany).mockResolvedValueOnce([
      {
        title: "Blog : Guide pratique : Comment optimiser votre Logiciel GED Archivage Électronique",
        detail: "Mot-clé cible : logiciel GED archivage électronique",
      },
    ] as unknown as never);

    const kw = await selectTargetKeyword("site-alliance", profile);
    expect(kw).toBe("transformation digitale entreprise Abidjan");
  });

  it("buildKeywordBlogTopic construit un PlannedBlogTopic complet pour un mot-clé donné", () => {
    const profile = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
    const topic = buildKeywordBlogTopic(profile, "  quittance de loyer numérique  ");
    expect(topic.type).toBe("KEYWORD");
    expect(topic.targetKeyword).toBe("quittance de loyer numérique");
    expect(topic.slug).toBe("guide-quittance-de-loyer-numerique");
    expect(topic.targetFilePath).toBe("src/lib/blog.ts");
    expect(topic.suggestedFaq.length).toBeGreaterThan(0);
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
      { id: "site-immo", name: "ImmoTopia", domain: "immotopia.cloud" },
      {
        getNow: () => new Date("2026-11-05T12:00:00Z"),
        fetchNews: async () => mockNews,
        prepareTopic: async (_site, topic) => topic,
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
        prepareTopic: async (_site, topic) => topic,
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

  it("isBlogDueForSite ne laisse pas une recommandation bloquée depuis plus de 5 jours arrêter le blog", async () => {
    const now = new Date("2026-11-10T12:00:00Z");
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValueOnce({
      createdAt: new Date("2026-11-04T12:00:00Z"), // 6 jours, PR jamais fusionnée
      status: "PR_OPEN",
    } as unknown as never);
    expect(await isBlogDueForSite("site-1", now)).toBe(true);
  });

  it("buildKeywordBlogTopic donne un titre et un slug différents à chaque angle d'un même mot-clé", () => {
    const profile = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
    const topics = BLOG_ANGLES.map((_, i) => buildKeywordBlogTopic(profile, "bail habitation", i));
    expect(new Set(topics.map((t) => t.slug)).size).toBe(BLOG_ANGLES.length);
    expect(new Set(topics.map((t) => t.title)).size).toBe(BLOG_ANGLES.length);
    expect(topics[0].slug).toBe("guide-bail-habitation"); // inchangé pour les articles déjà publiés
    expect(topics[1].bodyOutline).toContain("Angle de l'article");
  });

  it("listKeywordTopics passe à l'angle suivant quand le premier angle de chaque mot-clé est déjà publié", async () => {
    const profile = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
    vi.mocked(prisma.seoKeyword.findMany).mockResolvedValueOnce([] as never);
    vi.mocked(prisma.seoRecommendation.findMany).mockResolvedValueOnce(
      profile.defaultKeywords.map((k) => ({
        title: `Blog : ${buildKeywordBlogTopic(profile, k, 0).title}`,
        detail: "",
      })) as never,
    );
    const topics = await listKeywordTopics("site-immo", profile, 3);
    expect(topics).toHaveLength(3);
    expect(topics.every((t) => t.slug.startsWith("erreurs-"))).toBe(true);
  });

  it("planNextBlogTopic essaie le sujet suivant quand le premier est refusé, jusqu'à en obtenir un", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.seoRecommendation.findMany).mockResolvedValue([]);
    vi.mocked(prisma.seoKeyword.findMany).mockResolvedValue([]);
    vi.mocked(prisma.seoIdea.findFirst).mockResolvedValue(null);
    const prepareTopic = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async (_s: unknown, topic: unknown) => topic);
    const topic = await planNextBlogTopic(
      { id: "site-immo", name: "ImmoTopia", domain: "immotopia.cloud" },
      { getNow: () => new Date("2026-11-05T12:00:00Z"), fetchNews: async () => null, prepareTopic },
    );
    expect(topic?.type).toBe("KEYWORD");
    expect(prepareTopic).toHaveBeenCalledTimes(2);
    expect(prepareTopic.mock.calls[0][4]).toEqual({ guaranteed: true });
  });

  it("planNextBlogTopic signale par un avertissement quand aucun sujet n'a pu être planifié", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue(null);
    vi.mocked(prisma.seoRecommendation.findMany).mockResolvedValue([]);
    vi.mocked(prisma.seoKeyword.findMany).mockResolvedValue([]);
    vi.mocked(prisma.seoIdea.findFirst).mockResolvedValue(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const topic = await planNextBlogTopic(
      { id: "site-immo", name: "ImmoTopia", domain: "immotopia.cloud" },
      { getNow: () => new Date("2026-11-05T12:00:00Z"), fetchNews: async () => null, prepareTopic: async () => null },
    );
    expect(topic).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Aucun article planifié pour ImmoTopia"));
    warn.mockRestore();
  });

  it("planNextBlogTopic ne planifie rien pour un site dont les articles vivent dans une base (Alliance Consultants)", async () => {
    vi.mocked(prisma.seoRecommendation.findFirst).mockResolvedValue(null);
    const prepareTopic = vi.fn();
    const topic = await planNextBlogTopic(
      { id: "site-alliance", name: "Alliance Consultants", domain: "allianceconsultants.net" },
      { getNow: () => new Date("2026-11-05T12:00:00Z"), fetchNews: async () => null, prepareTopic },
    );
    expect(topic).toBeNull();
    expect(prepareTopic).not.toHaveBeenCalled();
  });
});
