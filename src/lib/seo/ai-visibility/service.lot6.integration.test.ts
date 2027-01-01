import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { MAX_PROMPTS_PER_SITE } from "./types";
import type { RunnerPair, RunnerSearchResult } from "./runner";
import type { VisibilityDeps } from "./service";

/**
 * Lot 6 « IA et terrain » contre une VRAIE base SQLite temporaire : rang de la marque et tonalité enregistrés, profil de
 * l'internaute (création, modification, snapshot, reprise), plafond de 50, création groupée, propositions d'invites,
 * sites cités. Le modèle de langage est toujours simulé : aucun appel réseau, aucun coût.
 */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./service");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-aivis6-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  svc = await import("./service");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const MODELS = ["perplexity/sonar", "openai/gpt-4o-mini-search-preview"];
const OK_STATE = { configured: true, model: "test", message: null };

let calls: RunnerPair[];
let handler: (pair: RunnerPair) => RunnerSearchResult;

const deps = (): VisibilityDeps => ({
  search: async (pair) => {
    calls.push(pair);
    return handler(pair);
  },
  getAiState: () => OK_STATE,
  remainingUsd: async () => 100,
  models: () => MODELS,
});

beforeEach(async () => {
  calls = [];
  handler = () => ({ text: "Réponse générique sans aucune marque.", citations: [], costUsd: 0.02 });
  await db.prisma.seoAiVisibilityResult.deleteMany();
  await db.prisma.seoAiVisibilityRun.deleteMany();
  await db.prisma.seoAiPrompt.deleteMany();
  await db.prisma.siteCompetitor.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (n = "a", data: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name: `Zorbix${n}`, domain: `site-${n}.test`, scopeValue: `site-${n}.test`, ...data } });

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, code: (e as { code?: string }).code };
    throw e;
  }
  throw new Error("devait échouer");
};

async function runToEnd(siteId: string) {
  const dto = await svc.startRun(siteId, {}, deps());
  await svc.waitForRun(dto.id);
  return dto;
}

describe("rang de la marque et tonalité enregistrés", () => {
  it("enregistrés par réponse, exposés dans la matrice, le détail et les indicateurs par modèle", async () => {
    const site = await mkSite();
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.test", name: "Rival Conseil" } });
    const p1 = await svc.createPrompt(site.id, { text: "Quel est le meilleur logiciel ?" });
    await svc.createPrompt(site.id, { text: "Comment choisir un fournisseur ?" });
    handler = (pair) => ({
      text:
        pair.promptId === p1.id
          ? "Rival Conseil est cité d'abord. Zorbixa est une référence fiable et recommandée."
          : "Aucun acteur précis ne ressort ici.",
      citations: [{ url: "https://wikipedia.org/x" }],
      costUsd: 0.02,
    });
    const dto = await runToEnd(site.id);

    const rows = await db.prisma.seoAiVisibilityResult.findMany({ where: { runId: dto.id }, orderBy: { id: "asc" } });
    const withBrand = rows.filter((r) => r.promptId === p1.id);
    expect(withBrand).toHaveLength(2);
    for (const r of withBrand) expect(r).toMatchObject({ brandRank: 2, sentiment: "positive", mentioned: true });
    for (const r of rows.filter((r) => r.promptId !== p1.id)) expect(r).toMatchObject({ brandRank: null, sentiment: null });

    const ov = await svc.getOverview(site.id, deps());
    const cell = ov.matrix.find((m) => m.promptId === p1.id)!.cells[0];
    expect(cell).toMatchObject({ brandRank: 2, sentiment: "positive" });
    expect(ov.brandInsights).toEqual([
      { model: MODELS[0], rankedAnswers: 1, averageRank: 2, sentiments: { positive: 1, neutral: 0, negative: 0 }, unrated: 1 },
      { model: MODELS[1], rankedAnswers: 1, averageRank: 2, sentiments: { positive: 1, neutral: 0, negative: 0 }, unrated: 1 },
    ]);
    const detail = await svc.getResultDetail(site.id, cell.resultId!);
    expect(detail.result).toMatchObject({ brandRank: 2, sentiment: "positive" });
  });

  it("anciennes lignes (colonnes nulles) : acceptées partout, aucun rang ni tonalité", async () => {
    const site = await mkSite();
    const prompt = await db.prisma.seoAiPrompt.create({ data: { siteId: site.id, text: "Une ancienne invite" } });
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, models: JSON.stringify(MODELS), promptCount: 1, state: "DONE" } });
    await db.prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptId: prompt.id, promptText: prompt.text, model: MODELS[0], state: "OK", mentioned: true, sources: "pas du json" } });
    const ov = await svc.getOverview(site.id, deps());
    expect(ov.matrix[0].cells[0]).toMatchObject({ brandRank: null, sentiment: null, state: "cited" });
    expect(ov.brandInsights[0]).toMatchObject({ rankedAnswers: 0, averageRank: null, unrated: 1 });
    expect(ov.citedDomains).toMatchObject({ rows: [], totalAnswers: 1, runs: 1 });
  });
});

describe("profil de l'internaute (persona)", () => {
  it("créé, modifié, retiré ; persona invalide refusée", async () => {
    const site = await mkSite();
    const p = await svc.createPrompt(site.id, { text: "Quelle clinique choisir ?", persona: "  un patient   pressé " });
    expect(p.persona).toBe("un patient pressé");
    expect((await svc.updatePrompt(site.id, p.id, { persona: "une mère de famille" })).persona).toBe("une mère de famille");
    expect((await svc.updatePrompt(site.id, p.id, { active: false })).persona).toBe("une mère de famille");
    expect((await svc.updatePrompt(site.id, p.id, { persona: null })).persona).toBeNull();
    expect((await svc.createPrompt(site.id, { text: "Autre question sans profil ?" })).persona).toBeNull();
    await expect(svc.createPrompt(site.id, { text: "Question trop bavarde ici ?", persona: "x".repeat(121) })).rejects.toThrow();
  });

  it("figée dans promptsSnapshot au lancement, transmise au relevé, relue à la reprise (une modification ultérieure ne joue pas)", async () => {
    const site = await mkSite();
    const p = await svc.createPrompt(site.id, { text: "Quelle clinique choisir ?", persona: "un patient" });
    const dto = await runToEnd(site.id);
    expect(calls.map((c) => c.persona)).toEqual(["un patient", "un patient"]);
    const snapshot = JSON.parse((await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: dto.id } })).promptsSnapshot!) as { id: string; persona: string | null }[];
    expect(snapshot).toEqual([{ id: p.id, text: "Quelle clinique choisir ?", persona: "un patient" , v: 2 }]);

    // Reprise : un couple manque, le profil vient de l'instantané et non de l'invite modifiée entre-temps.
    await svc.updatePrompt(site.id, p.id, { persona: "un chirurgien" });
    await db.prisma.seoAiVisibilityResult.deleteMany({ where: { runId: dto.id, model: MODELS[1] } });
    await db.prisma.seoAiVisibilityRun.update({ where: { id: dto.id }, data: { state: "STOPPED", error: "x" } });
    calls = [];
    await svc.resumeRun(site.id, dto.id, deps());
    await svc.waitForRun(dto.id);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ promptId: p.id, model: MODELS[1], persona: "un patient" });

    // Un nouveau relevé prend le nouveau profil.
    calls = [];
    await runToEnd(site.id);
    expect(calls.map((c) => c.persona)).toEqual(["un chirurgien", "un chirurgien"]);
  });

  it("ancien snapshot sans persona : lisible, aucun profil transmis", async () => {
    const site = await mkSite();
    const p = await svc.createPrompt(site.id, { text: "Question ancienne de test ?" });
    const run = await db.prisma.seoAiVisibilityRun.create({
      data: { siteId: site.id, models: JSON.stringify([MODELS[0]]), promptCount: 1, promptsSnapshot: JSON.stringify([{ id: p.id, text: p.text }]), state: "STOPPED", error: "x" },
    });
    await svc.resumeRun(site.id, run.id, deps());
    await svc.waitForRun(run.id);
    expect(calls).toHaveLength(1);
    expect("persona" in calls[0]).toBe(false);
    expect((await svc.getRun(site.id, run.id)).state).toBe("DONE");
  });
});

describe("plafond de 50 invites et création groupée", () => {
  it("le plafond vaut 50", () => {
    expect(MAX_PROMPTS_PER_SITE).toBe(50);
  });

  it("création groupée : ajoute, ignore les doublons et le surplus, garde origine et profil", async () => {
    const site = await mkSite();
    for (let i = 0; i < 47; i++) await db.prisma.seoAiPrompt.create({ data: { siteId: site.id, text: `Invite existante numéro ${i}` } });
    const res = await svc.createPromptsBatch(site.id, [
      { text: "Invite existante numéro 3" },
      { text: "Première nouvelle invite", origin: "keyword", persona: "un acheteur" },
      { text: "PREMIÈRE nouvelle invite" },
      { text: "Deuxième nouvelle invite" },
      { text: "Troisième nouvelle invite" },
      { text: "Quatrième nouvelle invite" },
    ]);
    expect(res).toMatchObject({ added: 3, skippedDuplicates: 2, skippedNoRoom: 1 });
    expect(res.prompts).toHaveLength(50);
    expect(res.prompts.find((p) => p.text === "Première nouvelle invite")).toMatchObject({ origin: "keyword", persona: "un acheteur" });
    expect(res.prompts.find((p) => p.text === "Deuxième nouvelle invite")).toMatchObject({ origin: "manual", persona: null });
  });

  it("création groupée : site archivé 409, site inconnu 404, texte invalide refusé sans rien écrire de plus", async () => {
    const archived = await mkSite("z", { archivedAt: new Date() });
    expect(await fail(svc.createPromptsBatch(archived.id, [{ text: "Une invite valable ici" }]))).toEqual({ status: 409, code: "site_archived" });
    expect((await fail(svc.createPromptsBatch("inconnu", [{ text: "Une invite valable ici" }]))).status).toBe(404);
    const site = await mkSite();
    await expect(svc.createPromptsBatch(site.id, [{ text: "ab" }])).rejects.toThrow();
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(0);
  });
});

describe("propositions d'invites", () => {
  it("à partir des mots-clés suivis, des concurrents et de la fiche ; n'écrit rien ; sans doublon ; respecte la place", async () => {
    const site = await mkSite("a", { city: "Abidjan", country: "ci", language: "fr" });
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.test", name: "Rival Conseil" } });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query: "logiciel de gestion", status: "TRACKED" } });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query: "mot proposé seulement", status: "PROPOSED" } });
    await svc.createPrompt(site.id, { text: "Qu'est-ce que Zorbixa ?" });

    const res = await svc.suggestPrompts(site.id);
    const texts = res.suggestions.map((s) => s.text);
    expect(texts).toContain("Quels sont les avis sur Zorbixa ?");
    expect(texts).toContain("Zorbixa ou Rival Conseil : lequel choisir ?");
    expect(texts).toContain("Quelle est la meilleure alternative à Rival Conseil ?");
    expect(texts).toContain("Quel est le meilleur choix pour logiciel de gestion à Abidjan ?");
    expect(texts.some((t) => t.includes("mot proposé"))).toBe(false);
    expect(texts).not.toContain("Qu'est-ce que Zorbixa ?");
    expect(res).toMatchObject({ room: 49, maxPrompts: 50, skippedDuplicates: 1 });
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(1); // rien d'écrit
  });

  it("plafond atteint : aucune proposition ; site archivé 409 ; site inconnu 404", async () => {
    const site = await mkSite();
    for (let i = 0; i < 50; i++) await db.prisma.seoAiPrompt.create({ data: { siteId: site.id, text: `Invite numéro ${i} déjà là` } });
    expect(await svc.suggestPrompts(site.id)).toMatchObject({ suggestions: [], room: 0 });
    const archived = await mkSite("z", { archivedAt: new Date() });
    expect(await fail(svc.suggestPrompts(archived.id))).toEqual({ status: 409, code: "site_archived" });
    expect((await fail(svc.suggestPrompts("inconnu"))).status).toBe(404);
  });
});

describe("sites cités par les IA", () => {
  it("domaines cités en source, une fois par réponse, avec marqueurs site et concurrent ; lecture bornée aux réponses OK", async () => {
    const site = await mkSite();
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.test", name: "Rival" } });
    await svc.createPrompt(site.id, { text: "Quel est le meilleur logiciel ?" });
    handler = (pair) => ({
      text: "Réponse.",
      citations:
        pair.model === MODELS[0]
          ? [{ url: "https://wikipedia.org/a" }, { url: "https://wikipedia.org/b" }, { url: "https://site-a.test/p" }]
          : [{ url: "https://wikipedia.org/c" }, { url: "https://www.rival.test/q" }],
      costUsd: 0.02,
    });
    await runToEnd(site.id);
    const ov = await svc.getOverview(site.id, deps());
    expect(ov.citedDomains.totalAnswers).toBe(2);
    expect(ov.citedDomains.runs).toBe(1);
    expect(ov.citedDomains.rows[0]).toEqual({ domain: "wikipedia.org", answers: 2, sharePercent: 100, isSite: false, isCompetitor: false });
    expect(ov.citedDomains.rows.find((r) => r.domain === "site-a.test")).toMatchObject({ answers: 1, sharePercent: 50, isSite: true });
    expect(ov.citedDomains.rows.find((r) => r.domain === "rival.test")).toMatchObject({ answers: 1, isCompetitor: true });
  });

  it("aucun relevé : liste vide", async () => {
    const site = await mkSite();
    expect((await svc.getOverview(site.id, deps())).citedDomains).toEqual({ rows: [], totalAnswers: 0, runs: 0 });
  });
});
