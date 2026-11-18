import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Retour d'un run Claude et reprise, contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

import { NO_CHANGE_PREFIX, NO_CHANGE_UNCONFIRMED_PREFIX } from "../types";
import { RETRY_PENDING_PREFIX, TRANSIENT_LOG_PREFIX } from "./echecs";

let dir: string;
let db: typeof import("@/lib/db");
let retour: typeof import("./retour-run");
let reprise: typeof import("./reprise");
let journal: typeof import("../journal");
let plafonds: typeof import("./plafonds");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-retour-"));
  const url = toUrl(join(dir, "retour.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  retour = await import("./retour-run");
  reprise = await import("./reprise");
  journal = await import("../journal");
  plafonds = await import("./plafonds");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function reset(): Promise<void> {
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.seoAutopilot.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.project.deleteMany();
}

beforeEach(reset);

interface Setup {
  siteId: string;
  recId: string;
  runId: string;
  actionRunId: string;
}

async function setup(opts: {
  runStatus?: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "STOPPED";
  prUrl?: string | null;
  error?: string | null;
  summary?: string | null;
  costUsd?: number | null;
  recStatus?: string;
  kind?: string;
  startedAt?: Date;
  withRun?: boolean;
}): Promise<Setup> {
  const project = await db.prisma.project.create({ data: { name: "Projet" } });
  const site = await db.prisma.site.create({ data: { name: "exemple.com", domain: "exemple.com", scopeValue: "exemple.com", umamiWebsiteId: "umami-1" } });
  const run = await db.prisma.claudeRun.create({
    data: {
      projectId: project.id,
      repo: "acme/site",
      title: "SEO : test",
      status: opts.runStatus ?? "SUCCESS",
      prUrl: opts.prUrl ?? null,
      error: opts.error ?? null,
      summary: opts.summary ?? null,
      costUsd: opts.costUsd ?? null,
    },
  });
  const rec = await db.prisma.seoRecommendation.create({
    data: {
      siteId: site.id,
      source: "AUDIT",
      fingerprint: "fp-" + Math.random(),
      title: "Test",
      kind: opts.kind ?? "CODE",
      status: opts.recStatus ?? "IN_PROGRESS",
      claudeRunId: opts.withRun === false ? null : run.id,
    },
  });
  const action = await journal.startActionRun(rec.id, (opts.kind ?? "CODE") as "CODE", opts.startedAt ?? new Date());
  return { siteId: site.id, recId: rec.id, runId: run.id, actionRunId: action.id };
}

const rec = (id: string) => db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } });
const action = (id: string) => db.prisma.seoActionRun.findUniqueOrThrow({ where: { id } });

describe("onClaudeRunFinished", () => {
  it.each(["PR_REVIEW", "PR_FIX", "SEO_AUDIT"] as const)("ignore la fin d'un run %s : la recommandation et l'exécution ne bougent pas", async (kind) => {
    const s = await setup({ prUrl: "https://github.com/acme/site/pull/42", costUsd: 0.5 });
    await db.prisma.claudeRun.update({ where: { id: s.runId }, data: { kind } });
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toMatchObject({ status: "IN_PROGRESS", prUrl: null });
    expect((await action(s.actionRunId)).status).toBe("RUNNING");
  });

  it("PR ouverte : PR_OPEN, numéro, exécution réussie avec coût", async () => {
    const s = await setup({ prUrl: "https://github.com/acme/site/pull/42", costUsd: 0.37 });
    await db.prisma.seoRecommendation.update({ where: { id: s.recId }, data: { lastError: "ancienne erreur" } });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r).toMatchObject({ status: "PR_OPEN", prUrl: "https://github.com/acme/site/pull/42", prNumber: 42, prState: "OPEN", lastError: null });
    const a = await action(s.actionRunId);
    expect(a.status).toBe("SUCCEEDED");
    expect(a.costUsd).toBe(0.37);
    expect(a.finishedAt).not.toBeNull();
  });

  it("adresse sans numéro : PR_OPEN avec le lien, sans numéro", async () => {
    const s = await setup({ prUrl: "https://github.com/acme/site/compare/claude-issue-3" });
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toMatchObject({ status: "PR_OPEN", prNumber: null, prState: "OPEN", prUrl: "https://github.com/acme/site/compare/claude-issue-3" });
  });

  it("run en échec : FAILED avec l'erreur", async () => {
    const s = await setup({ runStatus: "FAILED", error: "build cassé", costUsd: 0.1 });
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toMatchObject({ status: "FAILED", lastError: "Le run Claude a échoué : build cassé" });
    expect((await action(s.actionRunId)).status).toBe("FAILED");
    expect((await action(s.actionRunId)).costUsd).toBe(0.1);
  });

  it("run en échec sans cause : cause inconnue", async () => {
    const s = await setup({ runStatus: "FAILED" });
    await retour.onClaudeRunFinished(s.runId);
    expect((await rec(s.recId)).lastError).toBe("Le run Claude a échoué : cause inconnue");
  });

  it("run arrêté : FAILED", async () => {
    const s = await setup({ runStatus: "STOPPED" });
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toMatchObject({ status: "FAILED", lastError: "Le run Claude a été arrêté avant la fin." });
  });

  it("succès sans PR : RESOLVED avec le motif, exécution réussie", async () => {
    const s = await setup({ runStatus: "SUCCESS", prUrl: null, costUsd: 0.2 });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("RESOLVED");
    // Sans marqueur « RIEN À MODIFIER » : préfixe distinct, donc pas de garde de réouverture.
    expect(r.lastError?.startsWith(NO_CHANGE_UNCONFIRMED_PREFIX)).toBe(true);
    expect(r.lastError?.startsWith(NO_CHANGE_PREFIX)).toBe(false);
    const a = await action(s.actionRunId);
    expect(a.status).toBe("SUCCEEDED");
    expect(a.costUsd).toBe(0.2);
  });

  it("succès sans PR avec résumé : le motif de Claude est affiché", async () => {
    const s = await setup({ runStatus: "SUCCESS", summary: "RIEN À MODIFIER : la balise canonique existe déjà" });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("RESOLVED");
    expect(r.lastError).toBe(`${NO_CHANGE_PREFIX} : la balise canonique existe déjà`);
    expect((await action(s.actionRunId)).log).toContain("la balise canonique existe déjà");
  });

  it("« terminé en erreur (success) » avec « 502 » seulement dans le résumé libre : échec définitif (pas de reprise)", async () => {
    const s = await setup({ runStatus: "FAILED", error: "Claude a terminé en erreur (success)", summary: "Le site renvoie une erreur 502 sur la page" });
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toMatchObject({ status: "FAILED" });
  });

  it("sous-type error_max_turns : définitif même si un événement d'erreur parle de 502", async () => {
    const s = await setup({ runStatus: "FAILED", error: "Claude a terminé en erreur (error_max_turns)" });
    await db.prisma.claudeRunEvent.create({ data: { runId: s.runId, seq: 1, kind: "tool_result", title: "curl", detail: "HTTP 502", isError: true } });
    await retour.onClaudeRunFinished(s.runId);
    expect((await rec(s.recId)).status).toBe("FAILED");
  });

  it("« terminé en erreur (success) » avec résumé : la cause est affichée", async () => {
    const s = await setup({ runStatus: "FAILED", error: "Claude a terminé en erreur (success)", summary: "Le build a échoué sur le type de Foo" });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("FAILED");
    expect(r.lastError?.startsWith("Le run Claude a échoué : ")).toBe(true);
    expect(r.lastError).toContain("Le build a échoué sur le type de Foo");
    expect(r.lastError).not.toContain("(success)");
  });

  it("« terminé en erreur (success) » sans résumé : le dernier événement en erreur est affiché", async () => {
    const s = await setup({ runStatus: "FAILED", error: "Claude a terminé en erreur (success)" });
    await db.prisma.claudeRunEvent.createMany({
      data: [
        { runId: s.runId, seq: 1, kind: "tool_result", title: "bash: npm test", detail: "ancienne erreur", isError: true },
        { runId: s.runId, seq: 2, kind: "tool_result", title: "bash: npm run build", detail: "Type error dans Foo.ts", isError: true },
        { runId: s.runId, seq: 3, kind: "text", title: "ok", isError: false },
      ],
    });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("FAILED");
    expect(r.lastError).toContain("Type error dans Foo.ts");
    expect(r.lastError).not.toContain("ancienne erreur");
    expect(r.lastError).not.toContain("(success)");
  });

  it("échec passager au 1er essai : APPROVED en attente de reprise, exécution FAILED au journal « Échec passager »", async () => {
    const s = await setup({ runStatus: "FAILED", error: "GraphQL: Something went wrong", costUsd: 0.3 });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("APPROVED");
    expect(r.lastError?.startsWith(RETRY_PENDING_PREFIX)).toBe(true);
    const a = await action(s.actionRunId);
    expect(a.status).toBe("FAILED");
    expect(a.log).toMatch(new RegExp(`Z ${TRANSIENT_LOG_PREFIX}`));
    expect(a.costUsd).toBe(0.3);
  });

  it("échec passager avec déjà 2 échecs passagers journalisés : FAILED, reprises épuisées", async () => {
    const s = await setup({ runStatus: "FAILED", error: "HTTP 502 Bad Gateway" });
    for (let i = 0; i < 2; i++) {
      const old = await journal.startActionRun(s.recId, "CODE", new Date());
      await journal.finishActionRun(old.id, { status: "FAILED", log: `${TRANSIENT_LOG_PREFIX} (reprise automatique ${i + 1}/2 prévue) : 502` });
    }
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("FAILED");
    expect(r.lastError?.startsWith(TRANSIENT_LOG_PREFIX)).toBe(true);
    expect(r.lastError).toContain("reprises automatiques n'ont pas suffi");
    expect((await action(s.actionRunId)).log).toMatch(new RegExp(`Z ${TRANSIENT_LOG_PREFIX}`));
  });

  it("husky : FAILED avec un message explicite", async () => {
    const s = await setup({ runStatus: "FAILED", error: "husky - pre-commit hook exited with code 1" });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.status).toBe("FAILED");
    expect(r.lastError).toContain("contrôle de qualité du dépôt (husky");
    expect((await action(s.actionRunId)).status).toBe("FAILED");
  });

  it("échec définitif : FAILED, message « Le run Claude a échoué : … » inchangé", async () => {
    const s = await setup({ runStatus: "FAILED", error: "remote: GH006 protected branch hook declined" });
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toMatchObject({ status: "FAILED", lastError: "Le run Claude a échoué : remote: GH006 protected branch hook declined" });
  });

  it("run non terminé : ne fait rien", async () => {
    for (const st of ["QUEUED", "RUNNING"] as const) {
      await reset();
      const s = await setup({ runStatus: st, prUrl: "https://github.com/acme/site/pull/1" });
      await retour.onClaudeRunFinished(s.runId);
      expect((await rec(s.recId)).status).toBe("IN_PROGRESS");
      expect((await action(s.actionRunId)).status).toBe("RUNNING");
    }
  });

  it("idempotent : un second appel ne change rien", async () => {
    const s = await setup({ prUrl: "https://github.com/acme/site/pull/7", costUsd: 0.5 });
    await retour.onClaudeRunFinished(s.runId);
    const r1 = await rec(s.recId);
    const a1 = await action(s.actionRunId);
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toEqual(r1);
    expect(await action(s.actionRunId)).toEqual(a1);
  });

  it("idempotent sur un échec", async () => {
    const s = await setup({ runStatus: "FAILED", error: "x" });
    await retour.onClaudeRunFinished(s.runId);
    const r1 = await rec(s.recId);
    await retour.onClaudeRunFinished(s.runId);
    expect(await rec(s.recId)).toEqual(r1);
  });

  it("recommandation déjà PR_OPEN : pas de régression, lien complété", async () => {
    const s = await setup({ recStatus: "PR_OPEN", runStatus: "FAILED", error: "tardif" });
    await retour.onClaudeRunFinished(s.runId);
    expect((await rec(s.recId)).status).toBe("PR_OPEN");

    await reset();
    const t = await setup({ recStatus: "INTEGRATED", prUrl: "https://github.com/acme/site/pull/9" });
    await retour.onClaudeRunFinished(t.runId);
    expect(await rec(t.recId)).toMatchObject({ status: "INTEGRATED", prNumber: 9, prUrl: "https://github.com/acme/site/pull/9" });
  });

  it("ne lève jamais, même avec un run inconnu", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(retour.onClaudeRunFinished("inconnu")).resolves.toBeUndefined();
    spy.mockRestore();
  });
});

describe("closeStaleExecutions", () => {
  const now = new Date("2026-10-27T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const MIN = 60_000;
  const HOUR = 3_600_000;

  it("ferme une exécution non-CODE ancienne et fait échouer la recommandation", async () => {
    const s = await setup({ kind: "WORDPRESS_DRAFT", startedAt: ago(45 * MIN), withRun: false });
    expect(await reprise.closeStaleExecutions({ now })).toMatchObject({ closed: 1 });
    expect((await action(s.actionRunId)).status).toBe("FAILED");
    expect((await action(s.actionRunId)).log).toContain("abandonnée : aucun signe de vie");
    expect(await rec(s.recId)).toMatchObject({ status: "FAILED", lastError: "L'exécution a été interrompue (redémarrage du serveur ?). Relancez-la." });
  });

  it("laisse une exécution non-CODE récente", async () => {
    const s = await setup({ kind: "WORDPRESS_DRAFT", startedAt: ago(5 * MIN), withRun: false });
    expect(await reprise.closeStaleExecutions({ now })).toMatchObject({ closed: 0 });
    expect((await action(s.actionRunId)).status).toBe("RUNNING");
  });

  it("laisse une exécution CODE de 2 h dont le run tourne, et en dessous du seuil", async () => {
    const s = await setup({ runStatus: "RUNNING", startedAt: ago(2 * HOUR) });
    expect(await reprise.closeStaleExecutions({ now })).toMatchObject({ closed: 0 });
    expect((await action(s.actionRunId)).status).toBe("RUNNING");
  });

  it("laisse une exécution CODE de plus de 12 h dont le run tourne encore", async () => {
    const s = await setup({ runStatus: "RUNNING", startedAt: ago(13 * HOUR) });
    expect(await reprise.closeStaleExecutions({ now })).toMatchObject({ closed: 0 });
    expect((await action(s.actionRunId)).status).toBe("RUNNING");
  });

  it("ferme une exécution CODE ancienne sans run rattaché", async () => {
    const s = await setup({ withRun: false, startedAt: ago(13 * HOUR) });
    expect(await reprise.closeStaleExecutions({ now })).toMatchObject({ closed: 1 });
    expect((await action(s.actionRunId)).status).toBe("FAILED");
    expect((await rec(s.recId)).status).toBe("FAILED");
  });

  it("enregistre le coût du run lié quand l'exécution CODE est refermée comme abandonnée", async () => {
    const s = await setup({ runStatus: "FAILED", costUsd: 1.25, startedAt: ago(13 * HOUR) });
    // Le retour du run échoue (base momentanément en erreur) : l'exécution reste RUNNING et tombe dans le cas « abandonnée ».
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const spy = vi.spyOn(db.prisma.seoRecommendation, "findMany").mockRejectedValueOnce(new Error("base occupée"));
    try {
      expect(await reprise.closeStaleExecutions({ now })).toMatchObject({ closed: 1 });
    } finally {
      spy.mockRestore();
      quiet.mockRestore();
    }
    const a = await action(s.actionRunId);
    expect(a.status).toBe("FAILED");
    expect(a.log).toContain("abandonnée");
    expect(a.costUsd).toBe(1.25);
  });

  it("rejoue le retour d'un run terminé dont le retour avait été manqué", async () => {
    const s = await setup({ runStatus: "SUCCESS", prUrl: "https://github.com/acme/site/pull/5", startedAt: ago(13 * HOUR) });
    await reprise.closeStaleExecutions({ now });
    expect((await rec(s.recId)).status).toBe("PR_OPEN");
    expect((await action(s.actionRunId)).status).toBe("SUCCEEDED");
  });
});

describe("loadCodeLimits", () => {
  it("applique les constantes par défaut sans réglage", async () => {
    const s = await setup({ runStatus: "RUNNING", costUsd: 1.5 });
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    const l = await plafonds.loadCodeLimits(site, { openPrs: null });
    expect(l).toMatchObject({ openPrs: 1, maxOpenPrs: 5, budgetUsd: 15, spentUsd: 1.5 });
  });

  it("lit les réglages du pilote automatique et prend le plus grand nombre de PR", async () => {
    const s = await setup({ runStatus: "RUNNING" });
    await db.prisma.seoAutopilot.create({ data: { siteId: "umami-1", siteDomain: "exemple.com", maxOpenPrs: 2, monthlyBudgetUsd: 4 } });
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    const l = await plafonds.loadCodeLimits(site, { openPrs: 3 });
    expect(l).toMatchObject({ openPrs: 3, maxOpenPrs: 2, budgetUsd: 4 });
  });

  it("ajoute la dépense automatique du pilote, sans recompter", async () => {
    const s = await setup({ runStatus: "RUNNING", costUsd: 1 });
    await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "umami-1", auto: true, title: "Analyse", status: "SUCCESS", costUsd: 2 } });
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    expect((await plafonds.loadCodeLimits(site, { openPrs: 0 })).spentUsd).toBe(3);
  });
});

describe("onClaudeRunFinished : secrets", () => {
  it("masque un secret présent dans l'erreur du run avant de l'écrire dans lastError", async () => {
    const s = await setup({ runStatus: "FAILED", error: "échec du build (token=abcdef1234567890abcdef)" });
    await retour.onClaudeRunFinished(s.runId);
    const r = await rec(s.recId);
    expect(r.lastError).toContain("échec du build");
    expect(r.lastError).not.toContain("abcdef1234567890abcdef");
  });
});

describe("loadCodeLimits : dépense du mois non contournable par un réessai", () => {
  const thisMonth = () => new Date();

  it("réessai après un run de 5 $ : la dépense reste comptée même si claudeRunId a été remplacé", async () => {
    const s = await setup({ runStatus: "FAILED", error: "échec", costUsd: 5 });
    // Premier run terminé : le retour clôt l'exécution avec le coût du run (5 $).
    await retour.onClaudeRunFinished(s.runId);
    expect((await action(s.actionRunId)).costUsd).toBe(5);
    // Réessai : la recommandation repasse en cours avec un NOUVEAU run (claudeRunId écrasé, l'ancien run n'est plus rattaché).
    const project = await db.prisma.project.findFirstOrThrow();
    const second = await db.prisma.claudeRun.create({ data: { projectId: project.id, repo: "acme/site", title: "SEO : test", status: "RUNNING", costUsd: 0.5 } });
    await db.prisma.seoRecommendation.update({ where: { id: s.recId }, data: { status: "IN_PROGRESS", claudeRunId: second.id } });
    await journal.startActionRun(s.recId, "CODE", thisMonth());
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    const l = await plafonds.loadCodeLimits(site, { openPrs: 0 });
    expect(l.spentUsd).toBeCloseTo(5.5, 5); // 5 $ de l'exécution terminée + 0,50 $ du run encore en cours, sans double compte
  });

  it("un run encore en cours n'est compté qu'une fois même avec deux exécutions ouvertes sur la même recommandation", async () => {
    const s = await setup({ runStatus: "RUNNING", costUsd: 2 });
    await journal.startActionRun(s.recId, "CODE", thisMonth());
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    expect((await plafonds.loadCodeLimits(site, { openPrs: 0 })).spentUsd).toBe(2);
  });

  it("ignore les exécutions terminées le mois dernier", async () => {
    const s = await setup({ runStatus: "FAILED", costUsd: 4 });
    const old = new Date(Date.UTC(2020, 0, 15));
    await journal.finishActionRun(s.actionRunId, { status: "FAILED", costUsd: 4 }, old);
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    expect((await plafonds.loadCodeLimits(site, { openPrs: 0 })).spentUsd).toBe(0);
  });

  it("exclut la recommandation en cours d'application du nombre de places occupées", async () => {
    const s = await setup({ runStatus: "RUNNING" });
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    expect((await plafonds.loadCodeLimits(site, { openPrs: 0 })).openPrs).toBe(1);
    expect((await plafonds.loadCodeLimits(site, { openPrs: 0 }, s.recId)).openPrs).toBe(0);
  });

  it("site sans identifiant Umami : réglages du pilote et dépense lus sous l'identifiant du site", async () => {
    const s = await setup({ runStatus: "RUNNING" });
    await db.prisma.site.update({ where: { id: s.siteId }, data: { umamiWebsiteId: null } });
    await db.prisma.seoAutopilot.create({ data: { siteId: s.siteId, siteDomain: "exemple.com", maxOpenPrs: 2, monthlyBudgetUsd: 4 } });
    const site = await db.prisma.site.findUniqueOrThrow({ where: { id: s.siteId } });
    expect(await plafonds.loadCodeLimits(site, { openPrs: 0 })).toMatchObject({ maxOpenPrs: 2, budgetUsd: 4 });
  });
});
