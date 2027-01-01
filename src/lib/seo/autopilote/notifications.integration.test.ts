import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import { ATTENTION_REASONS, ATTENTION_REASON_LABELS } from "./types";

/** Alertes et résumé du lundi de l'autopilote contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TOKEN = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const APP = "https://app.example.com";

let dir: string;
let db: typeof import("@/lib/db");
let n: typeof import("./notifications");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-autonotif-"));
  const url = toUrl(join(dir, "notif.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  n = await import("./notifications");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const p = db.prisma;
  await p.autopilotEvent.deleteMany();
  await p.autopilotRecState.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.claudeRun.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  await p.alertLog.deleteMany();
  await p.site.deleteMany();
});

const DAY = 86_400_000;
const NOW = new Date(2026, 9, 26, 8, 30); // lundi 26 octobre 2026, 8 h 30 (heure locale)
const OLD = new Date(NOW.getTime() - 10 * DAY);
const IN_WEEK = new Date(NOW.getTime() - 2 * DAY);
const SINCE = new Date(NOW.getTime() - 12 * 3_600_000);
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

let counter = 0;
const mkSite = (name: string, over: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, ...over } });
const mkReco = (siteId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoRecommendation.create({ data: { siteId, source: "AUDIT", fingerprint: `f${++counter}`, title: "Reco", createdAt: OLD, ...over } });
const mkState = (recommendationId: string, over: Record<string, unknown> = {}) => db.prisma.autopilotRecState.create({ data: { recommendationId, ...over } });
const mkEvent = (type: string, over: Record<string, unknown> = {}) => db.prisma.autopilotEvent.create({ data: { type, message: "Événement", createdAt: IN_WEEK, ...over } });

const settings = (over: Partial<{ alertAutopilot: boolean; autopilotWeekly: boolean; digestTime: string; enabledSince: Date | null }> = {}) => ({
  alertAutopilot: true,
  autopilotWeekly: false,
  digestTime: "08:00",
  enabledSince: null,
  ...over,
});
const ctx = { now: NOW, since: SINCE, appUrl: APP };

describe("alertes d'attention", () => {
  it("une alerte par raison d'attention, toutes les raisons couvertes", async () => {
    const site = await mkSite("Alpha");
    for (const reason of ATTENTION_REASONS) {
      const r = await mkReco(site.id, { title: `Reco ${reason}`, prUrl: "https://github.com/o/r/pull/9" });
      await mkState(r.id, { attentionReason: reason, attentionAt: ago(1) });
    }
    const out = await n.collectAutopilotAlerts(settings(), ctx);
    expect(out).toHaveLength(ATTENTION_REASONS.length);
    expect(out.every((a) => a.kind === "seo-autopilot")).toBe(true);
    expect(new Set(out.map((a) => a.key)).size).toBe(ATTENTION_REASONS.length);
    for (const reason of ATTENTION_REASONS) {
      const a = out.find((x) => x.text.includes(`Reco ${reason.replace(/_/g, "")}`))!;
      expect(a.text.split("\n")[0]).toContain(ATTENTION_REASON_LABELS[reason]);
      expect(a.text.split("\n")[0]).toContain("Alpha");
      expect(a.text).toContain(`${APP}/seo/superviseur?site=${site.id}&etape=tout`);
    }
  });

  it("20 PR bloquées par leur page au même passage : un seul message par site, envoyé une fois le passage fini", async () => {
    const at = ago(1);
    const sites = [await mkSite("Alpha"), await mkSite("Beta")];
    for (const site of sites) {
      for (let i = 0; i < 20; i++) await mkState((await mkReco(site.id, { title: `Page ${i}` })).id, { attentionReason: "PUBLICATION_BLOCKED", attentionAt: at });
    }
    const out = await n.collectAutopilotAlerts(settings(), ctx);
    expect(out).toHaveLength(2);
    const alpha = out.find((a) => a.text.includes("Alpha"))!;
    expect(alpha.text.split("\n")[0]).toMatch(/Alpha — 20 PR bloquées depuis 3 jours/);
    expect(alpha.text).toContain("… et 15 autres");
    expect(alpha.text).toContain(`${APP}/seo/superviseur?site=${sites[0].id}`);
    // Même passage relu plus tard : même clé, donc pas de second envoi.
    const later = await n.collectAutopilotAlerts(settings(), { ...ctx, now: new Date(NOW.getTime() + 60_000) });
    expect(later.map((a) => a.key).sort()).toEqual(out.map((a) => a.key).sort());
    // Passage peut-être encore en cours : on attend, pour ne pas oublier les PR suivantes.
    expect(await n.collectAutopilotAlerts(settings(), { ...ctx, now: new Date(at.getTime() + 60_000) })).toEqual([]);
  });

  it("refus du vérificateur : premier motif, masqué et court", async () => {
    const site = await mkSite("Alpha");
    const r = await mkReco(site.id, { title: `Titre ${TOKEN}` });
    await mkState(r.id, {
      attentionReason: "VERIFIER_REFUSED",
      attentionAt: ago(1),
      verifyReasons: JSON.stringify([
        { code: "INVENTED_PRICE", message: `Prix inventé : 25 000 FCFA ${TOKEN} ${"détail ".repeat(60)}` },
        { code: "OTHER", message: "Second motif" },
      ]),
    });
    const [a] = await n.collectAutopilotAlerts(settings(), ctx);
    const motif = a.text.split("\n").find((l) => l.startsWith("Motif : "))!;
    expect(motif).toContain("Prix inventé");
    expect(motif.length).toBeLessThanOrEqual(130);
    expect(a.text).not.toContain("Second motif");
    expect(a.text).not.toContain(TOKEN);
    expect(a.text).not.toContain("a1B2c3D4");
  });

  it("la clé suit la recommandation, la raison et la date d'attention", async () => {
    const site = await mkSite("Alpha");
    const r = await mkReco(site.id);
    const at = ago(2);
    await mkState(r.id, { attentionReason: "CI_FAILING", attentionAt: at });
    const [first] = await n.collectAutopilotAlerts(settings(), ctx);
    expect(first.key).toBe(`seo-autopilot:${r.id}:CI_FAILING:${at.toISOString()}`);
    const [again] = await n.collectAutopilotAlerts(settings(), ctx);
    expect(again.key).toBe(first.key);

    // Nouvelle attention (autre date) : nouvelle alerte.
    await db.prisma.autopilotRecState.update({ where: { recommendationId: r.id }, data: { attentionAt: ago(1) } });
    const [next] = await n.collectAutopilotAlerts(settings(), ctx);
    expect(next.key).not.toBe(first.key);
  });

  it("respecte la fenêtre `since` et ignore une attention effacée", async () => {
    const site = await mkSite("Alpha");
    const old = await mkReco(site.id, { title: "Ancienne" });
    await mkState(old.id, { attentionReason: "CI_FAILING", attentionAt: new Date(SINCE.getTime() - 1000) });
    const cleared = await mkReco(site.id, { title: "Effacée" });
    await mkState(cleared.id, { attentionReason: null, attentionAt: null });
    const fresh = await mkReco(site.id, { title: "Récente" });
    await mkState(fresh.id, { attentionReason: "MERGE_CONFLICT", attentionAt: ago(1) });
    const out = await n.collectAutopilotAlerts(settings(), ctx);
    expect(out).toHaveLength(1);
    expect(out[0].text).toContain("Récente");
  });

  it("interrupteur coupé : aucune alerte immédiate", async () => {
    const site = await mkSite("Alpha");
    const r = await mkReco(site.id);
    await mkState(r.id, { attentionReason: "CI_FAILING", attentionAt: ago(1) });
    await mkEvent("BUDGET_REACHED", { createdAt: ago(1) });
    expect(await n.collectAutopilotAlerts(settings({ alertAutopilot: false }), ctx)).toEqual([]);
  });
});

describe("alertes du journal", () => {
  it("budget atteint et abonnement non prêt (critique) alertent ; une bascule non critique non", async () => {
    const site = await mkSite("Alpha");
    const budget = await mkEvent("BUDGET_REACHED", { siteId: site.id, severity: "WARNING", message: "Budget mensuel du site atteint.", createdAt: ago(1) });
    const critical = await mkEvent("AUTH_MODE_SWITCHED", { severity: "CRITICAL", message: `Abonnement non prêt ${TOKEN}`, createdAt: ago(2) });
    await mkEvent("AUTH_MODE_SWITCHED", { severity: "INFO", message: "Bascule normale.", createdAt: ago(3) });
    await mkEvent("BUDGET_REACHED", { message: "Trop ancien.", createdAt: new Date(SINCE.getTime() - 1000) });
    const out = await n.collectAutopilotAlerts(settings(), ctx);
    expect(budget.id).toBeTruthy();
    expect(out.map((a) => a.key).sort()).toEqual([`seo-autopilot:budget:${ago(1).toISOString().slice(0, 7)}:${site.id}`, `seo-autopilot:event:${critical.id}`].sort());
    const b = out.find((a) => a.key.includes(":budget:"))!;
    expect(b.text).toContain("budget atteint");
    expect(b.text).toContain("(Alpha)");
    expect(b.text).toContain(`${APP}/seo/autopilote`);
    const c = out.find((a) => a.key.endsWith(critical.id))!;
    expect(c.text).toContain("abonnement");
    expect(c.text).not.toContain(TOKEN);
  });
});

describe("budget : une alerte par mois et par portée", () => {
  it("deux événements du même mois et de la même portée = une alerte ; autre portée = une autre", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await mkEvent("BUDGET_REACHED", { siteId: a.id, rule: "CAP_SITE_BUDGET", createdAt: ago(1) });
    await mkEvent("BUDGET_REACHED", { siteId: a.id, rule: "CAP_SITE_BUDGET", createdAt: ago(2) });
    await mkEvent("BUDGET_REACHED", { siteId: b.id, rule: "CAP_SITE_BUDGET", createdAt: ago(3) });
    await mkEvent("BUDGET_REACHED", { rule: "CAP_GLOBAL_BUDGET", createdAt: ago(4) });
    const out = await n.collectAutopilotAlerts(settings(), ctx);
    expect(out).toHaveLength(3);
    expect(new Set(out.map((x) => x.key)).size).toBe(3);
  });
});

describe("résumé du lundi", () => {
  it("déjà envoyé cette semaine : rien n'est construit ni émis", async () => {
    await dataset();
    const monday = settings({ autopilotWeekly: true, alertAutopilot: false });
    await db.prisma.alertLog.create({ data: { dedupKey: "seo-autopilot-weekly:2026-W44", kind: "seo-autopilot-weekly", text: "x", status: "SENT" } });
    const spy = vi.spyOn(db.prisma.site, "findMany");
    expect(await n.collectAutopilotAlerts(monday, ctx)).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    // Envoi échoué : on réessaie.
    await db.prisma.alertLog.update({ where: { dedupKey: "seo-autopilot-weekly:2026-W44" }, data: { status: "FAILED" } });
    expect(await n.collectAutopilotAlerts(monday, ctx)).toHaveLength(1);
    spy.mockRestore();
  });

  async function dataset() {
    const alpha = await mkSite("Alpha");
    const beta = await mkSite("Beta");
    const gamma = await mkSite("Gamma", { archivedAt: OLD });
    await mkSite("Delta"); // aucun contenu : absent du résumé

    // Alpha : 3 détectées dans la semaine (dont 2 PR), 1 en ligne par l'autopilote, 1 à valider, 1 action manuelle.
    await mkReco(alpha.id, { createdAt: IN_WEEK, status: "PROPOSED" });
    await mkReco(alpha.id, { createdAt: IN_WEEK, status: "PR_OPEN", kind: "CODE" });
    await mkReco(alpha.id, { createdAt: IN_WEEK, status: "READY_TO_MERGE", kind: "CODE" });
    const done = await mkReco(alpha.id, { status: "DONE" });
    await mkState(done.id, { mergedBy: "AUTOPILOT", mergedAt: IN_WEEK, postDeployAt: IN_WEEK });
    const oldDone = await mkReco(alpha.id, { status: "DONE" });
    await mkState(oldDone.id, { mergedBy: "AUTOPILOT", mergedAt: OLD, postDeployAt: OLD });
    const waiting = await mkReco(alpha.id, { status: "FAILED" });
    await mkState(waiting.id, { attentionReason: "CI_FAILING", attentionAt: IN_WEEK });
    await mkReco(alpha.id, { kind: "EXTERNAL_MANUAL", status: "PROPOSED" });
    await mkReco(alpha.id, { kind: "EXTERNAL_MANUAL", status: "DONE" });
    await mkEvent("AUTO_APPROVED", { siteId: alpha.id });
    await mkEvent("AUTO_APPROVED", { siteId: alpha.id });
    await mkEvent("AUTO_APPROVED", { siteId: alpha.id, createdAt: OLD });
    await mkEvent("MERGED", { siteId: alpha.id });

    // Beta : 1 détectée, 1 retour arrière.
    const rb = await mkReco(beta.id, { createdAt: IN_WEEK, status: "ROLLED_BACK" });
    await mkState(rb.id, { rollbackState: "DONE" });
    await mkEvent("ROLLBACK_DONE", { siteId: beta.id });

    // Gamma (archivé) : ignoré.
    await mkReco(gamma.id, { createdAt: IN_WEEK });
    await mkEvent("AUTO_APPROVED", { siteId: gamma.id });

    // Dépenses.
    const run = (costUsd: number | null, authMode: string | null, createdAt = IN_WEEK, extra: { auto?: boolean; kind?: "PR_REVIEW" } = {}) =>
      db.prisma.claudeRun.create({ data: { title: "run", costUsd, authMode, createdAt, ...extra } });
    await run(1.5, "API");
    await run(4, "API", IN_WEEK, { auto: true });
    await run(0.75, "SUBSCRIPTION", IN_WEEK, { auto: true });
    await run(0.25, null, IN_WEEK, { kind: "PR_REVIEW" });
    await run(7, "API", OLD, { auto: true });
    await run(0.5, null);
    await run(2.25, "SUBSCRIPTION");
    await run(null, "API");
    await run(9, "API", OLD);
    const spend = (costUsd: number, service: string, createdAt = IN_WEEK) => db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", service, costUsd, createdAt } });
    await spend(0.3, "serp");
    await spend(0.2, "serp_pending");
    await spend(5, "serp", OLD);
    return { alpha, beta };
  }

  it("chiffres attendus sur un jeu de données construit", async () => {
    const { alpha, beta } = await dataset();
    const s = await n.buildWeeklySummary(NOW);
    expect(s.weekKey).toBe("2026-W44");
    expect(new Date(s.to).getTime() - new Date(s.from).getTime()).toBe(7 * DAY);
    expect(s).toMatchObject({
      detected: 4,
      approved: 2,
      merged: 1,
      live: 1,
      rolledBack: 1,
      waitingForYou: 1,
      manualActions: 1,
      openPrs: 2,
      aiSpendApiUsd: 6.25,
      aiSpendSubscriptionUsd: 3,
      aiSpendUsd: 9.25,
      aiSpendAutopilotUsd: 5,
      aiSpendAutopilotApiUsd: 4.25,
      aiSpendAutopilotSubscriptionUsd: 0.75,
      dataForSeoSpendUsd: 0.3,
    });
    expect(s.perSite.map((d) => d.name)).toEqual(["Alpha", "Beta"]);
    expect(s.perSite[0]).toMatchObject({ siteId: alpha.id, detected: 3, approved: 2, openPrs: 2, merged: 1, live: 1, waitingForYou: 1, manualActions: 1, rolledBack: 0 });
    expect(s.perSite[1]).toMatchObject({ siteId: beta.id, detected: 1, rolledBack: 1, approved: 0 });
    expect(s.sites.map((x) => x.siteId)).toEqual([alpha.id, beta.id]);
    for (const x of s.sites) expect(x).toMatchObject({ healthScore: null, healthDelta: null, clicksDeltaPct: null, visibilityDelta: null });

    const text = n.renderWeeklySummary(s, APP);
    expect(text).toContain("Détectées 4");
    expect(text).toMatch(/9,25\s\$ au total, dont autopilote 5,00\s\$/);
    expect(text).toContain("• Alpha");
    expect(text).toContain("• Beta");
    expect(text).not.toContain("Gamma");
    expect(text.length).toBeLessThanOrEqual(1500);
  });

  it("le lundi à l'heure du résumé : une alerte groupée, clé de la semaine ISO, la même deux fois", async () => {
    await dataset();
    const monday = settings({ autopilotWeekly: true, alertAutopilot: false });
    const [a] = await n.collectAutopilotAlerts(monday, ctx);
    expect(a).toMatchObject({ kind: "seo-autopilot-weekly", key: "seo-autopilot-weekly:2026-W44" });
    expect(a.text).toContain("Autopilote SEO");
    const later = { ...ctx, now: new Date(2026, 9, 26, 10, 0) };
    const [b] = await n.collectAutopilotAlerts(monday, later);
    expect(b.key).toBe(a.key);
    // Semaine suivante : nouvelle clé.
    const next = await n.collectAutopilotAlerts(monday, { ...ctx, now: new Date(2026, 10, 2, 8, 30) });
    expect(next[0].key).toBe("seo-autopilot-weekly:2026-W45");
  });

  it("pas de résumé hors lundi, avant l'heure, interrupteur coupé ou avant l'activation", async () => {
    await dataset();
    const on = settings({ autopilotWeekly: true, alertAutopilot: false });
    expect(await n.collectAutopilotAlerts(on, { ...ctx, now: new Date(2026, 9, 27, 8, 30) })).toEqual([]); // mardi
    expect(await n.collectAutopilotAlerts(on, { ...ctx, now: new Date(2026, 9, 26, 7, 0) })).toEqual([]); // avant 8 h
    expect(await n.collectAutopilotAlerts(settings({ autopilotWeekly: false, alertAutopilot: false }), ctx)).toEqual([]);
    expect(await n.collectAutopilotAlerts({ ...on, enabledSince: new Date(2026, 9, 26, 9, 0) }, ctx)).toEqual([]);
  });

  it("aucun site actif ni activité : pas de message", async () => {
    await mkSite("Delta");
    const out = await n.collectAutopilotAlerts(settings({ autopilotWeekly: true, alertAutopilot: false }), ctx);
    expect(out).toEqual([]);
    const s = await n.buildWeeklySummary(NOW);
    expect(s.perSite).toEqual([]);
  });
});

describe("résumé du lundi : clics sur la période finie au dernier jour livré par Google", () => {
  // Fin théorique calculée comme le tableau de bord (jour à Los Angeles moins GSC_LAG_DAYS), quel que soit le fuseau de la machine.
  const NOMINAL = shiftDays(todayIso(NOW, "America/Los_Angeles"), -GSC_LAG_DAYS);

  /** Site actif dans la semaine, avec 70 jours de 10 clics (device ALL, aucun trou) finissant à `lastDay`. */
  async function siteWithClicks(name: string, lastDay: string) {
    const site = await mkSite(name, { gscProperty: `sc-domain:${name.toLowerCase()}.com` });
    await mkReco(site.id, { createdAt: IN_WEEK, status: "PROPOSED" });
    await db.prisma.gscDay.createMany({
      data: Array.from({ length: 70 }, (_, i) => ({ siteId: site.id, date: shiftDays(lastDay, -i), device: "ALL", clicks: 10, impressions: 100, ctr: 0.1, position: 5 })),
    });
    return site;
  }
  const lineOf = (text: string, name: string) => text.split("\n").find((l) => l.startsWith(`• ${name}`)) ?? "";

  beforeEach(async () => {
    await db.prisma.gscDay.deleteMany();
  });

  it("données à jour : variation sans date, message identique à avant ; retard de 1 à 3 jours : variation nulle et fin réelle citée ; source arrêtée : comme avant", async () => {
    await siteWithClicks("AJour", NOMINAL);
    for (const lag of [1, 2, 3]) await siteWithClicks(`Retard${lag}`, shiftDays(NOMINAL, -lag));
    await siteWithClicks("Arrete", shiftDays(NOMINAL, -10));

    const s = await n.buildWeeklySummary(NOW);
    const m = new Map(s.sites.map((x) => [x.name, x]));
    expect(m.get("AJour")).toMatchObject({ clicksDeltaPct: 0 });
    expect(m.get("AJour")).not.toHaveProperty("clicksUntil");
    for (const lag of [1, 2, 3]) expect(m.get(`Retard${lag}`)).toMatchObject({ clicksDeltaPct: 0, clicksUntil: shiftDays(NOMINAL, -lag) });
    expect(m.get("Arrete")).toMatchObject({ clicksDeltaPct: null });
    expect(m.get("Arrete")).not.toHaveProperty("clicksUntil");

    const text = n.renderWeeklySummary(s, APP);
    expect(lineOf(text, "AJour")).toBe("• AJour : 1 détectée, clics 0 %");
    const d = shiftDays(NOMINAL, -2);
    expect(lineOf(text, "Retard2")).toBe(`• Retard2 : 1 détectée, clics 0 % (données jusqu'au ${d.slice(8, 10)}/${d.slice(5, 7)})`);
    expect(lineOf(text, "Arrete")).toBe("• Arrete : 1 détectée");
  });
});
