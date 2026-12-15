import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/seo/ai/client", () => ({ aiComplete: vi.fn() }));

import {
  articleProblems,
  generatedArticleSchema,
  publishApiBlogForSite,
  publishDueApiBlogs,
  resolveApiTarget,
  type ApiPublishDeps,
  type GeneratedArticle,
} from "./api-publication";
import { findBlogProfile } from "./site-profiles";

const site = { id: "s1", name: "Alliance Consultants", domain: "allianceconsultants.net" };
const TOKEN = "t".repeat(40);
const now = new Date("2026-12-16T10:00:00Z");

const paragraph = "Une organisation qui structure ses documents gagne du temps chaque semaine et réduit les erreurs de classement. ".repeat(10);
const goodBody =
  ["Introduction", "Les enjeux", "La méthode", "Les erreurs", "Conclusion"]
    .map((h) => `<h2>${h}</h2><p>${paragraph}</p>`)
    .join("") + `<p><a href="/contact">Contactez Alliance Consultants</a></p>`;

const article = (over: Partial<GeneratedArticle> = {}): GeneratedArticle => ({
  title: "Guide pratique : archivage électronique en Côte d'Ivoire",
  excerpt: "Comment organiser l'archivage électronique de votre entreprise, étape par étape, sans perdre de temps ni de documents.",
  seoTitle: "Archivage électronique : le guide pratique",
  seoDescription: "Méthode simple pour organiser l'archivage électronique de votre entreprise et retrouver vos documents rapidement.",
  bodyHtml: goodBody,
  faq: [
    { question: "Par où commencer l'archivage électronique ?", answer: "Par un inventaire des documents réellement utilisés chaque semaine." },
    { question: "Faut-il tout numériser d'un coup ?", answer: "Non, procédez par familles de documents, en commençant par les plus consultées." },
  ],
  tags: ["archivage", "GED"],
  ...over,
});

function deps(over: Partial<ApiPublishDeps> = {}): ApiPublishDeps & { fetchMock: ReturnType<typeof vi.fn>; mockComplete: ReturnType<typeof vi.fn>; record: ReturnType<typeof vi.fn> } {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === "POST"
      ? new Response(JSON.stringify({ ok: true, slug: "guide-ged", url: "https://allianceconsultants.net/blog/guide-ged" }), { status: 200 })
      : new Response(JSON.stringify({ ok: true, count: 3 }), { status: 200 }),
  );
  const complete = vi.fn(async () => ({ data: article(), usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 0.02, costSource: "computed" as const }, model: "m", truncated: false }));
  const record = vi.fn(async () => {});
  return {
    now: () => now,
    env: { ALLIANCE_BLOG_API_TOKEN: TOKEN } as unknown as NodeJS.ProcessEnv,
    fetch: fetchMock as unknown as typeof fetch,
    complete: complete as unknown as ApiPublishDeps["complete"],
    mockComplete: complete,
    allowed: async () => true,
    isDue: async () => true,
    topics: async () => [
      {
        type: "KEYWORD" as const,
        title: "Guide pratique : Comment optimiser votre GED",
        slug: "guide-ged",
        metaDescription: "Méta",
        targetKeyword: "GED",
        rationale: "r",
        bodyOutline: "## Introduction",
        suggestedFaq: [{ question: "Q ?", answer: "A" }],
        targetFilePath: "",
        codeInstruction: "",
      },
    ],
    facts: async () => [
      { kind: "FEATURE", statement: "Alliance Consultants propose une GED." },
      { kind: "FORBIDDEN", statement: "garantie de résultat" },
    ],
    record: record as unknown as ApiPublishDeps["record"],
    fetchMock,
    ...over,
  } as never;
}

describe("resolveApiTarget", () => {
  const profile = findBlogProfile("allianceconsultants.net")!;
  it("construit l'URL depuis le domaine du site, jamais depuis le jeton", () => {
    expect(resolveApiTarget(profile, "https://www.allianceconsultants.net/", { ALLIANCE_BLOG_API_TOKEN: TOKEN } as never)?.url).toBe(
      "https://www.allianceconsultants.net/api/automation/blog",
    );
  });
  it("refuse sans jeton, avec un jeton trop court ou un domaine invalide", () => {
    expect(resolveApiTarget(profile, "allianceconsultants.net", {} as never)).toBeNull();
    expect(resolveApiTarget(profile, "allianceconsultants.net", { ALLIANCE_BLOG_API_TOKEN: "court" } as never)).toBeNull();
    expect(resolveApiTarget(profile, "pas un domaine", { ALLIANCE_BLOG_API_TOKEN: TOKEN } as never)).toBeNull();
  });
  it("ne s'applique qu'aux profils en mode API", () => {
    expect(resolveApiTarget(findBlogProfile("immotopia.cloud")!, "immotopia.cloud", { ALLIANCE_BLOG_API_TOKEN: TOKEN } as never)).toBeNull();
  });
});

describe("articleProblems", () => {
  it("accepte un article complet", () => {
    expect(articleProblems(article(), "allianceconsultants.net", ["garantie de résultat"])).toEqual([]);
  });
  it("refuse un texte court, sans intertitres, avec script, lien externe, crochet ou affirmation interdite", () => {
    expect(articleProblems(article({ bodyHtml: `<h2>A</h2><p>${paragraph.slice(0, 200)}</p>` }), "allianceconsultants.net", []).join(" ")).toMatch(/trop court/);
    expect(articleProblems(article({ bodyHtml: `<p>${paragraph.repeat(5)}</p>` }), "allianceconsultants.net", []).join(" ")).toMatch(/intertitres/);
    expect(articleProblems(article({ bodyHtml: `${goodBody}<script>x()</script>` }), "allianceconsultants.net", []).join(" ")).toMatch(/interdit/);
    expect(articleProblems(article({ bodyHtml: `${goodBody}<a href="https://concurrent.com/x">x</a>` }), "allianceconsultants.net", []).join(" ")).toMatch(/Lien externe/);
    expect(articleProblems(article({ bodyHtml: `${goodBody}<p>[à insérer]</p>` }), "allianceconsultants.net", []).join(" ")).toMatch(/remplissage/);
    expect(articleProblems(article({ bodyHtml: `${goodBody}<p>Nous offrons une Garantie de résultat.</p>` }), "allianceconsultants.net", ["garantie de résultat"]).join(" ")).toMatch(/interdite/);
  });
  it("le schéma reprend les limites de l'API du site", () => {
    expect(generatedArticleSchema.safeParse(article()).success).toBe(true);
    expect(generatedArticleSchema.safeParse(article({ seoTitle: "x".repeat(61) })).success).toBe(false);
  });
});

describe("publishApiBlogForSite", () => {
  it("vérifie l'accès, rédige, envoie en PUBLISHED avec le slug du sujet et enregistre la trace", async () => {
    const d = deps();
    const r = await publishApiBlogForSite(site, d);
    expect(r).toMatchObject({ status: "published", slug: "guide-ged", costUsd: 0.02 });
    expect(d.fetchMock).toHaveBeenCalledTimes(2);
    const [, post] = d.fetchMock.mock.calls;
    const sent = JSON.parse(post[1].body);
    expect(post[1].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(sent).toMatchObject({ status: "PUBLISHED", slug: "guide-ged" });
    expect(d.record).toHaveBeenCalledTimes(1);
  });
  it("ne dépense rien d'IA quand l'accès au site est refusé", async () => {
    const d = deps({ fetch: (async () => new Response("no", { status: 401 })) as never });
    const r = await publishApiBlogForSite(site, d);
    expect(r).toMatchObject({ status: "failed" });
    expect(d.mockComplete).not.toHaveBeenCalled();
  });
  it("saute sans jeton, hors cadence, autopilote suspendu ou sans fait métier validé", async () => {
    expect(await publishApiBlogForSite(site, deps({ env: {} as never }))).toMatchObject({ status: "skipped" });
    expect(await publishApiBlogForSite(site, deps({ isDue: async () => false }))).toMatchObject({ status: "skipped" });
    expect(await publishApiBlogForSite(site, deps({ allowed: async () => false }))).toMatchObject({ status: "skipped" });
    const d = deps({ facts: async () => [{ kind: "FORBIDDEN", statement: "x" }] });
    expect(await publishApiBlogForSite(site, d)).toMatchObject({ status: "skipped" });
    expect(d.mockComplete).not.toHaveBeenCalled();
  });
  it("retente une fois avec les motifs de refus, puis n'envoie rien si l'article reste refusé", async () => {
    const bad = { data: article({ bodyHtml: "<p>court</p>".padEnd(250, " ") }), usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 0.01, costSource: "computed" as const }, model: "m", truncated: false };
    const d = deps({ complete: (async () => bad) as never });
    const r = await publishApiBlogForSite(site, d);
    expect(r).toMatchObject({ status: "failed" });
    expect(d.fetchMock).toHaveBeenCalledTimes(1); // seule la vérification d'accès
  });
  it("n'envoie qu'après une rédaction valide à la seconde tentative", async () => {
    const ok = { data: article(), usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, costUsd: 0.02, costSource: "computed" as const }, model: "m", truncated: false };
    const bad = { ...ok, data: article({ bodyHtml: "<p>court</p>".padEnd(250, " ") }) };
    const complete = vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(ok);
    const r = await publishApiBlogForSite(site, deps({ complete: complete as never }));
    expect(r).toMatchObject({ status: "published", costUsd: 0.04 });
    expect(complete.mock.calls[1][0].user).toContain("refusée pour");
  });
  it("signale un refus du site sans enregistrer de trace", async () => {
    const f = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response(JSON.stringify({ ok: false, error: "invalid" }), { status: 400 }) : new Response("{}", { status: 200 }),
    );
    const d = deps({ fetch: f as never });
    expect(await publishApiBlogForSite(site, d)).toMatchObject({ status: "failed" });
    expect(d.record).not.toHaveBeenCalled();
  });
});

describe("publishDueApiBlogs", () => {
  it("ne traite que les sites en mode API", async () => {
    const d = deps({
      listSites: async () => [site, { id: "s2", name: "ImmoTopia", domain: "immotopia.cloud" }],
    });
    const out = await publishDueApiBlogs(d);
    expect(out).toHaveLength(1);
    expect(out[0].site).toBe("Alliance Consultants");
  });
});
