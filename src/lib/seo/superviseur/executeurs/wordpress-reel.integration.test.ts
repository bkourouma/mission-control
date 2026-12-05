import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiTextStream } from "@/lib/seo/ai/types";
import type { FakeWordPress } from "@/lib/seo/wordpress/fake-wordpress-server";
import { emptyBrief } from "@/lib/seo/writing/types";
import type { Recommendation } from "../types";
import type { ExecContext, ExecSite } from "./types";

/**
 * Câblage réel de l'exécuteur WORDPRESS_DRAFT (dépendances par défaut) contre une VRAIE base SQLite temporaire et un faux
 * WordPress local. L'IA et le relevé des résultats de Google sont simulés : aucun appel réseau réel.
 */

const mocks = vi.hoisted(() => ({
  getAiState: vi.fn(),
  aiComplete: vi.fn(),
  aiStream: vi.fn(),
  getSerpTop10: vi.fn(),
}));

vi.mock("@/lib/seo/ai/client", () => ({ getAiState: mocks.getAiState, aiComplete: mocks.aiComplete, aiStream: mocks.aiStream, aiSearch: vi.fn() }));
vi.mock("@/lib/seo/writing/serp-top10", () => ({ getSerpTop10: mocks.getSerpTop10 }));

let dir: string;
let db: typeof import("@/lib/db");
let fake: typeof import("@/lib/seo/wordpress/fake-wordpress-server");
let wpService: typeof import("@/lib/seo/wordpress/service");
let spend: typeof import("@/lib/seo/ai/spend");
let exec: typeof import("./wordpress");
let reel: typeof import("./wordpress-reel");
let server: FakeWordPress;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-wpreel-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  // Clé de chiffrement jetable, propre à ce test (la connexion WordPress est enregistrée chiffrée).
  if (!process.env.ENCRYPTION_KEY) process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  fake = await import("@/lib/seo/wordpress/fake-wordpress-server");
  wpService = await import("@/lib/seo/wordpress/service");
  spend = await import("@/lib/seo/ai/spend");
  exec = await import("./wordpress");
  reel = await import("./wordpress-reel");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  mocks.getAiState.mockReset().mockReturnValue({ configured: true, model: "modele/test", message: null });
  mocks.aiComplete.mockReset().mockRejectedValue(new Error("appel IA inattendu"));
  mocks.aiStream.mockReset().mockImplementation(() => {
    throw new Error("appel IA inattendu");
  });
  mocks.getSerpTop10.mockReset().mockRejectedValue(new Error("relevé SERP inattendu"));
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoAiSettings.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.seoWordPressConnection.deleteMany();
  await db.prisma.site.deleteMany();
  server = await fake.startFakeWordPress({ categories: [{ id: 3, name: "Conseils", slug: "conseils" }] });
});

afterEach(async () => {
  await server.close();
});

async function setup() {
  const row = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "CI", language: "fr" } });
  await wpService.saveConnection(row.id, { siteUrl: server.baseUrl, username: "editeur", appPassword: "abcd efgh ijkl mnop", defaultCategoryId: 3 });
  const site: ExecSite = { id: row.id, name: row.name, domain: row.domain, umamiWebsiteId: null, gscProperty: null, archivedAt: null };
  const rec = { id: "rec-test", siteId: row.id, title: "SEO : Choisir son syndic", pageUrl: null, kind: "WORDPRESS_DRAFT" } as unknown as Recommendation;
  const logs: string[] = [];
  const ctx: ExecContext = { rec, site, actionRunId: "run-test", now: () => new Date(), log: async (l) => void logs.push(l) };
  return { site, ctx, logs };
}

/** Dépendances par défaut, sauf que le document créé reçoit déjà un texte (aucune génération). */
function depsWithContent(content: string) {
  const base = reel.defaultWordPressDraftDeps();
  return {
    ...base,
    async createDocument(site: ExecSite, input: Parameters<typeof base.createDocument>[1]) {
      const doc = await base.createDocument(site, input);
      await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { content } });
      return { ...doc, content };
    },
  };
}

/** Dépendances par défaut, sauf que le document créé a déjà un brief utilisable (rédaction de l'article sans nouveau brief). */
function depsWithBrief() {
  const base = reel.defaultWordPressDraftDeps();
  return {
    ...base,
    async createDocument(site: ExecSite, input: Parameters<typeof base.createDocument>[1]) {
      const doc = await base.createDocument(site, input);
      const brief = { ...emptyBrief(input.keyword), outline: [{ level: 2 as const, title: "Pourquoi choisir son syndic" }] };
      await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { brief: JSON.stringify(brief) } });
      return doc;
    },
  };
}

/** Flux simulé de l'IA : `truncated` = limite de longueur atteinte avant la fin. */
function streamOf(text: string, truncated: boolean): AiTextStream {
  return {
    async *[Symbol.asyncIterator]() {
      yield text;
    },
    async result() {
      return {
        text,
        usage: { inputTokens: 1000, outputTokens: 800, cachedTokens: 0, costUsd: 0.0123, costSource: "reported" as const },
        model: "modele/test",
        truncated,
        finishReason: truncated ? "length" : "stop",
      };
    },
  };
}

describe("WORDPRESS_DRAFT avec les dépendances par défaut", () => {
  it("envoie un brouillon (status draft), valide le document puis lui donne son wpPostId", async () => {
    const { ctx, logs } = await setup();
    const executor = exec.createWordPressDraftExecutor(depsWithContent("<p>Un texte déjà rédigé.</p><h2>Suite</h2><p>Fin.</p>"));
    await executor.check(ctx.rec, ctx.site);
    const out = await executor.run(ctx);

    expect(out.type).toBe("done");
    expect(mocks.aiComplete).not.toHaveBeenCalled();
    expect(mocks.aiStream).not.toHaveBeenCalled();
    expect(mocks.getSerpTop10).not.toHaveBeenCalled();

    const creations = server.requests.filter((r) => r.method === "POST" && /\/posts(\?|$)/.test(r.path));
    expect(creations).toHaveLength(1);
    const body = creations[0].body as Record<string, unknown>;
    expect(body.status).toBe("draft");
    expect(body.categories).toEqual([3]);
    expect(JSON.stringify(server.requests.map((r) => r.body ?? null))).not.toMatch(/"status":"(publish|future|private)"/);
    const posts = Object.values(server.state.posts);
    expect(posts).toHaveLength(1);
    expect(posts[0].status).toBe("draft");

    const doc = await db.prisma.seoWritingDocument.findFirstOrThrow();
    expect(doc.status).toBe("VALIDATED");
    expect(doc.wpPostId).toBe(posts[0].id);
    expect(doc.wpStatus).toBe("draft");
    expect(doc.wpPostUrl).toContain("/wp-admin/post.php");
    if (out.type === "done") expect(out.summary).toContain(doc.wpPostUrl as string);
    expect(logs.join("\n")).toContain("pas de nouvelle rédaction");
    expect(logs.join("\n")).not.toContain("abcd efgh");
  });

  it("plafond mensuel d'IA atteint : aucun appel IA ni SERP, repli « waiting », rien envoyé à WordPress", async () => {
    const { ctx, logs } = await setup();
    await db.prisma.seoAiSpend.create({ data: { month: spend.currentMonth(), usage: "article", model: "modele/test", costUsd: 1000, costSource: "reported" } });
    const out = await exec.createWordPressDraftExecutor().run(ctx);

    expect(out.type).toBe("waiting");
    if (out.type === "waiting") expect(out.summary).toContain("plafond mensuel");
    expect(mocks.aiComplete).not.toHaveBeenCalled();
    expect(mocks.aiStream).not.toHaveBeenCalled();
    expect(mocks.getSerpTop10).not.toHaveBeenCalled();
    expect(server.requests.filter((r) => r.method === "POST")).toHaveLength(0);
    expect(Object.keys(server.state.posts)).toHaveLength(0);

    const doc = await db.prisma.seoWritingDocument.findFirstOrThrow();
    expect(doc).toMatchObject({ status: "DRAFT", content: "", wpPostId: null });
    expect(logs.join("\n")).toContain("Repli");
  });

  it("IA non configurée : même repli, sans appel IA, SERP ni WordPress", async () => {
    const { ctx } = await setup();
    mocks.getAiState.mockReturnValue({ configured: false, model: "modele/test", message: "L'IA n'est pas configurée." });
    const out = await exec.createWordPressDraftExecutor().run(ctx);

    expect(out.type).toBe("waiting");
    if (out.type === "waiting") expect(out.summary).toContain("L'IA n'est pas configurée");
    expect(mocks.aiComplete).not.toHaveBeenCalled();
    expect(mocks.aiStream).not.toHaveBeenCalled();
    expect(mocks.getSerpTop10).not.toHaveBeenCalled();
    expect(server.requests.filter((r) => r.method === "POST")).toHaveLength(0);
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
  });

  it("article incomplet (limite de longueur atteinte) : repli avec la raison, rien d'enregistré ni d'envoyé à WordPress", async () => {
    const { ctx, logs } = await setup();
    mocks.aiStream.mockReset().mockReturnValue(streamOf("<h2>Pourquoi choisir son syndic</h2><p>Un début d'article coupé", true));
    const out = await exec.createWordPressDraftExecutor(depsWithBrief()).run(ctx);

    expect(out.type).toBe("waiting");
    if (out.type === "waiting") expect(out.summary).toContain("(la rédaction a renvoyé un article incomplet : limite de longueur atteinte)");
    expect(logs).toContain("Repli : la rédaction a renvoyé un article incomplet : limite de longueur atteinte");
    expect(mocks.aiStream).toHaveBeenCalledTimes(1);
    expect(mocks.getSerpTop10).not.toHaveBeenCalled();
    expect(server.requests.filter((r) => r.method === "POST")).toHaveLength(0);
    expect(Object.keys(server.state.posts)).toHaveLength(0);

    const doc = await db.prisma.seoWritingDocument.findFirstOrThrow();
    // Le texte coupé n'entre pas dans le document : une exécution suivante ne l'enverrait donc pas tel quel.
    expect(doc).toMatchObject({ status: "DRAFT", content: "", wpPostId: null });
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: doc.id, kind: "AI_GENERATION" } })).toBe(0);
  });

  it("article complet : enregistré, validé et envoyé en brouillon, comme avant", async () => {
    const { ctx } = await setup();
    mocks.aiStream.mockReset().mockReturnValue(streamOf("<h2>Pourquoi choisir son syndic</h2><p>Un article complet.</p>", false));
    const out = await exec.createWordPressDraftExecutor(depsWithBrief()).run(ctx);

    expect(out.type).toBe("done");
    expect(Object.values(server.state.posts)).toHaveLength(1);
    const doc = await db.prisma.seoWritingDocument.findFirstOrThrow();
    expect(doc.status).toBe("VALIDATED");
    expect(doc.content).toContain("Un article complet.");
    expect(doc.wpPostId).not.toBeNull();
  });
});
