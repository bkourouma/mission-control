import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Routes « Visibilité IA » contre une VRAIE base SQLite temporaire. Aucune clé OpenRouter : tout cas qui partirait vers le modèle
 * échoue avant (404, 400, 409, 503) ; `fetch` est de plus interdit pour que le moindre appel réseau fasse échouer le test.
 */

let dir: string;
let db: typeof import("@/lib/db");
let overview: typeof import("./route");
let quote: typeof import("./devis/route");
let releves: typeof import("./releves/route");
let releveOne: typeof import("./releves/[runId]/route");
let annuler: typeof import("./releves/[runId]/annuler/route");
let invites: typeof import("./invites/route");
let invitesImport: typeof import("./invites/import/route");
let invitesGenerate: typeof import("./invites/generer/route");
let invitesBatch: typeof import("./invites/lot/route");
let inviteOne: typeof import("./invites/[promptId]/route");
let reponse: typeof import("./reponses/[resultId]/route");
let exporter: typeof import("./export/route");

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  delete process.env.OPENROUTER_API_KEY;
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-visibilite-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  overview = await import("./route");
  quote = await import("./devis/route");
  releves = await import("./releves/route");
  releveOne = await import("./releves/[runId]/route");
  annuler = await import("./releves/[runId]/annuler/route");
  invites = await import("./invites/route");
  invitesImport = await import("./invites/import/route");
  invitesGenerate = await import("./invites/generer/route");
  invitesBatch = await import("./invites/lot/route");
  inviteOne = await import("./invites/[promptId]/route");
  reponse = await import("./reponses/[resultId]/route");
  exporter = await import("./export/route");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  fetchSpy.mockClear();
  await db.prisma.seoAiVisibilityResult.deleteMany();
  await db.prisma.seoAiVisibilityRun.deleteMany();
  await db.prisma.seoAiPrompt.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const BASE = "http://localhost/api/seo/x/visibilite-ia";
const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const req = (path: string, method = "GET", body?: unknown) =>
  new Request(`${BASE}${path}`, { method, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "Content-Type": "application/json" } }) });
const post = async (siteId: string, body?: unknown) => releves.POST(req("/releves", "POST", body), params({ siteId }) as never);
const addPrompt = (siteId: string, text: string) => db.prisma.seoAiPrompt.create({ data: { siteId, text } });

describe("lecture", () => {
  it("aperçu : 404 pour un site inconnu, DTO sans cache pour un site connu", async () => {
    const missing = await overview.GET(req(""), params({ siteId: "nope" }) as never);
    expect(missing.status).toBe(404);
    const site = await mkSite();
    const res = await overview.GET(req(""), params({ siteId: site.id }) as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const dto = await res.json();
    expect(dto.site).toMatchObject({ id: site.id, domain: "exemple.com", archived: false });
    expect(dto.ai.configured).toBe(false);
    expect(dto.prompts).toEqual([]);
    expect(dto.run).toBeNull();
  });

  it("devis : 404 inconnu ; sans invite, un blocage no_prompts", async () => {
    expect((await quote.GET(req("/devis"), params({ siteId: "nope" }) as never)).status).toBe(404);
    const site = await mkSite();
    const res = await quote.GET(req("/devis"), params({ siteId: site.id }) as never);
    expect(res.status).toBe(200);
    expect((await res.json()).block.code).toBe("no_prompts");
  });
});

describe("invites", () => {
  it("CRUD complet, isolé par site", async () => {
    const a = await mkSite();
    const b = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });

    const created = await invites.POST(req("/invites", "POST", { text: "  Quel est le meilleur logiciel de gestion ?  " }), params({ siteId: a.id }) as never);
    expect(created.status).toBe(201);
    const { prompt } = await created.json();
    expect(prompt.text).toBe("Quel est le meilleur logiciel de gestion ?");

    const dup = await invites.POST(req("/invites", "POST", { text: "quel est le meilleur logiciel de gestion ?" }), params({ siteId: a.id }) as never);
    expect(dup.status).toBe(409);
    expect((await dup.json()).code).toBe("duplicate_prompt");

    const list = await (await invites.GET(req("/invites"), params({ siteId: a.id }) as never)).json();
    expect(list.prompts).toHaveLength(1);
    expect((await (await invites.GET(req("/invites"), params({ siteId: b.id }) as never)).json()).prompts).toEqual([]);

    // Un autre site ne voit ni ne modifie ni ne supprime l'invite.
    expect((await inviteOne.PATCH(req("", "PATCH", { active: false }), params({ siteId: b.id, promptId: prompt.id }) as never)).status).toBe(404);
    expect((await inviteOne.DELETE(req("", "DELETE"), params({ siteId: b.id, promptId: prompt.id }) as never)).status).toBe(404);

    const patched = await inviteOne.PATCH(req("", "PATCH", { active: false }), params({ siteId: a.id, promptId: prompt.id }) as never);
    expect(patched.status).toBe(200);
    expect((await patched.json()).prompt.active).toBe(false);

    const del = await inviteOne.DELETE(req("", "DELETE"), params({ siteId: a.id, promptId: prompt.id }) as never);
    expect(await del.json()).toEqual({ deleted: true });
    expect(await db.prisma.seoAiPrompt.count()).toBe(0);
  });

  it("refuse un corps invalide (400), un site inconnu (404) et un site archivé (409 site_archived)", async () => {
    const site = await mkSite();
    expect((await invites.POST(req("/invites", "POST", { text: "a" }), params({ siteId: site.id }) as never)).status).toBe(400);
    expect((await invites.POST(req("/invites", "POST", "{pas du json"), params({ siteId: site.id }) as never)).status).toBe(400);
    expect((await invites.POST(req("/invites", "POST", { text: "Une invite valable ?" }), params({ siteId: "nope" }) as never)).status).toBe(404);
    const p = await addPrompt(site.id, "Une invite valable ?");
    expect((await inviteOne.PATCH(req("", "PATCH", {}), params({ siteId: site.id, promptId: p.id }) as never)).status).toBe(400);

    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    const res = await invites.POST(req("/invites", "POST", { text: "Une autre invite ?" }), params({ siteId: site.id }) as never);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("site_archived");
    expect((await invites.GET(req("/invites"), params({ siteId: site.id }) as never)).status).toBe(200);
  });

  it("import des mots-clés suivis, sans doublon", async () => {
    const site = await mkSite();
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "logiciel de gestion", status: "TRACKED" } });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "idée proposée", status: "PROPOSED" } });
    const first = await (await invitesImport.POST(req("/invites/import", "POST"), params({ siteId: site.id }) as never)).json();
    expect(first.added).toBe(1);
    expect(first.prompts).toHaveLength(1);
    const second = await (await invitesImport.POST(req("/invites/import", "POST"), params({ siteId: site.id }) as never)).json();
    expect(second.added).toBe(0);
    expect(second.skippedDuplicates).toBe(1);
    expect((await invitesImport.POST(req("/invites/import", "POST"), params({ siteId: "nope" }) as never)).status).toBe(404);
  });
});

describe("profil, propositions et création groupée", () => {
  it("profil de l'internaute : créé, modifié, retiré, refusé au-delà de 120 caractères", async () => {
    const site = await mkSite();
    const created = await invites.POST(req("/invites", "POST", { text: "Quelle clinique choisir ?", persona: " un patient " }), params({ siteId: site.id }) as never);
    expect(created.status).toBe(201);
    const { prompt } = await created.json();
    expect(prompt.persona).toBe("un patient");
    const patch = (body: unknown) => inviteOne.PATCH(req(`/invites/${prompt.id}`, "PATCH", body), params({ siteId: site.id, promptId: prompt.id }) as never);
    expect((await (await patch({ persona: "une étudiante" })).json()).prompt.persona).toBe("une étudiante");
    expect((await (await patch({ persona: null })).json()).prompt.persona).toBeNull();
    expect((await patch({ persona: "x".repeat(121) })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
  });

  it("générer : propositions sans rien écrire ; 404 site inconnu ; 409 site archivé", async () => {
    const site = await mkSite({ city: "Abidjan", country: "ci" });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "logiciel de gestion", status: "TRACKED" } });
    const res = await invitesGenerate.POST(req("/invites/generer", "POST", {}), params({ siteId: site.id }) as never);
    expect(res.status).toBe(200);
    const dto = await res.json();
    expect(dto.maxPrompts).toBe(50);
    expect(dto.room).toBe(50);
    expect(dto.suggestions.map((s: { text: string }) => s.text)).toContain("Qu'est-ce que Exemple ?");
    expect(dto.suggestions.map((s: { text: string }) => s.text)).toContain("Quel est le meilleur choix pour logiciel de gestion à Abidjan ?");
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(0);
    expect((await invitesGenerate.POST(req("/invites/generer", "POST", {}), params({ siteId: "nope" }) as never)).status).toBe(404);
    const archived = await mkSite({ name: "Vieux", domain: "vieux.com", scopeValue: "vieux.com", archivedAt: new Date() });
    const refused = await invitesGenerate.POST(req("/invites/generer", "POST", {}), params({ siteId: archived.id }) as never);
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("site_archived");
  });

  it("lot : ajoute les propositions cochées (origine keyword ou manual), ignore les doublons, 400 si corps invalide", async () => {
    const site = await mkSite();
    await addPrompt(site.id, "Qu'est-ce que Exemple ?");
    const batch = (siteId: string, body: unknown) => invitesBatch.POST(req("/invites/lot", "POST", body), params({ siteId }) as never);
    const ok = await batch(site.id, {
      prompts: [{ text: "Qu'est-ce que Exemple" }, { text: "Quel est le prix pour logiciel ?", origin: "keyword" }, { text: "Exemple ou Rival : lequel choisir ?", persona: "un acheteur" }],
    });
    expect(ok.status).toBe(200);
    const dto = await ok.json();
    expect(dto).toMatchObject({ added: 2, skippedDuplicates: 1, skippedNoRoom: 0 });
    expect(dto.prompts.find((p: { text: string }) => p.text.startsWith("Quel est le prix"))).toMatchObject({ origin: "keyword" });
    expect(dto.prompts.find((p: { text: string }) => p.text.startsWith("Exemple ou Rival"))).toMatchObject({ persona: "un acheteur" });
    for (const bad of [{}, { prompts: [] }, { prompts: [{ text: "ab" }] }, { prompts: [{ text: "Une invite valable", origin: "suggestion" }] }, "{pas du json"]) {
      expect((await batch(site.id, bad)).status).toBe(400);
    }
    expect((await batch("nope", { prompts: [{ text: "Une invite valable" }] })).status).toBe(404);
    const archived = await mkSite({ name: "Vieux", domain: "vieux.com", scopeValue: "vieux.com", archivedAt: new Date() });
    const refused = await batch(archived.id, { prompts: [{ text: "Une invite valable" }] });
    expect(refused.status).toBe(409);
    expect((await refused.json()).code).toBe("site_archived");
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: archived.id } })).toBe(0);
  });
});

describe("relevés (jamais d'appel au modèle)", () => {
  it("corps invalide : 400 (champ inconnu, type faux, JSON cassé, trop gros)", async () => {
    const site = await mkSite();
    for (const body of [{ extra: 1 }, { maxCostUsd: "5" }, { maxCostUsd: -1 }, { resumeRunId: 3 }, "[1]", "{pas du json"]) {
      const res = await post(site.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const big = await post(site.id, JSON.stringify({ resumeRunId: "x".repeat(300 * 1024) }));
    expect(big.status).toBeGreaterThanOrEqual(400);
    expect(big.status).toBeLessThan(500);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("404 site inconnu, 409 site_archived (corps vide accepté)", async () => {
    expect((await post("nope")).status).toBe(404);
    const site = await mkSite({ archivedAt: new Date() });
    const res = await post(site.id);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "site_archived" });
  });

  it("sans invite active : 400 no_prompts ; avec invite mais sans clé : 503 not_configured", async () => {
    const site = await mkSite();
    const none = await post(site.id, {});
    expect(none.status).toBe(400);
    expect((await none.json()).code).toBe("no_prompts");

    await addPrompt(site.id, "Quel est le meilleur logiciel de gestion ?");
    const res = await post(site.id, { maxCostUsd: 5 });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.code).toBe("not_configured");
    expect(JSON.stringify(body)).not.toMatch(/sk-or/);
    expect(await db.prisma.seoAiVisibilityRun.count()).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("reprise : 404 relevé inconnu, 409 run_done pour un relevé terminé, 503 sans clé pour un relevé arrêté", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const done = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, state: "DONE", models: "[]" } });
    const stopped = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, state: "STOPPED", models: '["openai/gpt-4o-mini"]', promptCount: 1, promptsSnapshot: '[{"id":"p1","text":"Une invite valable ?"}]' } });

    expect((await post(site.id, { resumeRunId: "nope" })).status).toBe(404);
    expect((await post(other.id, { resumeRunId: done.id })).status).toBe(404);
    const d = await post(site.id, { resumeRunId: done.id });
    expect(d.status).toBe(409);
    expect((await d.json()).code).toBe("run_done");
    const s = await post(site.id, { resumeRunId: stopped.id });
    expect(s.status).toBe(503);
    expect((await s.json()).code).toBe("not_configured");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("état d'un relevé : 200 pour son site, 404 pour un autre", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, state: "DONE", models: "[]" } });
    const ok = await releveOne.GET(req(`/releves/${run.id}`), params({ siteId: site.id, runId: run.id }) as never);
    expect(ok.status).toBe(200);
    expect((await ok.json()).run).toMatchObject({ id: run.id, state: "DONE" });
    expect((await releveOne.GET(req("/releves/x"), params({ siteId: other.id, runId: run.id }) as never)).status).toBe(404);
  });
});

describe("annulation d'un relevé", () => {
  const cancel = (siteId: string, runId: string) => annuler.POST(req(`/releves/${runId}/annuler`, "POST"), params({ siteId, runId }) as never);

  it("404 pour un relevé inconnu ou d'un autre site", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, state: "RUNNING", models: "[]" } });
    expect((await cancel(site.id, "nope")).status).toBe(404);
    expect((await cancel(other.id, run.id)).status).toBe(404);
    expect((await cancel("nope", run.id)).status).toBe(404);
  });

  it("409 run_not_running pour un relevé qui n'est pas actif dans ce processus", async () => {
    const site = await mkSite();
    const done = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, state: "DONE", models: "[]" } });
    const orphan = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, state: "RUNNING", models: "[]" } });
    for (const id of [done.id, orphan.id]) {
      const res = await cancel(site.id, id);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("run_not_running");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("réponses et export CSV", () => {
  async function seedRun(siteId: string) {
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId, state: "DONE", models: '["openai/gpt-4o-mini"]', promptCount: 1 } });
    const result = await db.prisma.seoAiVisibilityResult.create({
      data: {
        runId: run.id,
        promptText: "Quel est le meilleur logiciel ?",
        model: "openai/gpt-4o-mini",
        cited: true,
        mentioned: true,
        sourceRank: 1,
        excerpt: "=HYPERLINK(\"http://evil\") exemple.com est cité.",
        sources: JSON.stringify([{ url: "https://exemple.com/", title: "Exemple" }]),
      },
    });
    return { run, result };
  }

  it("détail d'une réponse : 200 pour son site, 404 pour un autre site ou un identifiant invalide", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const { result } = await seedRun(site.id);
    const ok = await reponse.GET(req(`/reponses/${result.id}`), params({ siteId: site.id, resultId: String(result.id) }) as never);
    expect(ok.status).toBe(200);
    expect((await ok.json()).result).toMatchObject({ promptText: "Quel est le meilleur logiciel ?", cited: true });
    expect((await reponse.GET(req("/reponses/1"), params({ siteId: other.id, resultId: String(result.id) }) as never)).status).toBe(404);
    expect((await reponse.GET(req("/reponses/abc"), params({ siteId: site.id, resultId: "abc" }) as never)).status).toBe(404);
    expect((await reponse.GET(req("/reponses/99999"), params({ siteId: site.id, resultId: "99999" }) as never)).status).toBe(404);
  });

  it("export : CSV neutralisé, sans cache ; relevé d'un autre site ou inconnu : 404 ; site inconnu : 404", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const { run } = await seedRun(site.id);

    const res = await exporter.GET(req(`/export?releve=${run.id}`), params({ siteId: site.id }) as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain("attachment");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const text = await res.text();
    expect(text).toContain("Quel est le meilleur logiciel ?");
    expect(text).not.toMatch(/;=HYPERLINK/);

    const latest = await exporter.GET(req("/export"), params({ siteId: site.id }) as never);
    expect(await latest.text()).toContain("Quel est le meilleur logiciel ?");

    expect((await exporter.GET(req(`/export?releve=${run.id}`), params({ siteId: other.id }) as never)).status).toBe(404);
    expect((await exporter.GET(req("/export?releve=inconnu"), params({ siteId: site.id }) as never)).status).toBe(404);
    expect((await exporter.GET(req("/export?releve="), params({ siteId: site.id }) as never)).status).toBe(400);
    expect((await exporter.GET(req("/export"), params({ siteId: "nope" }) as never)).status).toBe(404);
  });
});
