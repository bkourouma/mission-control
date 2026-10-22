import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AiError } from "@/lib/seo/ai/errors";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import type { PageSuggestion, WritingDocumentDto } from "@/lib/seo/writing/types";

/** Route POST /api/seo/[siteId]/redaction/optimiser contre une VRAIE base SQLite temporaire, un client IA et une lecture de page simulés. */

const ai = vi.hoisted(() => ({
  getAiState: vi.fn(),
  aiStream: vi.fn(),
  aiComplete: vi.fn(),
}));
vi.mock("@/lib/seo/ai/client", () => ai);

const reader = vi.hoisted(() => ({ readSitePage: vi.fn() }));
vi.mock("@/lib/seo/writing/page-reader", () => reader);

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let docRoute: typeof import("../documents/[docId]/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-optimiser-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
  docRoute = await import("../documents/[docId]/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.seoWritingProfile.deleteMany();
  await db.prisma.site.deleteMany();
  ai.getAiState.mockReset().mockReturnValue({ configured: true, model: "m", message: null });
  ai.aiStream.mockReset();
  ai.aiComplete.mockReset();
  reader.readSitePage.mockReset();
});

const PAGE: ReadPage = {
  url: "https://exemple.com/plomberie",
  finalUrl: "https://exemple.com/plomberie",
  title: "Plomberie à Lyon",
  metaDescription: "Votre plombier à Lyon.",
  h1: "Plombier à Lyon",
  lang: "fr",
  headings: [{ level: 2, text: "Nos services" }],
  text: "Plombier à Lyon\nBienvenue chez votre plombier.\nNos services\nNous réparons tout.",
  wordCount: 10,
  imagesCount: 1,
  readAt: "2026-10-22T10:00:00.000Z",
};

function mockPage(page: ReadPage = PAGE) {
  reader.readSitePage.mockResolvedValue(page);
}

function mockSuggestions() {
  ai.aiComplete.mockResolvedValue({
    data: {
      suggestions: [
        { kind: "title", target: "Plomberie à Lyon", proposal: "Plombier à Lyon : dépannage rapide 7j/7", reason: "Allonger le titre." },
        { kind: "description", target: "", proposal: "Votre plombier à Lyon intervient vite chez vous.", reason: "Meta trop courte." },
      ],
    },
    usage: { inputTokens: 300, outputTokens: 100, cachedTokens: 0, costUsd: 0.004, costSource: "reported" },
    model: "modele-test",
    truncated: false,
  });
}

const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const call = (siteId: string, body?: unknown) =>
  route.POST(
    new NextRequest(`http://localhost/api/seo/${siteId}/redaction/optimiser`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ siteId }) } as unknown as Parameters<typeof route.POST>[1],
  );
const readJson = async <T>(res: Response) => (await res.json()) as T;
const getDoc = (siteId: string, docId: string) =>
  docRoute.GET(new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}`), {
    params: Promise.resolve({ siteId, docId }),
  } as unknown as Parameters<typeof docRoute.GET>[1]);

interface Body {
  document: WritingDocumentDto;
  scores: unknown;
  suggestions: PageSuggestion[];
  costUsd: number;
}

describe("POST /api/seo/[siteId]/redaction/optimiser", () => {
  it("201 : crée le document « page optimisée » et renvoie les corrections", async () => {
    const site = await mkSite("exemple.com", { country: "FR", language: "fr" });
    mockPage();
    mockSuggestions();
    const res = await call(site.id, { url: "https://exemple.com/plomberie" });
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await readJson<Body>(res);
    expect(body.document).toMatchObject({
      type: "OPTIMIZED_PAGE",
      status: "DRAFT",
      siteId: site.id,
      siteDomain: "exemple.com",
      keyword: "Plombier à Lyon",
      title: "Plomberie à Lyon",
      sourceUrl: "https://exemple.com/plomberie",
      languageCode: "fr",
    });
    expect(body.document.locationCode).toEqual(expect.any(Number));
    expect(body.document.content).toContain("<h2>Plombier à Lyon</h2>");
    expect(body.document.content).toContain("<p>Nous réparons tout.</p>");
    expect(body.scores).toMatchObject({ seo: { score: expect.any(Number) }, content: { score: expect.any(Number) }, readability: { index: expect.any(Number) } });
    expect(body.suggestions.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(body.costUsd).toBe(0.004);
    expect(reader.readSitePage).toHaveBeenCalledWith("https://exemple.com/plomberie", "exemple.com", {});
    expect(ai.aiComplete).toHaveBeenCalledTimes(1);
    expect(ai.aiComplete.mock.calls[0][0]).toMatchObject({ usage: "optimize", siteId: site.id });
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
  });

  it("utilise le mot-clé fourni et la fiche du site", async () => {
    const site = await mkSite();
    await db.prisma.seoWritingProfile.create({ data: { siteId: site.id, activity: "Plomberie artisanale", audience: "", tone: 3, avoidWords: "[]", instructions: "" } });
    mockPage();
    mockSuggestions();
    const res = await call(site.id, { url: "https://exemple.com/plomberie", keyword: "plombier lyon" });
    expect(res.status).toBe(201);
    expect((await readJson<Body>(res)).document.keyword).toBe("plombier lyon");
    const system = (ai.aiComplete.mock.calls[0][0].system as { text: string }[]).map((b) => b.text).join("\n");
    expect(system).toContain("Plomberie artisanale");
  });

  it("URL hors domaine : 400 avant toute lecture, sans document ni appel IA", async () => {
    const site = await mkSite();
    const res = await call(site.id, { url: "https://autre.com/page" });
    expect(res.status).toBe(400);
    expect((await readJson<{ error: string }>(res)).error).toContain("domaine du site");
    expect(reader.readSitePage).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
    expect(await db.prisma.seoWritingDocument.count()).toBe(0);
  });

  it("URL hors domaine sans clé IA : 400 avec le message du domaine, pas 503", async () => {
    const site = await mkSite();
    ai.getAiState.mockReturnValue({ configured: false, model: "m", message: "IA non configurée." });
    const res = await call(site.id, { url: "https://autre.com/page" });
    expect(res.status).toBe(400);
    expect((await readJson<{ error: string }>(res)).error).toContain("domaine du site");
    expect(reader.readSitePage).not.toHaveBeenCalled();
  });

  it("URL du site sans clé IA : 503 comme avant", async () => {
    const site = await mkSite();
    ai.getAiState.mockReturnValue({ configured: false, model: "m", message: "IA non configurée." });
    const res = await call(site.id, { url: "https://exemple.com/plomberie" });
    expect(res.status).toBe(503);
  });

  it("URL du site avec www : acceptée par le contrôle de domaine", async () => {
    const site = await mkSite();
    mockPage();
    mockSuggestions();
    const res = await call(site.id, { url: "https://www.exemple.com/plomberie" });
    expect(res.status).toBe(201);
  });

  it("URL non http, absente ou corps invalide : 400 sans lecture", async () => {
    const site = await mkSite();
    for (const body of [{ url: "ftp://exemple.com/x" }, { url: "javascript:alert(1)" }, {}, { url: "https://exemple.com/", keyword: "" }, "{pas du json"]) {
      expect((await call(site.id, body)).status).toBe(400);
    }
    expect(reader.readSitePage).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
  });

  it("page sans titre ni H1 et sans mot-clé fourni : 400, aucun document", async () => {
    const site = await mkSite();
    mockPage({ ...PAGE, title: "", h1: null });
    const res = await call(site.id, { url: "https://exemple.com/plomberie" });
    expect(res.status).toBe(400);
    expect(ai.aiComplete).not.toHaveBeenCalled();
    expect(await db.prisma.seoWritingDocument.count()).toBe(0);
  });

  it("site archivé : 409", async () => {
    const site = await mkSite("vieux.com", { archivedAt: new Date() });
    expect((await call(site.id, { url: "https://vieux.com/" })).status).toBe(409);
    expect(reader.readSitePage).not.toHaveBeenCalled();
    expect(await db.prisma.seoWritingDocument.count()).toBe(0);
  });

  it("IA non configurée : 503 sans lecture de page", async () => {
    const site = await mkSite();
    ai.getAiState.mockReturnValue({ configured: false, model: "m", message: "L'IA n'est pas configurée." });
    const res = await call(site.id, { url: "https://exemple.com/plomberie" });
    expect(res.status).toBe(503);
    expect(reader.readSitePage).not.toHaveBeenCalled();
    expect(ai.aiComplete).not.toHaveBeenCalled();
  });

  it("plafond atteint : 402 et aucun document créé", async () => {
    const site = await mkSite();
    mockPage();
    ai.aiComplete.mockRejectedValue(new AiError("cap_reached", "Le plafond mensuel de dépense IA est atteint."));
    const res = await call(site.id, { url: "https://exemple.com/plomberie" });
    expect(res.status).toBe(402);
    expect((await readJson<{ error: string }>(res)).error).toContain("plafond");
    expect(await db.prisma.seoWritingDocument.count()).toBe(0);
  });

  it("site inconnu : 404", async () => {
    expect((await call("inconnu", { url: "https://exemple.com/" })).status).toBe(404);
    expect(reader.readSitePage).not.toHaveBeenCalled();
  });

  it("isolation : le document créé n'est lisible que par son site", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    mockPage();
    mockSuggestions();
    const { document } = await readJson<Body>(await call(a.id, { url: "https://a.com/plomberie" }));
    expect((await getDoc(a.id, document.id)).status).toBe(200);
    expect((await getDoc(b.id, document.id)).status).toBe(404);
  });
});
