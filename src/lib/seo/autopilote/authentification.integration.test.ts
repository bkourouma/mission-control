import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Dépenses IA, contrôle de budget et journal d'authentification contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let a: typeof import("./authentification");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autoauth-"));
  const url = toUrl(join(dir, "auth.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  a = await import("./authentification");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotEvent.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.autopilotSitePolicy.deleteMany();
  await db.prisma.autopilotPolicy.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-10-31T10:00:00.000Z");
const D = (iso: string) => new Date(iso);

const mkSite = (domain = "exemple.com", umamiWebsiteId: string | null = null) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, umamiWebsiteId } });
let n = 0;
const mkRun = (data: Record<string, unknown> = {}) =>
  db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", title: `run ${++n}`, status: "SUCCESS", costUsd: 1, startedAt: D("2026-10-15T08:00:00Z"), ...data } as never });
const setPolicy = (data: Record<string, unknown>) =>
  db.prisma.autopilotPolicy.upsert({ where: { id: "default" }, create: { id: "default", ...data }, update: data });

describe("monthlyAiSpendUsd", () => {
  it("ne compte que les runs du mois UTC de `now`, bornes comprises au début, exclues à la fin", async () => {
    await mkRun({ costUsd: 1, startedAt: D("2026-10-01T00:00:00Z") });
    await mkRun({ costUsd: 2, startedAt: D("2026-10-31T23:59:59Z") });
    await mkRun({ costUsd: 4, startedAt: D("2026-09-30T23:59:59Z") });
    await mkRun({ costUsd: 8, startedAt: D("2026-11-01T00:00:00Z") });
    expect(await a.monthlyAiSpendUsd(null, NOW)).toBe(3);
  });

  it("date retenue : startedAt, à défaut createdAt ; coût nul = 0 ; runs en cours inclus", async () => {
    await mkRun({ costUsd: 1, startedAt: null, createdAt: D("2026-10-10T00:00:00Z") });
    await mkRun({ costUsd: 2, startedAt: null, createdAt: D("2026-09-10T00:00:00Z") });
    await mkRun({ costUsd: null });
    await mkRun({ costUsd: 0.5, status: "RUNNING" });
    // startedAt prime sur createdAt : créé en septembre mais démarré en octobre
    await mkRun({ costUsd: 4, startedAt: D("2026-10-02T00:00:00Z"), createdAt: D("2026-09-01T00:00:00Z") });
    expect(await a.monthlyAiSpendUsd(null, NOW)).toBeCloseTo(1 + 0 + 0.5 + 4, 6);
  });

  it("mode API : runs API et runs sans mode ; abonnement : runs abonnement ; null : tous", async () => {
    await mkRun({ costUsd: 1, authMode: "API" });
    await mkRun({ costUsd: 2, authMode: null });
    await mkRun({ costUsd: 4, authMode: "SUBSCRIPTION" });
    expect(await a.monthlyAiSpendUsd("API", NOW)).toBe(3);
    expect(await a.monthlyAiSpendUsd("SUBSCRIPTION", NOW)).toBe(4);
    expect(await a.monthlyAiSpendUsd(null, NOW)).toBe(7);
  });

  it("par site : par Site.id, par identifiant Umami, par recommandation, jamais deux fois le même run", async () => {
    const site = await mkSite("exemple.com", "umami-1");
    const other = await mkSite("autre.com", "umami-2");
    await mkRun({ costUsd: 1, siteId: site.id });
    await mkRun({ costUsd: 2, siteId: "umami-1" });
    const viaReco = await mkRun({ costUsd: 4, siteId: null });
    // Run à la fois rattaché par siteId ET par recommandation : compté une seule fois.
    const both = await mkRun({ costUsd: 8, siteId: "umami-1" });
    await mkRun({ costUsd: 16, siteId: "umami-2" });
    await mkRun({ costUsd: 32, siteId: null });
    await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f1", title: "R1", claudeRunId: viaReco.id } });
    await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f2", title: "R2", claudeRunId: both.id } });
    // Deux recommandations du même site sur le même run : toujours un seul compte.
    await db.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: "f3", title: "R3", claudeRunId: both.id } });
    expect(await a.monthlyAiSpendUsd(null, NOW, site.id)).toBe(15);
    expect(await a.monthlyAiSpendUsd(null, NOW, other.id)).toBe(16);
    expect(await a.monthlyAiSpendUsd("API", NOW, site.id)).toBe(15);
    expect(await a.monthlyAiSpendUsd("SUBSCRIPTION", NOW, site.id)).toBe(0);
  });

  it("site sans identifiant Umami : rattaché par Site.id", async () => {
    const site = await mkSite("sans-umami.com", null);
    await mkRun({ costUsd: 3, siteId: site.id });
    expect(await a.monthlyAiSpendUsd(null, NOW, site.id)).toBe(3);
  });
});

describe("checkAiBudget", () => {
  it("budget du site atteint : refus CAP_SITE_BUDGET, tous modes confondus", async () => {
    const site = await mkSite("exemple.com", "umami-1");
    await mkRun({ costUsd: 20, siteId: "umami-1", authMode: "API" });
    await mkRun({ costUsd: 10, siteId: site.id, authMode: "SUBSCRIPTION" });
    const r = await a.checkAiBudget(site.id, NOW);
    expect(r).toMatchObject({ ok: false, rule: "CAP_SITE_BUDGET" });
    expect(r.message).toContain("30,00 $ dépensés sur 30,00 $");
  });

  it("budget du site propre au site (surcharge)", async () => {
    const site = await mkSite();
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: site.id, monthlyBudgetUsd: 5 } });
    await mkRun({ costUsd: 5, siteId: site.id });
    expect(await a.checkAiBudget(site.id, NOW)).toMatchObject({ ok: false, rule: "CAP_SITE_BUDGET" });
  });

  it("mode API fixe, plafond global atteint : refus CAP_GLOBAL_BUDGET", async () => {
    const site = await mkSite();
    await setPolicy({ authMode: "API", monthlyBudgetUsd: 40, siteMonthlyBudgetUsd: 100 });
    await mkRun({ costUsd: 40, siteId: null, authMode: "API" }); // autre site, ou sans site : compte dans le global
    const r = await a.checkAiBudget(site.id, NOW);
    expect(r).toMatchObject({ ok: false, rule: "CAP_GLOBAL_BUDGET" });
    expect(r.message).toContain("40,00 $ dépensés sur 40,00 $");
  });

  it("abonnement requis mais non configuré : refus CAP_GLOBAL_BUDGET ; configuré : accepté", async () => {
    const site = await mkSite();
    await setPolicy({ authMode: "SUBSCRIPTION" });
    const saved = process.env.MC_CLAUDE_SUBSCRIPTION_READY;
    try {
      delete process.env.MC_CLAUDE_SUBSCRIPTION_READY;
      const refused = await a.checkAiBudget(site.id, NOW);
      expect(refused).toMatchObject({ ok: false, rule: "CAP_GLOBAL_BUDGET" });
      expect(refused.message).toContain("MC_CLAUDE_SUBSCRIPTION_READY=1");
      process.env.MC_CLAUDE_SUBSCRIPTION_READY = "1";
      expect(await a.checkAiBudget(site.id, NOW)).toMatchObject({ ok: true, rule: null });
    } finally {
      if (saved === undefined) delete process.env.MC_CLAUDE_SUBSCRIPTION_READY;
      else process.env.MC_CLAUDE_SUBSCRIPTION_READY = saved;
    }
  });

  it("sous les plafonds : accepté avec une phrase courte", async () => {
    const site = await mkSite();
    await mkRun({ costUsd: 2, siteId: site.id });
    const r = await a.checkAiBudget(site.id, NOW);
    expect(r).toMatchObject({ ok: true, rule: null });
    expect(r.message).toContain("2,00 $ dépensés sur 30,00 $");
  });
});

describe("recordAuthDecision", () => {
  const ctxFor = async (now = NOW) => a.loadAuthContext(now, {});
  const switched = () => db.prisma.autopilotEvent.findMany({ where: { type: "AUTH_MODE_SWITCHED" } });

  it("le tout premier enregistrement n'est pas journalisé mais mémorise le mode", async () => {
    await a.recordAuthDecision(await ctxFor());
    expect(await switched()).toHaveLength(0);
    expect((await db.prisma.autopilotPolicy.findUniqueOrThrow({ where: { id: "default" } })).currentAuthMode).toBe("API");
  });

  it("même mode : rien de journalisé", async () => {
    await a.recordAuthDecision(await ctxFor());
    await a.recordAuthDecision(await ctxFor());
    expect(await switched()).toHaveLength(0);
  });

  it("bascule API vers abonnement journalisée UNE fois, même appelée deux fois avec le même contexte", async () => {
    await a.recordAuthDecision(await ctxFor());
    const after = await ctxFor(D("2026-11-16T00:00:00Z"));
    expect(after.decision).toEqual({ mode: "SUBSCRIPTION", reason: "DATE_REACHED" });
    await Promise.all([a.recordAuthDecision(after), a.recordAuthDecision(after)]);
    await a.recordAuthDecision(after);
    const events = await switched();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: "SYSTEM", severity: "INFO", siteId: null });
    expect(events[0].message).toContain("Clé API");
    expect(events[0].message).toContain("Abonnement");
    expect(events[0].message).toContain("Date de bascule atteinte");
  });

  it("bascule due à l'épuisement du plafond API : gravité WARNING", async () => {
    await a.recordAuthDecision(await ctxFor());
    await mkRun({ costUsd: 150, authMode: "API" });
    const ctx = await ctxFor();
    expect(ctx.decision.reason).toBe("API_BUDGET_EXHAUSTED");
    await a.recordAuthDecision(ctx);
    expect((await switched())[0]).toMatchObject({ severity: "WARNING" });
  });
});

describe("recordClaimBlocked", () => {
  const blocked = async (opts: { mode?: "API" | "SUBSCRIPTION"; now?: Date }) => {
    const now = opts.now ?? NOW;
    await setPolicy(opts.mode === "API" ? { authMode: "API", monthlyBudgetUsd: 10 } : { authMode: "SUBSCRIPTION" });
    if (opts.mode === "API") await mkRun({ costUsd: 10, authMode: "API", startedAt: now });
    const ctx = await a.loadAuthContext(now, {});
    const verdict = a.evaluateClaimAuth(ctx, { automatic: true });
    if (verdict.allowed) throw new Error("refus attendu");
    return { ctx, verdict };
  };

  it("plafond atteint : une seule entrée BUDGET_REACHED par mois, une nouvelle le mois suivant", async () => {
    const { ctx, verdict } = await blocked({ mode: "API" });
    await a.recordClaimBlocked(verdict, ctx);
    await a.recordClaimBlocked(verdict, { ...ctx, now: D("2026-10-31T23:00:00Z") });
    let events = await db.prisma.autopilotEvent.findMany({ where: { type: "BUDGET_REACHED" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ rule: "CAP_GLOBAL_BUDGET", severity: "WARNING", actor: "SYSTEM" });
    await a.recordClaimBlocked(verdict, { ...ctx, now: D("2026-11-02T00:00:00Z") });
    events = await db.prisma.autopilotEvent.findMany({ where: { type: "BUDGET_REACHED" } });
    expect(events).toHaveLength(2);
  });

  it("abonnement non configuré : une seule entrée CRITICAL par jour UTC, sans règle", async () => {
    const { ctx, verdict } = await blocked({ mode: "SUBSCRIPTION" });
    await a.recordClaimBlocked(verdict, ctx);
    await a.recordClaimBlocked(verdict, { ...ctx, now: D("2026-10-31T22:00:00Z") });
    let events = await db.prisma.autopilotEvent.findMany({ where: { type: "AUTH_MODE_SWITCHED", severity: "CRITICAL" } });
    expect(events).toHaveLength(1);
    expect(events[0].rule).toBeNull();
    expect(events[0].message).toContain("MC_CLAUDE_SUBSCRIPTION_READY=1");
    await a.recordClaimBlocked(verdict, { ...ctx, now: D("2026-11-01T00:00:01Z") });
    events = await db.prisma.autopilotEvent.findMany({ where: { type: "AUTH_MODE_SWITCHED", severity: "CRITICAL" } });
    expect(events).toHaveLength(2);
  });

  it("une bascule ordinaire (INFO) ne masque pas l'alerte critique du jour", async () => {
    await db.prisma.autopilotEvent.create({ data: { type: "AUTH_MODE_SWITCHED", actor: "SYSTEM", severity: "INFO", message: "bascule", createdAt: NOW } });
    const { ctx, verdict } = await blocked({ mode: "SUBSCRIPTION" });
    await a.recordClaimBlocked(verdict, ctx);
    expect(await db.prisma.autopilotEvent.count({ where: { severity: "CRITICAL" } })).toBe(1);
  });
});
