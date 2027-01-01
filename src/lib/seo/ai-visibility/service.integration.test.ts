import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { AiError } from "@/lib/seo/ai/errors";
import type { RunnerPair, RunnerSearchResult } from "./runner";
import type { VisibilityDeps } from "./service";

/** Service « Visibilité IA » contre une VRAIE base SQLite temporaire (migrations réelles). Le modèle de langage est toujours simulé. */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./service");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-aivis-"));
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
const PLAIN = "Voici une réponse générique sans aucune marque connue.";

let calls: RunnerPair[];
let handler: (pair: RunnerPair, signal?: AbortSignal) => Promise<RunnerSearchResult> | RunnerSearchResult;
let remaining: () => number;
let aiState: () => typeof OK_STATE | { configured: false; model: string; message: string };

const deps = (): VisibilityDeps => ({
  search: async (pair, signal) => {
    calls.push(pair);
    return handler(pair, signal);
  },
  getAiState: () => aiState(),
  remainingUsd: async () => remaining(),
  models: () => MODELS,
});

beforeEach(async () => {
  calls = [];
  handler = () => ({ text: PLAIN, citations: [], costUsd: 0.02 });
  remaining = () => 100;
  aiState = () => OK_STATE;
  await db.prisma.seoAiVisibilityResult.deleteMany();
  await db.prisma.seoAiVisibilityRun.deleteMany();
  await db.prisma.seoAiPrompt.deleteMany();
  await db.prisma.siteCompetitor.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (n = "a", data: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name: `Zorbix${n}`, domain: `site-${n}.test`, scopeValue: `site-${n}.test`, ...data } });
const mkPrompt = (siteId: string, text: string, data: Record<string, unknown> = {}) => db.prisma.seoAiPrompt.create({ data: { siteId, text, ...data } });

const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, code: (e as { code?: string }).code, message: e.message };
    throw e;
  }
  throw new Error("devait échouer");
};

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { promise, open };
};

/** Un site avec N invites actives, prêt pour un relevé. */
async function siteWithPrompts(n = "a", texts = ["Quel est le meilleur logiciel zorbix ?", "Comment choisir un fournisseur zorbix ?"]) {
  const site = await mkSite(n);
  const prompts = [];
  for (const t of texts) {
    prompts.push(await mkPrompt(site.id, t));
    await new Promise((r) => setTimeout(r, 2)); // ordre de création stable
  }
  return { site, prompts };
}

async function runToEnd(siteId: string) {
  const dto = await svc.startRun(siteId, {}, deps());
  await svc.waitForRun(dto.id);
  return { started: dto, final: await svc.getRun(siteId, dto.id) };
}

describe("invites", () => {
  it("création : texte normalisé, origine manual, doublon refusé (casse, accents, ponctuation)", async () => {
    const site = await mkSite();
    const p = await svc.createPrompt(site.id, { text: "  Quel   est le  meilleur \n logiciel ?  " });
    expect(p).toMatchObject({ text: "Quel est le meilleur logiciel ?", active: true, origin: "manual" });

    const dup = await fail(svc.createPrompt(site.id, { text: "quel est le MEILLEUR logiciel" }));
    expect(dup).toMatchObject({ status: 409, code: "duplicate_prompt" });

    await svc.createPrompt(site.id, { text: "Où trouver un hôtel à Abidjan ?" });
    expect(await fail(svc.createPrompt(site.id, { text: "Ou trouver un hotel a abidjan" }))).toMatchObject({ status: 409, code: "duplicate_prompt" });
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(2);
  });

  it("limite de 50 : la 51e est refusée (prompts_full)", async () => {
    const site = await mkSite();
    for (let i = 0; i < 50; i++) await svc.createPrompt(site.id, { text: `Invite numéro ${i} pour tester` });
    expect(await fail(svc.createPrompt(site.id, { text: "Une cinquante et unième invite" }))).toMatchObject({ status: 409, code: "prompts_full" });
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(50);
  });

  it("modification du texte (doublon refusé, son propre texte accepté) et activation / désactivation", async () => {
    const site = await mkSite();
    const a = await svc.createPrompt(site.id, { text: "Première invite de test" });
    const b = await svc.createPrompt(site.id, { text: "Seconde invite de test" });

    expect((await svc.updatePrompt(site.id, a.id, { text: "Première invite modifiée" })).text).toBe("Première invite modifiée");
    expect(await fail(svc.updatePrompt(site.id, a.id, { text: "SECONDE invite de test" }))).toMatchObject({ status: 409, code: "duplicate_prompt" });
    expect((await svc.updatePrompt(site.id, b.id, { text: "seconde invite de test" })).text).toBe("seconde invite de test");

    expect((await svc.updatePrompt(site.id, a.id, { active: false })).active).toBe(false);
    expect((await svc.updatePrompt(site.id, a.id, { active: true })).active).toBe(true);
    expect((await svc.listPrompts(site.id)).map((p) => p.text)).toEqual(["Première invite modifiée", "seconde invite de test"]);
  });

  it("suppression : les résultats gardent le texte, promptId passe à null", async () => {
    const { site, prompts } = await siteWithPrompts();
    const { final } = await runToEnd(site.id);
    expect(final.state).toBe("DONE");
    await svc.deletePrompt(site.id, prompts[0].id);
    expect(await db.prisma.seoAiPrompt.findUnique({ where: { id: prompts[0].id } })).toBeNull();
    const rows = await db.prisma.seoAiVisibilityResult.findMany({ where: { runId: final.id, promptText: prompts[0].text } });
    expect(rows).toHaveLength(MODELS.length);
    expect(rows.every((r) => r.promptId === null)).toBe(true);
    // la matrice affiche toujours l'invite supprimée
    const ov = await svc.getOverview(site.id, deps());
    expect(ov.matrix.map((m) => m.promptText)).toContain(prompts[0].text);
    expect(ov.matrix.find((m) => m.promptText === prompts[0].text)?.active).toBe(false);
  });

  it("isolation : l'invite d'un autre site est introuvable (404)", async () => {
    const a = await mkSite("a");
    const b = await mkSite("b");
    const pb = await mkPrompt(b.id, "Invite du site B uniquement");
    expect((await fail(svc.updatePrompt(a.id, pb.id, { active: false }))).status).toBe(404);
    expect((await fail(svc.deletePrompt(a.id, pb.id))).status).toBe(404);
    expect(await svc.listPrompts(a.id)).toEqual([]);
    expect((await fail(svc.listPrompts("inconnu"))).status).toBe(404);
    expect(await db.prisma.seoAiPrompt.count({ where: { id: pb.id, active: true } })).toBe(1);
  });

  it("site archivé : écriture refusée (site_archived), lecture permise", async () => {
    const site = await mkSite("arch", { archivedAt: new Date() });
    const p = await mkPrompt(site.id, "Invite d'un site archivé");
    expect(await fail(svc.createPrompt(site.id, { text: "Nouvelle invite refusée" }))).toMatchObject({ status: 409, code: "site_archived" });
    expect(await fail(svc.updatePrompt(site.id, p.id, { active: false }))).toMatchObject({ status: 409, code: "site_archived" });
    expect(await fail(svc.deletePrompt(site.id, p.id))).toMatchObject({ code: "site_archived" });
    expect(await fail(svc.importKeywordPrompts(site.id))).toMatchObject({ code: "site_archived" });
    expect(await fail(svc.startRun(site.id, {}, deps()))).toMatchObject({ code: "site_archived" });
    expect(await svc.listPrompts(site.id)).toHaveLength(1);
    const ov = await svc.getOverview(site.id, deps());
    expect(ov.site.archived).toBe(true);
    expect((await svc.getQuote(site.id, deps())).quote.prompts).toBe(1);
  });
});

describe("import depuis les mots-clés suivis", () => {
  const kw = (site: { id: string; domain: string }, query: string, status: "TRACKED" | "PROPOSED" | "REJECTED") =>
    db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query, status } });

  it("importe les TRACKED, ignore PROPOSED / REJECTED et les doublons", async () => {
    const site = await mkSite();
    const other = await mkSite("b");
    await mkPrompt(site.id, "Comment choisir un CRM ?");
    await kw(site, "logiciel de gestion", "TRACKED");
    await kw(site, "comment choisir un crm", "TRACKED"); // doublon de l'invite existante
    await kw(site, "idée proposée", "PROPOSED");
    await kw(site, "idée rejetée", "REJECTED");
    await kw(other, "mot clé de l'autre site", "TRACKED");

    const res = await svc.importKeywordPrompts(site.id);
    expect(res).toMatchObject({ added: 1, skippedDuplicates: 1, skippedNoRoom: 0 });
    expect(res.prompts).toHaveLength(2);
    const added = res.prompts.find((p) => p.origin === "keyword");
    expect(added?.text).toContain("logiciel de gestion");

    // relancer l'import n'ajoute rien
    expect(await svc.importKeywordPrompts(site.id)).toMatchObject({ added: 0, skippedDuplicates: 2 });
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: other.id } })).toBe(0);
  });

  it("respecte la place restante", async () => {
    const site = await mkSite();
    for (let i = 0; i < 49; i++) await mkPrompt(site.id, `Invite existante numéro ${i}`);
    await kw(site, "premier mot clé suivi", "TRACKED");
    await kw(site, "second mot clé suivi", "TRACKED");
    const res = await svc.importKeywordPrompts(site.id);
    expect(res).toMatchObject({ added: 1, skippedNoRoom: 1 });
    expect(res.prompts).toHaveLength(50);
  });

  it("une requête suivie dans deux lieux ne compte qu'une fois (ni faux doublon, ni place perdue)", async () => {
    const site = await mkSite();
    for (let i = 0; i < 48; i++) await mkPrompt(site.id, `Invite existante numéro ${i}`);
    await kw(site, "agence web abidjan", "TRACKED");
    await db.prisma.seoKeyword.create({
      data: { siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query: "agence web abidjan", status: "TRACKED", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 },
    });
    await kw(site, "second mot clé suivi", "TRACKED");
    const res = await svc.importKeywordPrompts(site.id);
    expect(res).toMatchObject({ added: 2, skippedDuplicates: 0, skippedNoRoom: 0 });
    expect(res.prompts).toHaveLength(50);
  });
});

describe("devis", () => {
  it("invites actives × modèles", async () => {
    const site = await mkSite();
    await mkPrompt(site.id, "Première invite active");
    await mkPrompt(site.id, "Seconde invite active");
    await mkPrompt(site.id, "Invite désactivée ici", { active: false });
    const q = await svc.getQuote(site.id, deps());
    expect(q.block).toBeNull();
    expect(q.quote).toMatchObject({ prompts: 2, calls: 4, models: MODELS });
    expect(q.quote.totalUsd).toBeCloseTo(0.11, 5);
  });

  it("blocages : no_prompts, not_configured, cap_reached ; compteur illisible = pas de blocage", async () => {
    const site = await mkSite();
    expect((await svc.getQuote(site.id, deps())).block?.code).toBe("no_prompts");
    await mkPrompt(site.id, "Une invite active");
    aiState = () => ({ configured: false, model: "x", message: "Pas de clé" });
    expect((await svc.getQuote(site.id, deps())).block?.code).toBe("not_configured");
    aiState = () => OK_STATE;
    remaining = () => 0.01;
    expect((await svc.getQuote(site.id, deps())).block?.code).toBe("cap_reached");
    const broken: VisibilityDeps = { ...deps(), remainingUsd: async () => Promise.reject(new Error("lecture impossible")) };
    const q = await svc.getQuote(site.id, broken);
    expect(q.block).toBeNull();
    expect(q.quote.remainingUsd).toBeNull();
  });
});

describe("startRun : refus", () => {
  it("sans invite, non configuré, plafond, coût changé : aucune ligne de relevé créée", async () => {
    const site = await mkSite();
    expect(await fail(svc.startRun(site.id, {}, deps()))).toMatchObject({ status: 400, code: "no_prompts" });

    await mkPrompt(site.id, "Une invite active");
    aiState = () => ({ configured: false, model: "x", message: "Pas de clé" });
    expect(await fail(svc.startRun(site.id, {}, deps()))).toMatchObject({ status: 503, code: "not_configured" });
    aiState = () => OK_STATE;

    remaining = () => 0.01;
    expect(await fail(svc.startRun(site.id, {}, deps()))).toMatchObject({ status: 402, code: "cap_reached" });
    remaining = () => 100;

    expect(await fail(svc.startRun(site.id, { maxCostUsd: 0.01 }, deps()))).toMatchObject({ status: 409, code: "cost_changed" });
    expect(await fail(svc.startRun(site.id, { maxCostUsd: Number.NaN }, deps()))).toMatchObject({ status: 409, code: "cost_changed" });

    expect(await db.prisma.seoAiVisibilityRun.count()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("deuxième lancement simultané : 409 run_running (même s'il part en même temps)", async () => {
    const { site } = await siteWithPrompts();
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0 };
    };
    const [first, second] = await Promise.allSettled([svc.startRun(site.id, {}, deps()), svc.startRun(site.id, {}, deps())]);
    expect([first.status, second.status].sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = (first.status === "rejected" ? first : second) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, code: "run_running" });
    // et pendant l'exécution aussi
    expect(await fail(svc.startRun(site.id, {}, deps()))).toMatchObject({ code: "run_running" });
    expect(await db.prisma.seoAiVisibilityRun.count()).toBe(1);
    const run = await db.prisma.seoAiVisibilityRun.findFirstOrThrow();
    g.open();
    await svc.waitForRun(run.id);
    expect((await svc.getRun(site.id, run.id)).state).toBe("DONE");
  });
});

describe("startRun : succès", () => {
  it("RUNNING renvoyé, puis DONE avec résultats détaillés et coût cumulé", async () => {
    const { site } = await siteWithPrompts();
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.test", name: "Rival" } });
    handler = (pair) =>
      pair.promptText.startsWith("Quel")
        ? {
            text: `Pour cela, consultez site-a.test qui est une référence. Rival est aussi cité.`,
            citations: [
              { url: "https://rival.test/guide", title: "Guide rival" },
              { url: "https://site-a.test/page", title: "Page du site" },
            ],
            costUsd: 0.02,
          }
        : { text: PLAIN, citations: [{ url: "https://autre.test/x", title: null }], costUsd: 0.02 };

    const started = await svc.startRun(site.id, { maxCostUsd: 1 }, deps());
    expect(started).toMatchObject({ state: "RUNNING", total: 4, succeeded: 0, failed: 0, resumable: false, cancellable: true });
    // rien n'est encore obtenu : 2 invites × (0,015 + 0,04) = 0,11 $ arrondi par excès au centime
    expect(started.resumeEstimateUsd).toBeCloseTo(0.11, 6);
    expect(started.models).toEqual(MODELS);
    await svc.waitForRun(started.id);

    const final = await svc.getRun(site.id, started.id);
    expect(final).toMatchObject({ state: "DONE", total: 4, succeeded: 4, failed: 0, message: null, resumable: false, resumeEstimateUsd: null, cancellable: false });
    expect(final.costUsd).toBeCloseTo(0.08, 6);
    expect(final.estimatedCostUsd).toBeCloseTo(0.11, 6);
    expect(calls).toHaveLength(4);

    const cited = await db.prisma.seoAiVisibilityResult.findFirstOrThrow({ where: { runId: started.id, promptText: { startsWith: "Quel" }, model: MODELS[0] } });
    expect(cited).toMatchObject({ cited: true, mentioned: true, sourceRank: 2, state: "OK", error: null });
    expect(cited.excerpt).toContain("site-a.test");
    const sources = JSON.parse(cited.sources) as { url: string }[];
    expect(sources.map((s) => s.url)).toEqual(["https://rival.test/guide", "https://site-a.test/page"]);
    expect(JSON.parse(cited.competitors)).toEqual([expect.objectContaining({ domain: "rival.test", kind: "both", sourceRank: 1 })]);
    expect(cited.costUsd).toBeCloseTo(0.02, 6);

    const notCited = await db.prisma.seoAiVisibilityResult.findFirstOrThrow({ where: { runId: started.id, promptText: { startsWith: "Comment" }, model: MODELS[1] } });
    expect(notCited).toMatchObject({ cited: false, mentioned: false, sourceRank: null, state: "OK" });
    expect(JSON.parse(notCited.competitors)).toEqual([]);
  });

  it("l'ensemble des invites est figé au lancement (ajout ou désactivation ensuite sans effet)", async () => {
    const { site, prompts } = await siteWithPrompts();
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0.01 };
    };
    const started = await svc.startRun(site.id, {}, deps());
    await svc.createPrompt(site.id, { text: "Invite ajoutée après le lancement" });
    await svc.updatePrompt(site.id, prompts[1].id, { active: false });
    g.open();
    await svc.waitForRun(started.id);

    const run = await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: started.id } });
    expect(run.promptCount).toBe(2);
    expect((JSON.parse(run.promptsSnapshot!) as { id: string; text: string }[]).map((s) => s.text)).toEqual(prompts.map((p) => p.text));
    const results = await db.prisma.seoAiVisibilityResult.findMany({ where: { runId: started.id } });
    expect(results).toHaveLength(4);
    expect(new Set(results.map((r) => r.promptText))).toEqual(new Set(prompts.map((p) => p.text)));
    expect((await svc.getRun(site.id, started.id)).state).toBe("DONE");
  });

  it("transmet le contexte géographique du site (country, city) à search", async () => {
    const site = await mkSite("geo", { country: "CI", city: "Abidjan" });
    await mkPrompt(site.id, "Meilleur architecte à Abidjan ?");
    const seenLocations: Array<{ country?: string | null; city?: string | null } | undefined> = [];
    const customDeps: VisibilityDeps = {
      ...deps(),
      search: async (pair, _signal, _siteId, location) => {
        seenLocations.push(location);
        return { text: PLAIN, citations: [], costUsd: 0.01 };
      },
    };
    const started = await svc.startRun(site.id, {}, customDeps);
    await svc.waitForRun(started.id);
    expect(seenLocations).toEqual([
      { country: "CI", city: "Abidjan" },
      { country: "CI", city: "Abidjan" },
    ]);
  });
});

describe("exécution partielle et reprise", () => {
  it("un couple en échec ponctuel : STOPPED reprenable ; la reprise ne rejoue que ce couple", async () => {
    const { site, prompts } = await siteWithPrompts("a", ["Quel est le meilleur logiciel zorbix ?"]);
    let failing = true;
    handler = (pair) => {
      if (failing && pair.model === MODELS[1]) throw new AiError("timeout", "Le modèle a mis trop de temps à répondre.");
      return { text: PLAIN, citations: [], costUsd: 0.02 };
    };
    const { final } = await runToEnd(site.id);
    expect(final).toMatchObject({ state: "STOPPED", total: 2, succeeded: 1, failed: 1, resumable: true });
    expect(final.message).toContain("1 réponse a échoué");
    expect(final.resumeEstimateUsd).toBeCloseTo(0.04, 6); // seul le couple GPT-4o mini manque
    const failed = await db.prisma.seoAiVisibilityResult.findFirstOrThrow({ where: { runId: final.id, state: "FAILED" } });
    expect(failed).toMatchObject({ model: MODELS[1], promptId: prompts[0].id, error: "Le modèle a mis trop de temps à répondre.", excerpt: null });

    failing = false;
    calls = [];
    const resumed = await svc.resumeRun(site.id, final.id, deps());
    expect(resumed.state).toBe("RUNNING");
    await svc.waitForRun(final.id);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ model: MODELS[1], promptId: prompts[0].id });

    const done = await svc.getRun(site.id, final.id);
    expect(done).toMatchObject({ state: "DONE", succeeded: 2, failed: 0, message: null, resumable: false });
    expect(done.costUsd).toBeCloseTo(0.04, 6);
    expect(await db.prisma.seoAiVisibilityResult.count({ where: { runId: final.id } })).toBe(2); // mis à jour, pas dupliqué

    expect(await fail(svc.resumeRun(site.id, final.id, deps()))).toMatchObject({ status: 409, code: "run_done" });
  });

  it("échec déjà facturé (AiError.costUsd) : coût enregistré sur la réponse en échec et cumulé au relevé", async () => {
    const { site } = await siteWithPrompts("a", ["Quel est le meilleur logiciel zorbix ?"]);
    handler = (pair) => {
      if (pair.model === MODELS[1]) throw new AiError("invalid_output", "La réponse de l'IA est illisible.", { costUsd: 0.05 });
      return { text: PLAIN, citations: [], costUsd: 0.02 };
    };
    const { final } = await runToEnd(site.id);
    expect(final).toMatchObject({ state: "STOPPED", succeeded: 1, failed: 1, resumable: true });
    expect(final.costUsd).toBeCloseTo(0.07, 6);
    const failed = await db.prisma.seoAiVisibilityResult.findFirstOrThrow({ where: { runId: final.id, state: "FAILED" } });
    expect(failed.costUsd).toBeCloseTo(0.05, 6);
  });

  it("l'erreur inattendue du modèle n'est jamais recopiée dans la base", async () => {
    const { site } = await siteWithPrompts("a", ["Quel est le meilleur logiciel zorbix ?"]);
    handler = () => {
      throw new Error("boom secret sk-or-v1-ABCDEF Bearer abc.def");
    };
    const { final } = await runToEnd(site.id);
    expect(final).toMatchObject({ state: "STOPPED", failed: 2, resumable: true });
    const rows = await db.prisma.seoAiVisibilityResult.findMany({ where: { runId: final.id } });
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.state).toBe("FAILED");
      expect(r.error).toBe("Le relevé de cette réponse a échoué (erreur inattendue).");
    }
    const run = await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: final.id } });
    expect(JSON.stringify([rows, run])).not.toMatch(/boom|sk-or|Bearer/);
  });

  it("plafond atteint en cours de route : STOPPED reprenable, puis reprise sur les couples restants", async () => {
    const { site } = await siteWithPrompts("a", ["Quel est le meilleur logiciel zorbix ?"]);
    remaining = () => (calls.length >= 1 ? 0 : 100);
    const { final } = await runToEnd(site.id);
    expect(final).toMatchObject({ state: "STOPPED", succeeded: 1, failed: 0, resumable: true });
    expect(final.message).toContain("plafond");

    // plafond toujours à zéro : reprise refusée sans rien rejouer
    expect(await fail(svc.resumeRun(site.id, final.id, deps()))).toMatchObject({ status: 402, code: "cap_reached" });
    expect((await svc.getRun(site.id, final.id)).state).toBe("STOPPED");

    remaining = () => 100;
    calls = [];
    await svc.resumeRun(site.id, final.id, deps());
    await svc.waitForRun(final.id);
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe(MODELS[1]);
    expect(await svc.getRun(site.id, final.id)).toMatchObject({ state: "DONE", succeeded: 2 });
  });

  it("reprise : IA non configurée refusée, relevé d'un autre site introuvable", async () => {
    const { site } = await siteWithPrompts("a", ["Quel est le meilleur logiciel zorbix ?"]);
    const other = await mkSite("b");
    remaining = () => (calls.length >= 1 ? 0 : 100);
    const { final } = await runToEnd(site.id);
    remaining = () => 100;
    aiState = () => ({ configured: false, model: "x", message: "Pas de clé" });
    expect(await fail(svc.resumeRun(site.id, final.id, deps()))).toMatchObject({ status: 503, code: "not_configured" });
    aiState = () => OK_STATE;
    expect((await fail(svc.resumeRun(other.id, final.id, deps()))).status).toBe(404);
    expect((await fail(svc.getRun(other.id, final.id))).status).toBe(404);
  });
});

describe("relevé orphelin", () => {
  it("RUNNING en base sans exécution dans ce processus : présenté STOPPED reprenable, base inchangée", async () => {
    const { site, prompts } = await siteWithPrompts();
    const run = await db.prisma.seoAiVisibilityRun.create({
      data: { siteId: site.id, models: JSON.stringify(MODELS), promptCount: 2, promptsSnapshot: JSON.stringify(prompts.map((p) => ({ id: p.id, text: p.text }))), state: "RUNNING" },
    });
    await db.prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptId: prompts[0].id, promptText: prompts[0].text, model: MODELS[0], state: "OK" } });

    const dto = await svc.getRun(site.id, run.id);
    expect(dto).toMatchObject({ state: "STOPPED", resumable: true, succeeded: 1, total: 4 });
    expect(dto.message).toContain("interrompu");

    const ov = await svc.getOverview(site.id, deps());
    expect(ov.activeRun).toMatchObject({ id: run.id, state: "STOPPED", resumable: true });

    expect((await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: run.id } })).state).toBe("RUNNING");

    // et la reprise ne rejoue que les 3 couples manquants
    await svc.resumeRun(site.id, run.id, deps());
    await svc.waitForRun(run.id);
    expect(calls).toHaveLength(3);
    expect((await svc.getRun(site.id, run.id)).state).toBe("DONE");
  });
});

describe("getOverview", () => {
  it("sans relevé : vide, modèles configurés, matrice en attente", async () => {
    const site = await mkSite();
    await mkPrompt(site.id, "Une invite sans relevé");
    const ov = await svc.getOverview(site.id, deps());
    expect(ov).toMatchObject({
      site: { id: site.id, domain: "site-a.test", archived: false },
      ai: { configured: true, message: null },
      run: null,
      previousRun: null,
      activeRun: null,
      overall: { total: 0, cited: 0, percent: null },
      trend: { delta: null, direction: null },
      history: [],
      shareOfVoice: [],
      competitors: [],
      maxPrompts: 50,
    });
    expect(ov.models.map((m) => m.id)).toEqual(MODELS);
    expect(ov.models[0].label).toBe("Perplexity Sonar");
    expect(ov.matrix).toHaveLength(1);
    expect(ov.matrix[0].cells.map((c) => [c.state, c.resultId])).toEqual([["pending", null], ["pending", null]]);
    expect(ov.prompts).toHaveLength(1);
  });

  it("deux relevés + un relevé interrompu sans réponse : score, modèles, tendance, historique, matrice, part de voix", async () => {
    const { site, prompts } = await siteWithPrompts();
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.test", name: "Rival" } });

    // relevé 1 : le site n'est cité nulle part
    const r1 = await runToEnd(site.id);
    expect(r1.final.state).toBe("DONE");
    await db.prisma.seoAiVisibilityRun.update({ where: { id: r1.final.id }, data: { startedAt: new Date(Date.now() - 86_400_000) } });

    // relevé 2 : le site ET le concurrent sont cités pour la 1re invite, sur les deux modèles
    handler = (pair) =>
      pair.promptId === prompts[0].id
        ? { text: PLAIN, citations: [{ url: "https://site-a.test/p", title: "Site" }, { url: "https://rival.test/q", title: null }], costUsd: 0.02 }
        : { text: PLAIN, citations: [], costUsd: 0.02 };
    const r2 = await runToEnd(site.id);
    expect(r2.final.state).toBe("DONE");

    // relevé 3 : interrompu, uniquement des échecs
    const r3 = await db.prisma.seoAiVisibilityRun.create({
      data: { siteId: site.id, models: JSON.stringify(MODELS), promptCount: 2, state: "STOPPED", error: "Interrompu." },
    });
    await db.prisma.seoAiVisibilityResult.create({ data: { runId: r3.id, promptId: prompts[0].id, promptText: prompts[0].text, model: MODELS[0], state: "FAILED", error: "x" } });

    const ov = await svc.getOverview(site.id, deps());
    expect(ov.run?.id).toBe(r2.final.id);
    expect(ov.previousRun?.id).toBe(r1.final.id);
    expect(ov.activeRun).toMatchObject({ id: r3.id, state: "STOPPED", resumable: true, failed: 1 });
    expect(ov.overall).toEqual({ total: 4, cited: 2, percent: 50 });
    expect(ov.byModel).toEqual([
      { model: MODELS[0], total: 2, cited: 1, percent: 50 },
      { model: MODELS[1], total: 2, cited: 1, percent: 50 },
    ]);
    expect(ov.trend).toEqual({ delta: 50, direction: "up" });
    expect(ov.history.map((h) => [h.runId, h.percent])).toEqual([
      [r1.final.id, 0],
      [r2.final.id, 50],
    ]);
    expect(ov.competitors).toEqual(["rival.test"]);
    expect(ov.shareOfVoice).toEqual([
      { domain: "site-a.test", isSite: true, answers: 2, sharePercent: 50 },
      { domain: "rival.test", isSite: false, answers: 2, sharePercent: 50 },
    ]);

    expect(ov.matrix.map((m) => m.promptId)).toEqual(prompts.map((p) => p.id));
    const first = ov.matrix[0];
    expect(first.cells.map((c) => c.state)).toEqual(["cited", "cited"]);
    expect(first.cells.every((c) => c.resultId !== null)).toBe(true);
    expect(first.cells[0]).toMatchObject({ kind: "source", sourceRank: 1 });
    expect(ov.matrix[1].cells.map((c) => c.state)).toEqual(["not_cited", "not_cited"]);

    // l'identifiant de cellule ouvre bien le détail correspondant
    const detail = await svc.getResultDetail(site.id, first.cells[0].resultId!);
    expect(detail.result).toMatchObject({ runId: r2.final.id, promptId: prompts[0].id, model: MODELS[0], cited: true });
  });

  it("relevé partiel le plus récent : affiché tel quel, jamais comparé ; historique et tendance sur les relevés DONE", async () => {
    const { site, prompts } = await siteWithPrompts();
    const day = 86_400_000;
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * day);
    const seedRun = async (state: string, daysAgo: number, rows: { prompt: number; model: number; cited: boolean; ok?: boolean }[]) => {
      const run = await db.prisma.seoAiVisibilityRun.create({
        data: { siteId: site.id, models: JSON.stringify(MODELS), promptCount: 2, state, startedAt: at(daysAgo), promptsSnapshot: '[{"v":2}]', error: state === "DONE" ? null : "Interrompu." },
      });
      for (const r of rows) {
        await db.prisma.seoAiVisibilityResult.create({
          data: { runId: run.id, promptId: prompts[r.prompt].id, promptText: prompts[r.prompt].text, model: MODELS[r.model], cited: r.cited, state: r.ok === false ? "FAILED" : "OK" },
        });
      }
      return run;
    };
    const all = (cited: (p: number, m: number) => boolean) => [0, 1].flatMap((p) => [0, 1].map((m) => ({ prompt: p, model: m, cited: cited(p, m) })));

    const d1 = await seedRun("DONE", 5, all(() => false)); // 0 %
    const partialOld = await seedRun("STOPPED", 4, [{ prompt: 0, model: 0, cited: true }]); // 100 % mais partiel
    const d2 = await seedRun("DONE", 3, all((p) => p === 0)); // 50 %
    const failedRun = await seedRun("FAILED", 2, [{ prompt: 1, model: 1, cited: false, ok: false }]); // aucune réponse OK
    const partial = await seedRun("STOPPED", 1, [
      { prompt: 0, model: 0, cited: true },
      { prompt: 0, model: 1, cited: true },
      { prompt: 1, model: 0, cited: false, ok: false },
    ]); // 100 % sur 2 réponses

    let ov = await svc.getOverview(site.id, deps());
    expect(ov.run).toMatchObject({ id: partial.id, state: "STOPPED", succeeded: 2, failed: 1, resumable: true });
    expect(ov.run?.resumeEstimateUsd).toBeCloseTo(0.06, 6); // il manque 1 couple Sonar (0,015) + 1 couple GPT-4o mini (0,04)
    expect(ov.previousRun).toBeNull();
    expect(ov.trend).toEqual({ delta: null, direction: null });
    expect(ov.overall).toEqual({ total: 2, cited: 2, percent: 100 });
    expect(ov.history.map((h) => [h.runId, h.percent])).toEqual([
      [d1.id, 0],
      [d2.id, 50],
    ]);
    expect(ov.matrix[0].cells.map((c) => c.state)).toEqual(["cited", "cited"]);
    expect(ov.matrix[1].cells.map((c) => c.state)).toEqual(["failed", "pending"]);
    expect(ov.activeRun?.id).toBe(partial.id);
    expect([partialOld.id, failedRun.id]).not.toContain(ov.run?.id);

    // un relevé DONE plus récent : il est comparé au DONE précédent (le partiel intercalé est ignoré)
    const d3 = await seedRun("DONE", 0, all((p, m) => p === 0 || m === 0)); // 75 %
    ov = await svc.getOverview(site.id, deps());
    expect(ov.run).toMatchObject({ id: d3.id, state: "DONE", resumeEstimateUsd: null });
    expect(ov.previousRun?.id).toBe(d2.id);
    expect(ov.trend).toEqual({ delta: 25, direction: "up" });
    expect(ov.history.map((h) => h.runId)).toEqual([d1.id, d2.id, d3.id]);
    expect(new Set(ov.history.map((h) => h.runId)).size).toBe(ov.history.length);
    expect(ov.activeRun).toBeNull();

    // le relevé précédent date d'avant le changement de méthode : aucune tendance à cheval
    await db.prisma.seoAiVisibilityRun.update({ where: { id: d2.id }, data: { promptsSnapshot: '[{"v":1}]' } });
    ov = await svc.getOverview(site.id, deps());
    expect(ov.previousRun?.id).toBe(d2.id);
    expect(ov.trend).toEqual({ delta: null, direction: null });
  });
});

describe("getResultDetail", () => {
  async function seedResult(siteId: string) {
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId, models: JSON.stringify(MODELS), promptCount: 1, state: "DONE" } });
    const prompt = await mkPrompt(siteId, "Invite pour le détail");
    return db.prisma.seoAiVisibilityResult.create({
      data: {
        runId: run.id,
        promptId: prompt.id,
        promptText: prompt.text,
        model: MODELS[0],
        cited: true,
        mentioned: false,
        sourceRank: 3,
        excerpt: "<b>gras</b> =SUM(1;2) &lt;script&gt;",
        sources: JSON.stringify([{ url: "https://site-a.test/p", host: "site-a.test", title: "Titre", rank: 3 }]),
        competitors: JSON.stringify([{ domain: "rival.test", kind: "text", sourceRank: null }]),
        state: "OK",
      },
    });
  }

  it("détail complet, extrait renvoyé tel quel", async () => {
    const site = await mkSite();
    const row = await seedResult(site.id);
    const d = await svc.getResultDetail(site.id, String(row.id));
    expect(d.result).toMatchObject({
      id: String(row.id),
      promptId: row.promptId,
      promptText: "Invite pour le détail",
      model: MODELS[0],
      state: "OK",
      cited: true,
      kind: "source",
      sourceRank: 3,
      excerpt: "<b>gras</b> =SUM(1;2) &lt;script&gt;",
      competitors: [{ domain: "rival.test", kind: "text", sourceRank: null }],
    });
    expect(d.result.sources).toHaveLength(1);
    expect(d.runDate).toBe((await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: row.runId } })).startedAt.toISOString());
  });

  it("404 : autre site, identifiant inconnu ou non numérique", async () => {
    const a = await mkSite("a");
    const b = await mkSite("b");
    const row = await seedResult(a.id);
    expect((await fail(svc.getResultDetail(b.id, String(row.id)))).status).toBe(404);
    expect((await fail(svc.getResultDetail(a.id, String(row.id + 1000)))).status).toBe(404);
    for (const bad of ["abc", "0", "-1", "1.5", "", "1e2x"]) {
      expect((await fail(svc.getResultDetail(a.id, bad))).status).toBe(404);
    }
  });
});

describe("buildExport", () => {
  it("CSV avec BOM, une ligne par réponse, formule neutralisée, nom de fichier", async () => {
    const { site } = await siteWithPrompts("a", ["Quel est le meilleur logiciel zorbix ?"]);
    handler = (pair) => ({ text: pair.model === MODELS[0] ? "=HYPERLINK(\"http://evil.test\";\"clic\") et site-a.test" : PLAIN, citations: [{ url: "https://site-a.test/p", title: "T" }], costUsd: 0.01 });
    const { final } = await runToEnd(site.id);
    const date = (await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: final.id } })).startedAt.toISOString().slice(0, 10);

    const out = await svc.buildExport(site.id, final.id);
    expect(out.csv.startsWith("﻿")).toBe(true);
    expect(out.truncated).toBe(false);
    expect(out.filename).toBe(`visibilite-ia-site-a-test-${date}.csv`);
    const lines = out.csv.slice(1).split("\r\n").filter(Boolean);
    expect(lines).toHaveLength(1 + 2); // en-tête + une ligne par réponse
    expect(lines[0].split(";")[0]).toBe("Date du relevé");
    const formulaLine = lines.find((l) => l.includes("HYPERLINK"))!;
    expect(formulaLine).toContain(`'=HYPERLINK`);
    expect(formulaLine.split(";").some((cell) => cell.startsWith("="))).toBe(false);
    expect(lines.every((l, i) => i === 0 || l.startsWith(date))).toBe(true);

    // sans identifiant : dernier relevé qui a des réponses
    expect((await svc.buildExport(site.id)).csv).toBe(out.csv);
  });

  it("neutralise aussi un extrait enregistré commençant par =", async () => {
    const site = await mkSite();
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, models: "[]", promptCount: 1, state: "DONE" } });
    await db.prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptText: "Invite exportée ici", model: MODELS[0], excerpt: "=1+1", state: "OK" } });
    const { csv } = await svc.buildExport(site.id, run.id);
    expect(csv).toContain(";'=1+1");
  });

  it("relevé d'un autre site : 404 ; sans relevé : CSV d'en-tête seul", async () => {
    const a = await mkSite("a");
    const b = await mkSite("b");
    const run = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: b.id, models: "[]", promptCount: 0, state: "DONE" } });
    expect((await fail(svc.buildExport(a.id, run.id))).status).toBe(404);
    const empty = await svc.buildExport(a.id);
    expect(empty.csv.slice(1).split("\r\n").filter(Boolean)).toHaveLength(1);
    expect(empty.filename).toMatch(/^visibilite-ia-site-a-test-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});
