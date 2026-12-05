import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { AiError } from "@/lib/seo/ai/errors";
import { promptKey } from "./prompts";
import type { RunnerPair, RunnerSearchResult } from "./runner";
import type { VisibilityDeps } from "./service";

/**
 * Concurrence et annulation du service « Visibilité IA » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Le modèle de langage est toujours simulé.
 */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./service");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-aivis-conc-"));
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
let signals: (AbortSignal | undefined)[];
let handler: (pair: RunnerPair, signal?: AbortSignal) => Promise<RunnerSearchResult> | RunnerSearchResult;
let aiState: () => typeof OK_STATE | { configured: false; model: string; message: string };
let remaining: () => number;

const deps = (): VisibilityDeps => ({
  search: async (pair, signal) => {
    calls.push(pair);
    signals.push(signal);
    return handler(pair, signal);
  },
  getAiState: () => aiState(),
  remainingUsd: async () => remaining(),
  models: () => MODELS,
});

beforeEach(async () => {
  calls = [];
  signals = [];
  handler = () => ({ text: PLAIN, citations: [], costUsd: 0.02 });
  aiState = () => OK_STATE;
  remaining = () => 100;
  await db.prisma.seoAiVisibilityResult.deleteMany();
  await db.prisma.seoAiVisibilityRun.deleteMany();
  await db.prisma.seoAiPrompt.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (n = "a") => db.prisma.site.create({ data: { name: `Zorbix${n}`, domain: `site-${n}.test`, scopeValue: `site-${n}.test` } });
const mkPrompt = (siteId: string, text: string) => db.prisma.seoAiPrompt.create({ data: { siteId, text } });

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

/** Lit le registre partagé sur `globalThis` (même clé que le service). */
const registry = () =>
  (globalThis as unknown as Record<string, { active: Map<string, unknown>; starting: Set<string>; promptLocks: Map<string, unknown> }>)[svc.VISIBILITY_REGISTRY_KEY];

/** Site avec deux invites et un relevé STOPPED où un seul couple sur quatre est obtenu. */
async function siteWithStoppedRun(n = "a") {
  const site = await mkSite(n);
  const p1 = await mkPrompt(site.id, "Quel est le meilleur logiciel zorbix ?");
  const p2 = await mkPrompt(site.id, "Comment choisir un fournisseur zorbix ?");
  const run = await db.prisma.seoAiVisibilityRun.create({
    data: {
      siteId: site.id,
      models: JSON.stringify(MODELS),
      promptCount: 2,
      promptsSnapshot: JSON.stringify([p1, p2].map((p) => ({ id: p.id, text: p.text }))),
      state: "STOPPED",
      error: "Interrompu.",
    },
  });
  await db.prisma.seoAiVisibilityResult.create({ data: { runId: run.id, promptId: p1.id, promptText: p1.text, model: MODELS[0], state: "OK" } });
  return { site, run, prompts: [p1, p2] };
}

/** Le gestionnaire du modèle tel que `aiSearch` se comporte : il attend, et s'interrompt (AiError « aborted ») sur le signal. */
const abortableHandler = () => (_pair: RunnerPair, signal?: AbortSignal) =>
  new Promise<RunnerSearchResult>((_, reject) => {
    const abort = () => reject(new AiError("aborted", "La requête à l'IA a été annulée."));
    if (signal?.aborted) abort();
    signal?.addEventListener("abort", abort, { once: true });
  });

describe("lancement et reprise : un seul relevé à la fois par site", () => {
  it("deux reprises simultanées : une seule passe, l'autre 409 run_running ; seuls les couples manquants sont rejoués", async () => {
    const { site, run } = await siteWithStoppedRun();
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0.02 };
    };
    const [a, b] = await Promise.allSettled([svc.resumeRun(site.id, run.id, deps()), svc.resumeRun(site.id, run.id, deps())]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = (a.status === "rejected" ? a : b) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, code: "run_running" });
    g.open();
    await svc.waitForRun(run.id);
    expect(calls).toHaveLength(3); // 4 couples − 1 déjà obtenu, une seule fois
    expect(new Set(calls.map((c) => `${c.promptId}:${c.model}`)).size).toBe(3);
    expect(await db.prisma.seoAiVisibilityResult.count({ where: { runId: run.id } })).toBe(4);
    expect(await svc.getRun(site.id, run.id)).toMatchObject({ state: "DONE", succeeded: 4 });
  });

  it("lancement et reprise simultanés : un seul passe, l'autre 409 run_running", async () => {
    const { site, run } = await siteWithStoppedRun();
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0.02 };
    };
    const [start, resume] = await Promise.allSettled([svc.startRun(site.id, {}, deps()), svc.resumeRun(site.id, run.id, deps())]);
    expect([start.status, resume.status].sort()).toEqual(["fulfilled", "rejected"]);
    const rejected = (start.status === "rejected" ? start : resume) as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, code: "run_running" });
    const runningId = start.status === "fulfilled" ? start.value.id : run.id;
    expect(registry().active.size).toBe(1);
    g.open();
    await svc.waitForRun(runningId);
    expect(calls).toHaveLength(start.status === "fulfilled" ? 4 : 3);
    expect(await db.prisma.seoAiVisibilityRun.count()).toBe(start.status === "fulfilled" ? 2 : 1);
  });

  it("le verrou est libéré à toutes les sorties de la reprise (404, 409, 503, 402)", async () => {
    const { site, run } = await siteWithStoppedRun();
    const other = await mkSite("b");
    expect((await fail(svc.resumeRun(site.id, "inconnu", deps()))).status).toBe(404);
    expect((await fail(svc.resumeRun(other.id, run.id, deps()))).status).toBe(404);
    aiState = () => ({ configured: false, model: "x", message: "Pas de clé" });
    expect(await fail(svc.resumeRun(site.id, run.id, deps()))).toMatchObject({ status: 503, code: "not_configured" });
    aiState = () => OK_STATE;
    remaining = () => 0;
    expect(await fail(svc.resumeRun(site.id, run.id, deps()))).toMatchObject({ status: 402, code: "cap_reached" });
    remaining = () => 100;
    expect(registry().starting.size).toBe(0);

    await svc.resumeRun(site.id, run.id, deps());
    await svc.waitForRun(run.id);
    expect(await fail(svc.resumeRun(site.id, run.id, deps()))).toMatchObject({ status: 409, code: "run_done" });
    expect(registry().starting.size).toBe(0);
    expect(registry().active.size).toBe(0);
  });

  it("pendant une exécution : un relevé inconnu reste 404, un relevé connu est 409 run_running", async () => {
    const { site, run } = await siteWithStoppedRun();
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0 };
    };
    await svc.resumeRun(site.id, run.id, deps());
    expect((await fail(svc.resumeRun(site.id, "inconnu", deps()))).status).toBe(404);
    expect(await fail(svc.resumeRun(site.id, run.id, deps()))).toMatchObject({ status: 409, code: "run_running" });
    expect(await fail(svc.startRun(site.id, {}, deps()))).toMatchObject({ status: 409, code: "run_running" });
    g.open();
    await svc.waitForRun(run.id);
  });
});

describe("registre partagé sur globalThis", () => {
  it("un second exemplaire du module (rechargement) voit le relevé en cours et refuse un lancement", async () => {
    const { site, run } = await siteWithStoppedRun();
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0 };
    };
    await svc.resumeRun(site.id, run.id, deps());

    vi.resetModules();
    const svc2 = await import("./service");
    expect(svc2).not.toBe(svc);
    expect(svc2.VISIBILITY_REGISTRY_KEY).toBe(svc.VISIBILITY_REGISTRY_KEY);
    expect(svc2.isRunActive(run.id)).toBe(true);
    await expect(svc2.startRun(site.id, {}, deps())).rejects.toMatchObject({ status: 409, code: "run_running" });
    expect((await svc2.getRun(site.id, run.id)).cancellable).toBe(true);

    g.open();
    await svc2.waitForRun(run.id);
    expect(svc.isRunActive(run.id)).toBe(false);
  });
});

describe("invites : écritures concurrentes", () => {
  it("51 créations simultanées : 50 passent, la 51e est 409 prompts_full", async () => {
    const site = await mkSite();
    const results = await Promise.allSettled(Array.from({ length: 51 }, (_, i) => svc.createPrompt(site.id, { text: `Invite concurrente numéro ${i}` })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(50);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ status: 409, code: "prompts_full" });
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(50);
    expect(registry().promptLocks.size).toBe(0);
  });

  it("deux textes équivalents après normalisation (casse, accents) : un seul passe", async () => {
    const site = await mkSite();
    const results = await Promise.allSettled([
      svc.createPrompt(site.id, { text: "Où trouver un hôtel à Abidjan ?" }),
      svc.createPrompt(site.id, { text: "ou trouver un HOTEL a abidjan" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: "duplicate_prompt" });
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("deux modifications vers des textes équivalents : une seule passe", async () => {
    const site = await mkSite();
    const a = await svc.createPrompt(site.id, { text: "Première invite de test" });
    const b = await svc.createPrompt(site.id, { text: "Seconde invite de test" });
    const results = await Promise.allSettled([
      svc.updatePrompt(site.id, a.id, { text: "Invite commune élégante" }),
      svc.updatePrompt(site.id, b.id, { text: "INVITE commune elegante" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: "duplicate_prompt" });
    const keys = (await svc.listPrompts(site.id)).map((p) => promptKey(p.text));
    expect(new Set(keys).size).toBe(2);
  });

  it("import pendant des créations : total ≤ 50, aucun doublon, aucune erreur 500", async () => {
    const site = await mkSite();
    for (let i = 0; i < 42; i++) await mkPrompt(site.id, `Invite existante numéro ${i}`);
    for (let i = 0; i < 6; i++) {
      await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query: `mot clé suivi ${i}`, status: "TRACKED" } });
    }
    // Créations qui recoupent les invites tirées des mots-clés (même clé normalisée) et d'autres nouvelles.
    const creations = [
      ...Array.from({ length: 4 }, (_, i) => svc.createPrompt(site.id, { text: `quelles sont les meilleures options pour : MOT CLÉ SUIVI ${i}` })),
      ...Array.from({ length: 4 }, (_, i) => svc.createPrompt(site.id, { text: `Nouvelle invite manuelle ${i}` })),
    ];
    const results = await Promise.allSettled([svc.importKeywordPrompts(site.id), ...creations]);
    for (const r of results) {
      if (r.status === "rejected") {
        expect(r.reason).toBeInstanceOf(HttpError);
        expect(r.reason).toMatchObject({ status: 409 });
        expect(["prompts_full", "duplicate_prompt"]).toContain((r.reason as { code: string }).code);
      }
    }
    const rows = await db.prisma.seoAiPrompt.findMany({ where: { siteId: site.id } });
    expect(rows.length).toBeLessThanOrEqual(50);
    expect(rows.length).toBe(50); // 42 + 6 + 8 candidats (dont 4 doublons des mots-clés) : la place est entièrement prise
    expect(new Set(rows.map((r) => promptKey(r.text))).size).toBe(rows.length);
    expect(registry().promptLocks.size).toBe(0);
  });

  it("violation de la contrainte unique (écriture hors de ce processus) : 409 duplicate_prompt, jamais 500", async () => {
    const site = await mkSite();
    await mkPrompt(site.id, "Invite écrite par un autre processus");
    // Simule une écriture concurrente invisible lors de la relecture : la base refuse le doublon exact (P2002).
    const spy = vi.spyOn(db.prisma.seoAiPrompt, "findMany").mockResolvedValueOnce([]);
    try {
      expect(await fail(svc.createPrompt(site.id, { text: "Invite écrite par un autre processus" }))).toMatchObject({ status: 409, code: "duplicate_prompt" });
      expect(spy).toHaveBeenCalledTimes(1); // la relecture n'a rien vu : c'est bien la base qui a refusé
    } finally {
      spy.mockRestore();
    }
    expect(await db.prisma.seoAiPrompt.count({ where: { siteId: site.id } })).toBe(1);
  });
});

describe("annulation", () => {
  it("pendant un appel au modèle : signal transmis, relevé STOPPED « annulé » reprenable, rien d'enregistré pour l'appel coupé", async () => {
    const site = await mkSite();
    await mkPrompt(site.id, "Quel est le meilleur logiciel zorbix ?");
    handler = abortableHandler();
    const started = await svc.startRun(site.id, {}, deps());
    expect(started).toMatchObject({ state: "RUNNING", cancellable: true, resumable: false });
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    const cancelled = await svc.cancelRun(site.id, started.id);
    expect(signals[0]?.aborted).toBe(true);
    expect(cancelled).toMatchObject({ state: "STOPPED", cancellable: false, resumable: true, succeeded: 0, failed: 0 });
    expect(cancelled.message).toMatch(/annulé/i);
    expect(cancelled.message).toMatch(/reprendre/);
    expect(svc.isRunActive(started.id)).toBe(false);
    const row = await db.prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: started.id } });
    expect(row.state).toBe("STOPPED");
    expect(await db.prisma.seoAiVisibilityResult.count({ where: { runId: started.id } })).toBe(0);

    // déjà arrêté : plus rien à annuler ; la reprise rejoue tout ce qui manque
    expect(await fail(svc.cancelRun(site.id, started.id))).toMatchObject({ status: 409, code: "run_not_running" });
    handler = () => ({ text: PLAIN, citations: [], costUsd: 0.01 });
    calls = [];
    await svc.resumeRun(site.id, started.id, deps());
    await svc.waitForRun(started.id);
    expect(calls).toHaveLength(2);
    expect(await svc.getRun(site.id, started.id)).toMatchObject({ state: "DONE", succeeded: 2 });
  });

  it("modèle qui ignore le signal : la réponse payée est gardée, le relevé s'arrête avant l'appel suivant", async () => {
    const site = await mkSite();
    await mkPrompt(site.id, "Quel est le meilleur logiciel zorbix ?");
    const g = gate();
    handler = async () => {
      await g.promise;
      return { text: PLAIN, citations: [], costUsd: 0.02 };
    };
    const started = await svc.startRun(site.id, {}, deps());
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    const pending = svc.cancelRun(site.id, started.id);
    g.open();
    const cancelled = await pending;
    expect(calls).toHaveLength(1);
    expect(cancelled).toMatchObject({ state: "STOPPED", succeeded: 1, resumable: true, cancellable: false });
    expect(cancelled.costUsd).toBeCloseTo(0.02, 6);
  });

  it("404 : relevé inconnu ou d'un autre site ; 409 run_not_running : terminé ou orphelin", async () => {
    const site = await mkSite();
    const other = await mkSite("b");
    await mkPrompt(site.id, "Quel est le meilleur logiciel zorbix ?");
    handler = abortableHandler();
    const started = await svc.startRun(site.id, {}, deps());
    expect((await fail(svc.cancelRun(site.id, "inconnu"))).status).toBe(404);
    expect((await fail(svc.cancelRun(other.id, started.id))).status).toBe(404);
    expect(svc.isRunActive(started.id)).toBe(true); // l'autre site n'a rien annulé
    await svc.cancelRun(site.id, started.id);

    const orphan = await db.prisma.seoAiVisibilityRun.create({ data: { siteId: site.id, models: JSON.stringify(MODELS), promptCount: 1, state: "RUNNING" } });
    expect(await fail(svc.cancelRun(site.id, orphan.id))).toMatchObject({ status: 409, code: "run_not_running" });
    expect((await svc.getRun(site.id, orphan.id)).cancellable).toBe(false);
  });
});
