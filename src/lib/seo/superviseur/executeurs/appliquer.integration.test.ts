import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecommendationKind } from "../types";
import { ApplyError, DejaEnCours, PlafondAtteint, PrerequisManquant, type ExecContext, type ExecOutcome, type Executor } from "./types";

/** « Appliquer » : orchestration contre une VRAIE base SQLite temporaire, avec des exécuteurs factices (aucun appel externe). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let ap: typeof import("./appliquer");
let journal: typeof import("../journal");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-appliquer-"));
  const url = toUrl(join(dir, "appliquer.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  ap = await import("./appliquer");
  journal = await import("../journal");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.site.deleteMany();
});

async function mkReco(kind: RecommendationKind, opts: { status?: string; archived?: boolean } = {}) {
  const site = await db.prisma.site.create({
    data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...(opts.archived ? { archivedAt: new Date() } : {}) },
  });
  return db.prisma.seoRecommendation.create({
    data: { siteId: site.id, source: "AUDIT", fingerprint: "fp-" + Math.random(), title: "Ajouter une balise titre", kind, status: opts.status ?? "PROPOSED" },
  });
}

interface FakeOptions {
  check?: () => Promise<void>;
  run?: (ctx: ExecContext) => Promise<ExecOutcome>;
  background?: boolean;
}
function fake(kind: RecommendationKind, o: FakeOptions = {}) {
  const run = vi.fn(o.run ?? (async (): Promise<ExecOutcome> => ({ type: "done", summary: "Fait." })));
  const check = vi.fn(o.check ?? (async () => undefined));
  const executor: Executor = { kind, background: o.background, check, run };
  return { executor, run, check };
}

const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;
const refusal = async (p: Promise<unknown>): Promise<ApplyError> => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApplyError);
  return err as ApplyError;
};

describe("applyRecommendation : issues normales", () => {
  it("PROPOSED -> approuvée, exécutée, DONE ; journal et coût enregistrés", async () => {
    const reco = await mkReco("EXTERNAL_AUTO");
    const f = fake("EXTERNAL_AUTO", {
      run: async (ctx) => {
        await ctx.log("étape intermédiaire");
        return { type: "done", summary: "Audit mis en file.", costUsd: 0.12 };
      },
    });
    const res = await ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: f.executor } });
    expect(res.ok).toBe(true);
    expect(res.status).toBe("DONE");
    expect(f.check).toHaveBeenCalledTimes(2); // avant le verrou, puis rejoué juste après
    expect(f.run).toHaveBeenCalledTimes(1);
    const row = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(row.status).toBe("DONE");
    expect(row.decidedAt).not.toBeNull();
    const runs = await journal.listActionRuns(reco.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: res.actionRunId, status: "SUCCEEDED", costUsd: 0.12, kind: "EXTERNAL_AUTO" });
    expect(runs[0].log).toContain("Application demandée");
    expect(runs[0].log).toContain("étape intermédiaire");
    expect(runs[0].log).toContain("Audit mis en file.");
  });

  it("résultat « en attente » : la recommandation reste IN_PROGRESS, l'exécution est réussie", async () => {
    const reco = await mkReco("EXTERNAL_MANUAL");
    const f = fake("EXTERNAL_MANUAL", { run: async () => ({ type: "waiting", summary: "Marche à suivre prête." }) });
    const res = await ap.applyRecommendation(reco.id, { executors: { EXTERNAL_MANUAL: f.executor } });
    expect(res.status).toBe("IN_PROGRESS");
    expect(await statusOf(reco.id)).toBe("IN_PROGRESS");
    expect((await journal.listActionRuns(reco.id))[0]).toMatchObject({ status: "SUCCEEDED" });
  });

  it("keepActionRunOpen (CODE) : l'exécution reste en cours jusqu'au retour du run", async () => {
    const reco = await mkReco("CODE");
    const f = fake("CODE", { run: async () => ({ type: "waiting", summary: "Demande confiée à Claude.", keepActionRunOpen: true }) });
    const res = await ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } });
    expect(res.status).toBe("IN_PROGRESS");
    const [run] = await journal.listActionRuns(reco.id);
    expect(run.status).toBe("RUNNING");
    expect(run.log).toContain("Demande confiée à Claude.");
  });

  describe("origine de la demande", () => {
    const codeFake = () => {
      let runId = "";
      const f = fake("CODE", {
        run: async (ctx) => {
          const run = await db.prisma.claudeRun.create({ data: { title: "SEO : test" } });
          runId = run.id;
          await db.prisma.seoRecommendation.update({ where: { id: ctx.rec.id }, data: { claudeRunId: run.id } });
          return { type: "waiting", summary: "Demande confiée à Claude.", keepActionRunOpen: true };
        },
      });
      return { ...f, runId: () => runId };
    };

    it("par défaut (une personne) : le journal ne mentionne pas l'autopilote et le run Claude n'est pas marqué automatique", async () => {
      const reco = await mkReco("CODE");
      const f = codeFake();
      await ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } });
      const [run] = await journal.listActionRuns(reco.id);
      expect(run.log).toContain("Application demandée :");
      expect(run.log).not.toContain("autopilote");
      expect((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: f.runId() } })).auto).toBe(false);
      await db.prisma.claudeRun.deleteMany();
    });

    it("AUTOPILOT : l'origine est tracée dans le journal et le run Claude d'une modification du site est marqué automatique", async () => {
      const reco = await mkReco("CODE");
      const f = codeFake();
      await ap.applyRecommendation(reco.id, { executors: { CODE: f.executor }, origin: "AUTOPILOT" });
      const [run] = await journal.listActionRuns(reco.id);
      expect(run.log).toContain("Application demandée par l'autopilote");
      expect((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: f.runId() } })).auto).toBe(true);
      expect(f.run.mock.calls[0][0].origin).toBe("AUTOPILOT");
      await db.prisma.claudeRun.deleteMany();
    });

    it("AUTOPILOT, autre type que CODE : tracé dans le journal, aucun run marqué", async () => {
      const reco = await mkReco("EXTERNAL_AUTO");
      const f = fake("EXTERNAL_AUTO");
      await ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: f.executor }, origin: "AUTOPILOT" });
      expect((await journal.listActionRuns(reco.id))[0].log).toContain("par l'autopilote");
    });
  });

  it("APPROVED (plafond levé) est accepté sans nouvelle approbation", async () => {
    const reco = await mkReco("EXTERNAL_AUTO", { status: "APPROVED" });
    const f = fake("EXTERNAL_AUTO");
    expect((await ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: f.executor } })).status).toBe("DONE");
  });
});

describe("applyRecommendation : échecs", () => {
  it("une erreur d'exécution passe la recommandation en FAILED, secret masqué, puis « Réessayer » fonctionne", async () => {
    const reco = await mkReco("WORDPRESS_DRAFT");
    const bad = fake("WORDPRESS_DRAFT", {
      run: async () => {
        throw new Error("WordPress a refusé l'envoi (token=abcdef1234567890abcdef)");
      },
    });
    const res = await ap.applyRecommendation(reco.id, { executors: { WORDPRESS_DRAFT: bad.executor } });
    expect(res.status).toBe("FAILED");
    const row = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(row.lastError).toContain("WordPress a refusé l'envoi");
    expect(row.lastError).not.toContain("abcdef1234567890abcdef");
    const [run] = await journal.listActionRuns(reco.id);
    expect(run.status).toBe("FAILED");
    expect(run.log).not.toContain("abcdef1234567890abcdef");

    const good = fake("WORDPRESS_DRAFT");
    const retry = await ap.applyRecommendation(reco.id, { executors: { WORDPRESS_DRAFT: good.executor } });
    expect(retry.status).toBe("DONE");
    expect((await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } })).lastError).toBeNull();
    expect(await journal.listActionRuns(reco.id)).toHaveLength(2);
  });

  it("prérequis manquant : 422, FAILED avec le message, exécution échouée, run jamais lancé", async () => {
    const reco = await mkReco("CODE");
    const f = fake("CODE", {
      check: async () => {
        throw new PrerequisManquant("Reliez d'abord le dépôt du site.");
      },
    });
    const err = await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
    expect(err.httpStatus).toBe(422);
    expect(err.code).toBe("PREREQUIS_MANQUANT");
    expect(err.message).toBe("Reliez d'abord le dépôt du site.");
    expect(f.run).not.toHaveBeenCalled();
    const row = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(row.status).toBe("FAILED");
    expect(row.lastError).toBe("Reliez d'abord le dépôt du site.");
    const [run] = await journal.listActionRuns(reco.id);
    expect(run).toMatchObject({ id: err.actionRunId, status: "FAILED" });
  });

  it("plafond atteint : 422, la recommandation reste APPROVED, exécution annulée ; relancée après, elle part", async () => {
    const reco = await mkReco("CODE");
    let full = true;
    const f = fake("CODE", {
      check: async () => {
        if (full) throw new PlafondAtteint("5 pull requests déjà ouvertes (plafond 5).");
      },
      run: async () => ({ type: "waiting", summary: "Confié.", keepActionRunOpen: true }),
    });
    const err = await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
    expect(err).toMatchObject({ httpStatus: 422, code: "PLAFOND_ATTEINT" });
    expect(f.run).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("APPROVED");
    const [held] = await journal.listActionRuns(reco.id);
    expect(held.status).toBe("CANCELLED");
    expect(held.log).toContain("plafond 5");

    full = false;
    expect((await ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } })).status).toBe("IN_PROGRESS");
    expect(f.run).toHaveBeenCalledTimes(1);
  });

  it("plafonds rejoués après le verrou : s'ils sont dépassés entre-temps, le verrou est relâché (APPROVED) et rien n'est exécuté", async () => {
    const reco = await mkReco("CODE");
    let calls = 0;
    const f = fake("CODE", {
      check: async () => {
        calls += 1;
        if (calls === 2) throw new PlafondAtteint("Une autre recommandation vient de prendre la dernière place.");
      },
    });
    const err = await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
    expect(err).toMatchObject({ httpStatus: 422, code: "PLAFOND_ATTEINT" });
    expect(f.run).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("APPROVED");
    const runs = await journal.listActionRuns(reco.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: "CANCELLED", id: err.actionRunId });
  });

  describe("relâchement du verrou par la transition officielle", () => {
    const plafondSecond = () => {
      let calls = 0;
      return fake("CODE", {
        check: async () => {
          calls += 1;
          if (calls === 2) throw new PlafondAtteint("Plafond atteint entre-temps.");
        },
      });
    };

    it("relâchement normal : retour APPROVED, la date de décision d'origine est conservée", async () => {
      const reco = await mkReco("CODE", { status: "APPROVED" });
      const decided = new Date("2026-09-01T08:00:00.000Z");
      await db.prisma.seoRecommendation.update({ where: { id: reco.id }, data: { decidedAt: decided } });
      await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: plafondSecond().executor } }));
      const after = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
      expect(after.status).toBe("APPROVED");
      expect(after.decidedAt?.toISOString()).toBe(decided.toISOString());
    });

    it("échec de base puis nouvelle tentative réussie : APPROVED", async () => {
      const reco = await mkReco("CODE", { status: "APPROVED" });
      const f = plafondSecond();
      const real = db.prisma.seoRecommendation.updateMany.bind(db.prisma.seoRecommendation);
      let n = 0;
      const spy = vi.spyOn(db.prisma.seoRecommendation, "updateMany").mockImplementation(((args: never) => {
        n += 1;
        // 1re écriture : le verrou (réel) ; 2e : le relâchement, en erreur ; 3e : la nouvelle tentative (réelle).
        if (n === 2) return Promise.reject(new Error("disque occupé")) as never;
        return real(args) as never;
      }) as never);
      try {
        await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
      } finally {
        spy.mockRestore();
      }
      expect(await statusOf(reco.id)).toBe("APPROVED");
    });

    it("deux échecs de base : FAILED tenté (jamais IN_PROGRESS)", async () => {
      const reco = await mkReco("CODE", { status: "APPROVED" });
      const f = plafondSecond();
      const real = db.prisma.seoRecommendation.updateMany.bind(db.prisma.seoRecommendation);
      let n = 0;
      const spy = vi.spyOn(db.prisma.seoRecommendation, "updateMany").mockImplementation(((args: never) => {
        n += 1;
        if (n === 2 || n === 3) return Promise.reject(new Error("disque occupé")) as never;
        return real(args) as never;
      }) as never);
      try {
        await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
      } finally {
        spy.mockRestore();
      }
      expect(await statusOf(reco.id)).toBe("FAILED");
    });

    it("échec total : erreur journalisée, aucune exception, laissé à la reprise", async () => {
      const reco = await mkReco("CODE", { status: "APPROVED" });
      const f = plafondSecond();
      const real = db.prisma.seoRecommendation.updateMany.bind(db.prisma.seoRecommendation);
      let n = 0;
      const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const spy = vi.spyOn(db.prisma.seoRecommendation, "updateMany").mockImplementation(((args: never) => {
        n += 1;
        if (n >= 2) return Promise.reject(new Error("base hors service")) as never;
        return real(args) as never;
      }) as never);
      try {
        await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
        expect(err).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
        err.mockRestore();
      }
      expect(await statusOf(reco.id)).toBe("IN_PROGRESS");
    });
  });

  it("Réessayer (FAILED vers APPROVED) vide le suivi de l'ancienne tentative", async () => {
    const reco = await mkReco("WORDPRESS_DRAFT", { status: "FAILED" });
    await db.prisma.seoRecommendation.update({
      where: { id: reco.id },
      data: { lastError: "boum", prUrl: "https://github.com/a/b/pull/3", prNumber: 3, prState: "OPEN", ciState: "FAILURE", hasConflicts: true, integrationBranch: "x" },
    });
    const f = fake("WORDPRESS_DRAFT");
    await ap.applyRecommendation(reco.id, { executors: { WORDPRESS_DRAFT: f.executor } });
    const after = await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id: reco.id } });
    expect(after).toMatchObject({ status: "DONE", lastError: null, prUrl: null, prNumber: null, prState: null, ciState: null, hasConflicts: null, integrationBranch: null });
  });

  it("run précédent encore en file ou en cours : 409, rien n'est lancé ni écrit dans le journal", async () => {
    const reco = await mkReco("CODE");
    const f = fake("CODE", {
      check: async () => {
        throw new DejaEnCours("Le run Claude précédent est encore en cours.");
      },
    });
    expect(await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }))).toMatchObject({ httpStatus: 409, code: "DEJA_EN_COURS" });
    expect(f.run).not.toHaveBeenCalled();
    expect(await journal.listActionRuns(reco.id)).toHaveLength(0);
  });

  it("échec de contrôle : la recommandation n'est mise en FAILED que si son statut est encore celui attendu", async () => {
    const reco = await mkReco("CODE");
    const f = fake("CODE", {
      check: async () => {
        // Entre-temps, une autre action a rejeté la recommandation : on ne doit pas la ramener en échec.
        await db.prisma.seoRecommendation.update({ where: { id: reco.id }, data: { status: "DISMISSED" } });
        throw new PrerequisManquant("Reliez d'abord le dépôt.");
      },
    });
    expect(await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }))).toMatchObject({ httpStatus: 422 });
    expect(await statusOf(reco.id)).toBe("DISMISSED");
  });

  it("site archivé : 422 sans rien changer", async () => {
    const reco = await mkReco("EXTERNAL_AUTO", { archived: true });
    const f = fake("EXTERNAL_AUTO");
    const err = await refusal(ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: f.executor } }));
    expect(err).toMatchObject({ httpStatus: 422, code: "PREREQUIS_MANQUANT" });
    expect(f.check).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe("PROPOSED");
  });
});

describe("applyRecommendation : refus propres", () => {
  it("introuvable : 404", async () => {
    expect(await refusal(ap.applyRecommendation("inconnue"))).toMatchObject({ httpStatus: 404, code: "INTROUVABLE" });
  });

  it.each(["DISMISSED", "DONE", "MERGED", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE"])("statut %s : refusé (409) sans rien exécuter", async (status) => {
    const reco = await mkReco("CODE", { status });
    const f = fake("CODE");
    const err = await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: f.executor } }));
    expect(err).toMatchObject({ httpStatus: 409, code: "STATUT_REFUSE" });
    expect(f.check).not.toHaveBeenCalled();
    expect(await statusOf(reco.id)).toBe(status);
    expect(await journal.listActionRuns(reco.id)).toHaveLength(0);
  });

  it("déjà en cours : 409", async () => {
    const reco = await mkReco("CODE", { status: "IN_PROGRESS" });
    expect(await refusal(ap.applyRecommendation(reco.id, { executors: { CODE: fake("CODE").executor } }))).toMatchObject({
      httpStatus: 409,
      code: "DEJA_EN_COURS",
    });
  });

  it("double clic simultané : une seule exécution, l'autre appel reçoit 409", async () => {
    const reco = await mkReco("EXTERNAL_AUTO");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const f = fake("EXTERNAL_AUTO", {
      run: async () => {
        await gate;
        return { type: "done", summary: "Fait." };
      },
    });
    const settled = Promise.allSettled([
      ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: f.executor } }),
      ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: f.executor } }),
    ]);
    await new Promise((r) => setTimeout(r, 150)); // le perdant a eu le temps d'être refusé pendant que le gagnant attend
    release();
    const outcomes = await settled;
    const ok = outcomes.filter((o) => o.status === "fulfilled");
    const ko = outcomes.filter((o): o is PromiseRejectedResult => o.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(ko).toHaveLength(1);
    expect(ko[0].reason).toBeInstanceOf(ApplyError);
    expect((ko[0].reason as ApplyError).httpStatus).toBe(409);
    expect(f.run).toHaveBeenCalledTimes(1);
    expect(await journal.listActionRuns(reco.id)).toHaveLength(1);
  });

  it("deux appels successifs sur une exécution en tâche de fond : le second reçoit 409", async () => {
    const reco = await mkReco("WORDPRESS_DRAFT");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const f = fake("WORDPRESS_DRAFT", {
      background: true,
      run: async () => {
        await gate;
        return { type: "done", summary: "Brouillon prêt." };
      },
    });
    const first = await ap.applyRecommendation(reco.id, { executors: { WORDPRESS_DRAFT: f.executor } });
    expect(first.status).toBe("IN_PROGRESS");
    expect(await statusOf(reco.id)).toBe("IN_PROGRESS");
    expect(await refusal(ap.applyRecommendation(reco.id, { executors: { WORDPRESS_DRAFT: f.executor } }))).toMatchObject({ httpStatus: 409, code: "DEJA_EN_COURS" });
    release();
    await first.completion;
    expect(await statusOf(reco.id)).toBe("DONE");
    expect(f.run).toHaveBeenCalledTimes(1);
  });
});

describe("markRecommendationDone", () => {
  it("EXTERNAL_MANUAL en cours -> DONE, trace dans le journal", async () => {
    const reco = await mkReco("EXTERNAL_MANUAL", { status: "IN_PROGRESS" });
    const res = await ap.markRecommendationDone(reco.id);
    expect(res.recommendation.status).toBe("DONE");
    const [run] = await journal.listActionRuns(reco.id);
    expect(run).toMatchObject({ id: res.actionRunId, status: "SUCCEEDED" });
    expect(run.log).toContain("Marquée comme faite");
  });

  it("brouillon WordPress resté en cours (document pré-rempli) -> DONE ; APPROVED accepté aussi", async () => {
    const a = await mkReco("WORDPRESS_DRAFT", { status: "IN_PROGRESS" });
    expect((await ap.markRecommendationDone(a.id)).recommendation.status).toBe("DONE");
    const b = await mkReco("EXTERNAL_MANUAL", { status: "APPROVED" });
    expect((await ap.markRecommendationDone(b.id)).recommendation.status).toBe("DONE");
  });

  it("relevé automatique qui ne se relance pas à la demande (positions) : peut être marqué fait", async () => {
    const auto = await mkReco("EXTERNAL_AUTO", { status: "IN_PROGRESS" });
    expect((await ap.markRecommendationDone(auto.id)).recommendation.status).toBe("DONE");
  });

  it("refus : type CODE (409), statut inadapté (409), exécution en cours (409), introuvable (404)", async () => {
    const code = await mkReco("CODE", { status: "IN_PROGRESS" });
    expect(await refusal(ap.markRecommendationDone(code.id))).toMatchObject({ httpStatus: 409, code: "TYPE_REFUSE" });
    const proposed = await mkReco("EXTERNAL_MANUAL");
    expect(await refusal(ap.markRecommendationDone(proposed.id))).toMatchObject({ httpStatus: 409, code: "STATUT_REFUSE" });
    const busy = await mkReco("WORDPRESS_DRAFT", { status: "IN_PROGRESS" });
    await journal.startActionRun(busy.id, "WORDPRESS_DRAFT");
    expect(await refusal(ap.markRecommendationDone(busy.id))).toMatchObject({ httpStatus: 409, code: "DEJA_EN_COURS" });
    expect(await refusal(ap.markRecommendationDone("inconnue"))).toMatchObject({ httpStatus: 404 });
  });
});

describe("getRecommendationJournal", () => {
  it("rend la recommandation et ses exécutions ; 404 sinon", async () => {
    const reco = await mkReco("EXTERNAL_AUTO");
    await ap.applyRecommendation(reco.id, { executors: { EXTERNAL_AUTO: fake("EXTERNAL_AUTO").executor } });
    const res = await ap.getRecommendationJournal(reco.id);
    expect(res.recommendation.id).toBe(reco.id);
    expect(res.runs).toHaveLength(1);
    expect(await refusal(ap.getRecommendationJournal("inconnue"))).toMatchObject({ httpStatus: 404 });
  });
});
