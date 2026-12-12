import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Executor } from "../superviseur/executeurs/types";
import type { RecommendationKind } from "../superviseur/types";
import type { ApprovalDeps, BudgetVerdict } from "./approbation";

/** Approbation automatique contre une VRAIE base SQLite temporaire ; exécuteurs et budget IA remplacés par des faux (aucun réseau, aucune IA). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let a: typeof import("./approbation");
let pol: typeof import("./politique");
let apply: typeof import("../superviseur/executeurs/appliquer");
let exec: typeof import("../superviseur/executeurs/types");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-approbation-"));
  writeFileSync(join(dir, "approbation.db"), "");
  const url = toUrl(join(dir, "approbation.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  a = await import("./approbation");
  pol = await import("./politique");
  apply = await import("../superviseur/executeurs/appliquer");
  exec = await import("../superviseur/executeurs/types");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.autopilotEvent.deleteMany();
  await p.autopilotRecState.deleteMany();
  await p.seoActionRun.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.autopilotSitePolicy.deleteMany();
  await p.autopilotPolicy.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.site.deleteMany();
});

afterEach(() => vi.restoreAllMocks());

const T0 = new Date("2026-10-31T10:00:00.000Z");
const T1 = new Date("2026-10-31T10:02:00.000Z");
const TOMORROW = new Date("2026-11-01T10:00:00.000Z");

let siteN = 0;
async function mkSite(linked = true) {
  const domain = `site${++siteN}.example.com`;
  const site = await db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
  if (linked) {
    const project = await db.prisma.project.create({ data: { name: `P ${domain}` } });
    await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: `acme/${domain}`, siteId: site.id } });
  }
  return site;
}

let recN = 0;
type RecOver = Partial<{
  kind: RecommendationKind;
  source: string;
  priority: string;
  effort: string;
  status: string;
  title: string;
  decidedAt: Date | null;
  createdAt: Date;
  sourceRef: string | null;
}>;
const mkReco = (siteId: string, over: RecOver = {}) =>
  db.prisma.seoRecommendation.create({
    data: { siteId, source: "AUDIT", fingerprint: `f${++recN}`, title: over.title ?? `Reco ${recN}`, priority: "HIGH", effort: "SMALL", kind: "CODE", createdAt: new Date(T0.getTime() - 1000 * (1000 - recN)), ...over },
  });

const statusOf = async (id: string) => (await db.prisma.seoRecommendation.findUniqueOrThrow({ where: { id } })).status;
const stateOf = (id: string) => db.prisma.autopilotRecState.findUnique({ where: { recommendationId: id } });
const events = (type: string, extra: Record<string, unknown> = {}) => db.prisma.autopilotEvent.findMany({ where: { type, ...extra }, orderBy: { createdAt: "asc" } });

/** Exécuteurs de remplacement : tout réussit sans rien toucher, sauf surcharge. */
function fakeExecutors(over: Partial<Record<RecommendationKind, Partial<Executor>>> = {}): Record<RecommendationKind, Executor> {
  const make = (kind: RecommendationKind): Executor => ({
    kind,
    check: async () => undefined,
    // Un type CODE ne passe pas par DONE : sa pull request vit encore (la recommandation reste en cours).
    run: async () => (kind === "CODE" ? { type: "waiting", summary: "Pull request en attente." } : { type: "done", summary: "Fait (faux exécuteur)." }),
    ...over[kind],
  });
  return { CODE: make("CODE"), WORDPRESS_DRAFT: make("WORDPRESS_DRAFT"), EXTERNAL_MANUAL: make("EXTERNAL_MANUAL"), EXTERNAL_AUTO: make("EXTERNAL_AUTO") };
}

const okBudget = (): BudgetVerdict => ({ ok: true, rule: null, message: "" });

function makeDeps(executors = fakeExecutors(), over: ApprovalDeps = {}) {
  const applied: string[] = [];
  const applyFn = vi.fn(async (id: string, now: Date) => {
    applied.push(id);
    return apply.applyRecommendation(id, { executors, now: () => now });
  });
  const checkBudget = vi.fn(async (): Promise<BudgetVerdict> => okBudget());
  const deps: ApprovalDeps = { isEnabled: () => true, apply: applyFn, checkBudget, evidence: async () => ({ ok: true, message: "" }), capability: async () => undefined, baseline: async () => undefined, ...over };
  return { deps, applied, applyFn, checkBudget };
}

describe("approbation d'une recommandation éligible", () => {
  it("refuse l'approbation autonome lorsque le dossier de preuve ne reproduit pas la source", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id);
    const { deps, applied } = makeDeps(fakeExecutors(), { evidence: undefined });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out.processed).toBe(0);
    expect(applied).toEqual([]);
    expect(await statusOf(rec.id)).toBe("PROPOSED");
    expect(out.notes.some(note => note.includes("Preuves insuffisantes"))).toBe(true);
  });

  it("refuse une correction CODE lorsque la capacité du site est désactivée", async () => {
    const site = await mkSite();
    const rec = await mkReco(site.id);
    const { deps, applied } = makeDeps(fakeExecutors(), { capability: undefined });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out.processed).toBe(0);
    expect(applied).toEqual([]);
    expect(await statusOf(rec.id)).toBe("PROPOSED");
    expect(out.notes.some(note => note.includes("non autorisée"))).toBe(true);
  });

  it("l'approuve, l'applique, écrit l'état et journalise AUTO_APPROVED", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id, { title: "Titre de la page d'accueil" });
    const { deps, applied } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);

    expect(out).toMatchObject({ processed: 1, errors: [] });
    expect(out.skipped).toBeUndefined();
    expect(applied).toEqual([r.id]);
    expect(await statusOf(r.id)).toBe("IN_PROGRESS");
    expect(await stateOf(r.id)).toMatchObject({ approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH" });
    const ev = await events("AUTO_APPROVED");
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ siteId: s.id, recommendationId: r.id, rule: "POLICY_MATCH", actor: "AUTOPILOT", severity: "INFO" });
    expect(ev[0]!.message).toBe("Recommandation « Titre de la page d'accueil » approuvée automatiquement (correspond à votre politique d'autonomie).");
    expect(JSON.parse(ev[0]!.detail!)).toEqual({ kind: "CODE", source: "AUDIT", priority: "HIGH", effort: "SMALL" });
  });

  it("classe par valeur, confiance, effort et coût puis départage par priorité et ancienneté", async () => {
    const s = await mkSite();
    const medSmall = await mkReco(s.id, { priority: "MEDIUM", effort: "SMALL" });
    const highMedium = await mkReco(s.id, { priority: "HIGH", effort: "MEDIUM" });
    const highSmallRecent = await mkReco(s.id, { priority: "HIGH", effort: "SMALL", createdAt: new Date(T0.getTime() - 1000) });
    const highSmallOld = await mkReco(s.id, { priority: "HIGH", effort: "SMALL", createdAt: new Date(T0.getTime() - 5000) });
    const { deps, applied } = makeDeps();
    await a.runAutoApproval({ now: T0 }, deps);
    expect(applied).toEqual([highSmallOld.id, highSmallRecent.id, medSmall.id, highMedium.id]);
  });
});

describe("plafonds", () => {
  it("plafond d'approbations du jour : les suivantes restent PROPOSED, un seul APPROVAL_SKIPPED par jour, un nouveau le lendemain", async () => {
    const s = await mkSite();
    await pol.saveSiteOverride(s.id, { maxApprovalsPerDay: 3 }, "USER");
    const recos = [];
    for (let i = 0; i < 5; i++) recos.push(await mkReco(s.id, { kind: "WORDPRESS_DRAFT" }));

    const first = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, first.deps);
    expect(out.processed).toBe(3);
    expect(first.applied).toEqual(recos.slice(0, 3).map((r) => r.id));
    expect(await db.prisma.seoRecommendation.count({ where: { siteId: s.id, status: "PROPOSED" } })).toBe(2);
    let skipped = await events("APPROVAL_SKIPPED");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ siteId: s.id, rule: "CAP_APPROVALS_PER_DAY", severity: "INFO", recommendationId: null });
    expect(skipped[0]!.message).toContain("2 recommandations attendent");

    const second = makeDeps();
    const again = await a.runAutoApproval({ now: T1 }, second.deps);
    expect(again.processed).toBe(0);
    expect(second.applied).toEqual([]);
    expect(await events("APPROVAL_SKIPPED")).toHaveLength(1);

    const third = makeDeps();
    const next = await a.runAutoApproval({ now: TOMORROW }, third.deps);
    expect(next.processed).toBe(2);
    expect(await db.prisma.seoRecommendation.count({ where: { siteId: s.id, status: "PROPOSED" } })).toBe(0);

    // Le lendemain, de nouvelles recommandations dépassent encore le plafond : un nouveau message, car c'est un nouveau jour.
    for (let i = 0; i < 4; i++) await mkReco(s.id, { kind: "WORDPRESS_DRAFT" });
    await a.runAutoApproval({ now: new Date(TOMORROW.getTime() + 60_000) }, makeDeps().deps);
    skipped = await events("APPROVAL_SKIPPED");
    expect(skipped).toHaveLength(2);
    expect(skipped[1]!.createdAt.getTime()).toBeGreaterThanOrEqual(TOMORROW.getTime());
  });

  it("plafond de pull requests ouvertes : une CODE reste PROPOSED, un autre type passe", async () => {
    const s = await mkSite();
    await pol.saveSiteOverride(s.id, { maxOpenPrs: 2 }, "USER");
    await mkReco(s.id, { status: "PR_OPEN", decidedAt: T0 });
    await mkReco(s.id, { status: "VERIFYING", decidedAt: T0 });
    const code = await mkReco(s.id, { kind: "CODE" });
    const wp = await mkReco(s.id, { kind: "WORDPRESS_DRAFT" });
    const { deps, applied } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out.processed).toBe(1);
    expect(applied).toEqual([wp.id]);
    expect(await statusOf(code.id)).toBe("PROPOSED");
    const skipped = await events("APPROVAL_SKIPPED");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ rule: "CAP_OPEN_PRS", severity: "INFO" });
  });

  it("un cycle ne dépasse pas le plafond de pull requests : les approbations sont comptées en mémoire", async () => {
    const s = await mkSite();
    await pol.saveSiteOverride(s.id, { maxOpenPrs: 1 }, "USER");
    // Le faux exécuteur CODE laisse la recommandation en cours : elle occupe la place.
    const executors = fakeExecutors();
    const first = await mkReco(s.id);
    const second = await mkReco(s.id);
    const { deps, applied } = makeDeps(executors);
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out.processed).toBe(1);
    expect(applied).toEqual([first.id]);
    expect(await statusOf(second.id)).toBe("PROPOSED");
  });
});

describe("budget IA", () => {
  it.each(["CAP_SITE_BUDGET", "CAP_GLOBAL_BUDGET"] as const)("verdict refusé %s : rien n'approuvé, journal une seule fois en gravité WARNING", async (rule) => {
    const s = await mkSite();
    const r1 = await mkReco(s.id);
    const r2 = await mkReco(s.id);
    const checkBudget = vi.fn(async (): Promise<BudgetVerdict> => ({ ok: false, rule, message: "Plafond du mois atteint." }));
    const { deps, applyFn } = makeDeps(fakeExecutors(), { checkBudget });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    await a.runAutoApproval({ now: T1 }, deps);
    expect(out.processed).toBe(0);
    expect(out.errors).toEqual([]);
    expect(applyFn).not.toHaveBeenCalled();
    expect(checkBudget).toHaveBeenCalledTimes(2); // une fois par site et par cycle
    expect(await statusOf(r1.id)).toBe("PROPOSED");
    expect(await statusOf(r2.id)).toBe("PROPOSED");
    expect(await stateOf(r1.id)).toBeNull();
    const skipped = await events("APPROVAL_SKIPPED");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ siteId: s.id, rule, severity: "WARNING" });
  });

  it("budget illisible : aucune approbation, erreur remontée, l'autre site est traité", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    const r1 = await mkReco(s1.id);
    const r2 = await mkReco(s2.id);
    const checkBudget = vi.fn(async (siteId: string): Promise<BudgetVerdict> => {
      if (siteId === s1.id) throw new Error("base illisible");
      return okBudget();
    });
    const { deps, applied } = makeDeps(fakeExecutors(), { checkBudget });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("budget IA illisible : base illisible");
    expect(applied).toEqual([r2.id]);
    expect(await statusOf(r1.id)).toBe("PROPOSED");
    expect(await stateOf(r1.id)).toBeNull();
  });

  it("checkBudget n'est appelé qu'une fois par site et par cycle, et jamais si aucune recommandation n'atteint cette étape", async () => {
    const s = await mkSite();
    await mkReco(s.id, { priority: "LOW" });
    await mkReco(s.id, { effort: "LARGE" });
    const none = makeDeps();
    await a.runAutoApproval({ now: T0 }, none.deps);
    expect(none.checkBudget).not.toHaveBeenCalled();

    await mkReco(s.id, { kind: "WORDPRESS_DRAFT" });
    await mkReco(s.id, { kind: "WORDPRESS_DRAFT" });
    await mkReco(s.id, { kind: "WORDPRESS_DRAFT" });
    const some = makeDeps();
    await a.runAutoApproval({ now: T1 }, some.deps);
    expect(some.checkBudget).toHaveBeenCalledTimes(1);
    expect(some.checkBudget).toHaveBeenCalledWith(s.id, T1);
  });
});

describe("recommandations non éligibles", () => {
  it("EXTERNAL_MANUAL n'est jamais approuvé, même si la surcharge du site l'autorise", async () => {
    const s = await mkSite();
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: s.id, autoApproveKinds: JSON.stringify(["CODE", "EXTERNAL_MANUAL"]) } });
    const r = await mkReco(s.id, { kind: "EXTERNAL_MANUAL" });
    const { deps, applyFn } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toMatchObject({ processed: 0, errors: [] });
    expect(applyFn).not.toHaveBeenCalled();
    expect(await statusOf(r.id)).toBe("PROPOSED");
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });

  it("source, priorité et effort non autorisés : rien d'approuvé, rien de journalisé, pas d'erreur", async () => {
    const s = await mkSite();
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: s.id, autoApproveSources: JSON.stringify(["AUDIT"]) } });
    const bySource = await mkReco(s.id, { source: "SUPERVISOR" });
    const byPriority = await mkReco(s.id, { priority: "LOW" });
    const byEffort = await mkReco(s.id, { effort: "LARGE" });
    const { deps, applyFn, checkBudget } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toMatchObject({ processed: 0, notes: [], errors: [] });
    expect(applyFn).not.toHaveBeenCalled();
    expect(checkBudget).not.toHaveBeenCalled();
    for (const r of [bySource, byPriority, byEffort]) expect(await statusOf(r.id)).toBe("PROPOSED");
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });

  it("POSITIONS n'est jamais approuvée automatiquement, même si la surcharge du site l'inclut ; AUDIT l'est", async () => {
    const s = await mkSite();
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: s.id, autoApproveSources: JSON.stringify(["POSITIONS", "AUDIT"]) } });
    const byPositions = await mkReco(s.id, { source: "POSITIONS" });
    const byAudit = await mkReco(s.id, { source: "AUDIT" });
    const { deps, applied } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toMatchObject({ processed: 1, errors: [] });
    expect(applied).toEqual([byAudit.id]);
    expect(await statusOf(byPositions.id)).toBe("PROPOSED");
    expect(await stateOf(byPositions.id)).toBeNull();
    expect(await statusOf(byAudit.id)).toBe("IN_PROGRESS");
    const ev = await events("AUTO_APPROVED");
    expect(ev.map((e) => e.recommendationId)).toEqual([byAudit.id]);
  });

  it("une alerte de chute de position n'est jamais approuvée automatiquement, même si la source ALERT est autorisée ; une page en erreur l'est", async () => {
    const s = await mkSite();
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: s.id, autoApproveSources: JSON.stringify(["ALERT", "AUDIT"]) } });
    const alert = (kind: string) =>
      db.prisma.seoAlert.create({ data: { siteId: s.id, kind, dedupKey: `seo:${kind}:${s.id}:x`, subject: "x", title: "x", severity: "critical" } });
    const drop = await alert("position_drop");
    const leave = await alert("leave_top10");
    const error = await alert("page_error");
    const byDrop = await mkReco(s.id, { source: "ALERT", sourceRef: drop.id });
    const byLeave = await mkReco(s.id, { source: "ALERT", sourceRef: leave.id });
    const byError = await mkReco(s.id, { source: "ALERT", sourceRef: error.id });
    const { deps, applied } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toMatchObject({ processed: 1, errors: [] });
    expect(applied).toEqual([byError.id]);
    expect(await statusOf(byDrop.id)).toBe("PROPOSED");
    expect(await statusOf(byLeave.id)).toBe("PROPOSED");
    expect(await stateOf(byDrop.id)).toBeNull();
    expect(await statusOf(byError.id)).toBe("IN_PROGRESS");
  });

  it("ALREADY_HANDLED : décision humaine antérieure, retour arrière, attente d'une personne", async () => {
    const s = await mkSite();
    const reopened = await mkReco(s.id, { decidedAt: new Date(T0.getTime() - 86_400_000) });
    const rolledBack = await mkReco(s.id);
    const waiting = await mkReco(s.id);
    await db.prisma.autopilotRecState.create({ data: { recommendationId: rolledBack.id, rollbackState: "DONE" } });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: waiting.id, attentionReason: "CI_FAILING", attentionAt: T0 } });
    const { deps, applyFn, checkBudget } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toMatchObject({ processed: 0, errors: [] });
    expect(applyFn).not.toHaveBeenCalled();
    expect(checkBudget).not.toHaveBeenCalled();
    for (const r of [reopened, rolledBack, waiting]) expect(await statusOf(r.id)).toBe("PROPOSED");
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });
});

describe("sites et interrupteurs", () => {
  it("site sans dépôt relié, site coupé, coupe-circuit levé puis posé : jamais traités, silencieusement", async () => {
    const noRepo = await mkSite(false);
    const off = await mkSite();
    await pol.saveSiteOverride(off.id, { enabled: false }, "USER");
    const rNoRepo = await mkReco(noRepo.id);
    const rOff = await mkReco(off.id);
    const record = vi.fn(async () => null);
    const { deps, applyFn, checkBudget } = makeDeps(fakeExecutors(), { record });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toEqual({ processed: 0, notes: [], errors: [] });
    expect(await statusOf(rNoRepo.id)).toBe("PROPOSED");
    expect(await statusOf(rOff.id)).toBe("PROPOSED");

    const on = await mkSite();
    const rOn = await mkReco(on.id);
    await pol.saveGlobalPolicy({ enabled: false }, "USER");
    const killed = await a.runAutoApproval({ now: T0 }, deps);
    expect(killed).toEqual({ processed: 0, notes: [], errors: [] });
    expect(await statusOf(rOn.id)).toBe("PROPOSED");
    expect(applyFn).not.toHaveBeenCalled();
    expect(checkBudget).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });

  it("isEnabled faux : rien n'est lu ni appelé", async () => {
    const s = await mkSite();
    await mkReco(s.id);
    const listPolicies = vi.fn(async () => []);
    const record = vi.fn(async () => null);
    const { deps, applyFn, checkBudget } = makeDeps(fakeExecutors(), { isEnabled: () => false, listPolicies, record });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toEqual({ processed: 0, notes: [], errors: [], skipped: "KILL_SWITCH" });
    expect(listPolicies).not.toHaveBeenCalled();
    expect(applyFn).not.toHaveBeenCalled();
    expect(checkBudget).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("un site en erreur n'arrête pas les autres", async () => {
    const s1 = await mkSite();
    const s2 = await mkSite();
    await mkReco(s1.id);
    const r2 = await mkReco(s2.id);
    vi.spyOn(db.prisma.seoRecommendation, "count").mockRejectedValueOnce(new Error("disque plein"));
    const { deps, applied } = makeDeps();
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain(s1.id);
    expect(out.errors[0]).toContain("disque plein");
    expect(applied).toEqual([r2.id]);
  });

  it("politiques illisibles : l'erreur est remontée, sans lever", async () => {
    const { deps } = makeDeps(fakeExecutors(), { listPolicies: async () => Promise.reject(new Error("panne")) });
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(out).toMatchObject({ processed: 0, errors: ["politiques illisibles : panne"] });
  });
});

describe("erreurs d'application", () => {
  it("prérequis manquant : erreur remontée, la recommandation passe en échec, le cycle continue", async () => {
    const s = await mkSite();
    const bad = await mkReco(s.id, { title: "Sans dépôt" });
    const good = await mkReco(s.id, { title: "Avec dépôt", createdAt: new Date(T0.getTime() + 1000) });
    let first = true;
    const executors = fakeExecutors({
      CODE: {
        check: async () => {
          if (first) {
            first = false;
            throw new exec.PrerequisManquant("Aucun dépôt relié.");
          }
        },
      },
    });
    const { deps, applied } = makeDeps(executors);
    const out = await a.runAutoApproval({ now: T0 }, deps);
    expect(applied).toEqual([bad.id, good.id]);
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("Sans dépôt");
    expect(out.errors[0]).toContain("Aucun dépôt relié.");
    expect(await statusOf(bad.id)).toBe("FAILED");
    expect(await statusOf(good.id)).toBe("IN_PROGRESS");
    expect(await events("AUTO_APPROVED")).toHaveLength(1);
  });

  it("application refusée avant toute approbation : l'intention est défaite et l'approbation n'est pas comptée", async () => {
    const s = await mkSite();
    await pol.saveSiteOverride(s.id, { maxApprovalsPerDay: 1 }, "USER");
    const refused = await mkReco(s.id);
    const next = await mkReco(s.id, { createdAt: new Date(T0.getTime() + 1000) });
    const real = makeDeps().deps.apply!;
    const applyFn = vi.fn(async (id: string, now: Date) => {
      if (id === refused.id) throw new exec.ApplyError(409, "STATUT_REFUSE", "Refusée par l'application.");
      return real(id, now);
    });
    const out = await a.runAutoApproval({ now: T0 }, { isEnabled: () => true, apply: applyFn, checkBudget: async () => okBudget(), evidence: async () => ({ ok: true, message: "" }), capability: async () => undefined, baseline: async () => undefined });
    expect(await statusOf(refused.id)).toBe("PROPOSED");
    expect(await stateOf(refused.id)).toMatchObject({ approvedBy: null, approvalRule: null });
    expect(await statusOf(next.id)).toBe("IN_PROGRESS");
    expect(out.processed).toBe(1);
    expect(out.errors).toEqual([]);
    expect(out.notes.join(" ")).toContain("Refusée par l'application.");
  });

  it("erreur inattendue d'apply : consignée et masquée, le cycle continue", async () => {
    const s = await mkSite();
    const r1 = await mkReco(s.id);
    await mkReco(s.id, { createdAt: new Date(T0.getTime() + 1000) });
    const real = makeDeps().deps.apply!;
    const applyFn = vi.fn(async (id: string, now: Date) => {
      if (id === r1.id) throw new Error("jeton ghp_abcdefghijklmnopqrstuvwxyz0123456789 refusé");
      return real(id, now);
    });
    const out = await a.runAutoApproval({ now: T0 }, { isEnabled: () => true, apply: applyFn, checkBudget: async () => okBudget(), evidence: async () => ({ ok: true, message: "" }), capability: async () => undefined, baseline: async () => undefined });
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(await stateOf(r1.id)).toMatchObject({ approvedBy: null });
  });
});

describe("reprise des approbations bloquées par un plafond de l'exécuteur", () => {
  it.each(["SOURCE", "KIND", "PRIORITY", "EFFORT", "ATTENTION", "ROLLBACK"])("refuse une reprise si la décision courante est révoquée : %s", async (reason) => {
    const site = await mkSite();
    const rec = await mkReco(site.id, { status: "APPROVED", decidedAt: T0 });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: rec.id, approvedBy: "AUTOPILOT", ...(reason === "ATTENTION" ? { attentionReason: "CI_FAILING", attentionAt: T0 } : {}), ...(reason === "ROLLBACK" ? { rollbackState: "DONE" } : {}) } });
    if (reason === "SOURCE") await pol.saveSiteOverride(site.id, { autoApproveSources: ["ALERT"] }, "USER");
    if (reason === "KIND") await pol.saveSiteOverride(site.id, { autoApproveKinds: ["WORDPRESS_DRAFT"] }, "USER");
    if (reason === "PRIORITY") await pol.saveSiteOverride(site.id, { autoApprovePriorities: ["MEDIUM"] }, "USER");
    if (reason === "EFFORT") await pol.saveSiteOverride(site.id, { autoApproveEfforts: ["MEDIUM"] }, "USER");
    const { deps, applyFn, checkBudget } = makeDeps();
    const result = await a.runAutoApproval({ now: T1 }, deps);
    expect(result.processed).toBe(0);
    expect(applyFn).not.toHaveBeenCalled();
    expect(checkBudget).not.toHaveBeenCalled();
    expect(await statusOf(rec.id)).toBe("APPROVED");
    expect(result.notes[0]).toContain("suspendue");
  });

  it("la recommandation reste APPROVED, une tentative par jour, sans nouvelle approbation", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id, { title: "Bloquée" });
    let blocked = true;
    const executors = fakeExecutors({
      CODE: {
        check: async () => {
          if (blocked) throw new exec.PlafondAtteint("Le plafond de propositions de modification (PR) ouvertes est atteint pour ce site.");
        },
      },
    });

    // Cycle 1 : approuvée mais refusée par l'exécuteur.
    const c1 = makeDeps(executors);
    const out1 = await a.runAutoApproval({ now: T0 }, c1.deps);
    expect(out1).toMatchObject({ processed: 0, errors: [] });
    expect(await statusOf(r.id)).toBe("APPROVED");
    expect(await stateOf(r.id)).toMatchObject({ approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH" });
    expect(await events("AUTO_APPROVED")).toHaveLength(0);
    let skipped = await events("APPROVAL_SKIPPED");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ recommendationId: r.id, rule: "CAP_OPEN_PRS", siteId: s.id });

    // Cycle 2, même jour : aucune nouvelle tentative.
    const c2 = makeDeps(executors);
    blocked = false;
    await a.runAutoApproval({ now: T1 }, c2.deps);
    expect(c2.applied).toEqual([]);
    expect(await statusOf(r.id)).toBe("APPROVED");

    // Lendemain, toujours bloquée : une tentative, un nouveau refus journalisé.
    blocked = true;
    const c3 = makeDeps(executors);
    await a.runAutoApproval({ now: TOMORROW }, c3.deps);
    expect(c3.applied).toEqual([r.id]);
    skipped = await events("APPROVAL_SKIPPED");
    expect(skipped).toHaveLength(2);

    // Le surlendemain, plus de blocage : reprise réussie, ni AUTO_APPROVED ni approbation de plus.
    blocked = false;
    const c4 = makeDeps(executors);
    const dayAfter = new Date(TOMORROW.getTime() + 86_400_000);
    const out4 = await a.runAutoApproval({ now: dayAfter }, c4.deps);
    expect(c4.applied).toEqual([r.id]);
    expect(out4).toMatchObject({ processed: 1, errors: [] });
    expect(await statusOf(r.id)).toBe("IN_PROGRESS");
    expect(await events("AUTO_APPROVED")).toHaveLength(0);
  });

  it("une recommandation approuvée par une personne n'est pas reprise", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id, { status: "APPROVED", decidedAt: T0 });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: r.id, approvedBy: "USER" } });
    const { deps, applied } = makeDeps();
    await a.runAutoApproval({ now: T1 }, deps);
    expect(applied).toEqual([]);
  });

  it("une reprise CODE attend qu'une place soit libre", async () => {
    const s = await mkSite();
    await pol.saveSiteOverride(s.id, { maxOpenPrs: 1 }, "USER");
    await mkReco(s.id, { status: "PR_OPEN", decidedAt: T0 });
    const stuck = await mkReco(s.id, { status: "APPROVED", decidedAt: T0 });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: stuck.id, approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH" } });
    const { deps, applied } = makeDeps();
    await a.runAutoApproval({ now: T1 }, deps);
    expect(applied).toEqual([]);
    expect(await events("APPROVAL_SKIPPED")).toHaveLength(0);
  });
  it("la reprise passe aussi par le contrôle de budget : refus de budget = pas de reprise, budget illisible = échec fermé", async () => {
    const s = await mkSite();
    const stuck = await mkReco(s.id, { status: "APPROVED", decidedAt: T0 });
    await db.prisma.autopilotRecState.create({ data: { recommendationId: stuck.id, approvedBy: "AUTOPILOT", approvalRule: "POLICY_MATCH" } });

    const refusing = vi.fn(async (): Promise<BudgetVerdict> => ({ ok: false, rule: "CAP_SITE_BUDGET", message: "Budget du mois atteint." }));
    const c1 = makeDeps(fakeExecutors(), { checkBudget: refusing });
    await a.runAutoApproval({ now: T1 }, c1.deps);
    expect(c1.applied).toEqual([]);
    expect(refusing).toHaveBeenCalledTimes(1);
    expect(await events("APPROVAL_SKIPPED")).toMatchObject([{ rule: "CAP_SITE_BUDGET", siteId: s.id }]);

    const failing = vi.fn(async (): Promise<BudgetVerdict> => {
      throw new Error("budget illisible");
    });
    const c2 = makeDeps(fakeExecutors(), { checkBudget: failing });
    const out = await a.runAutoApproval({ now: T1 }, c2.deps);
    expect(c2.applied).toEqual([]);
    expect(out.errors.join(" ")).toContain("budget IA illisible");

    const c3 = makeDeps(fakeExecutors());
    await a.runAutoApproval({ now: T1 }, c3.deps);
    expect(c3.applied).toEqual([stuck.id]);
  });
});
