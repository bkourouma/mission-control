import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** État automatique d'une recommandation contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let e: typeof import("./etat-reco");
let store: typeof import("../superviseur/store");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-etatreco-"));
  const url = toUrl(join(dir, "etatreco.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  e = await import("./etat-reco");
  store = await import("../superviseur/store");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.autopilotRecState.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
let n = 0;
const mkReco = (siteId: string, extra: Record<string, unknown> = {}) =>
  db.prisma.seoRecommendation.create({ data: { siteId, source: "AUDIT", fingerprint: `f${++n}`, title: `Reco ${n}`, ...extra } });

const NOW = new Date("2026-10-31T15:30:00.000Z");
const MIDNIGHT = new Date("2026-10-31T00:00:00.000Z");
const HOUR = 3_600_000;

describe("getRecState et patchRecState", () => {
  it("aucun état : null", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    expect(await e.getRecState(r.id)).toBeNull();
  });

  it("crée l'état (upsert), convertit les JSON et fusionne les patchs suivants", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    const st = await e.patchRecState(r.id, {
      approvedBy: "AUTOPILOT",
      approvalRule: "POLICY_MATCH",
      verifyState: "DONE",
      verifyVerdict: "REFUS",
      verifyReasons: [{ code: "INVENTED_PRICE", message: "Prix inventé", file: "src/p.ts", line: 3 }],
      baselineSnapshot: { takenAt: NOW.toISOString(), pages: [{ url: "/", status: 200, title: "T", h1: "H", noindex: false, canonical: null, error: null }], sitemap: { status: 200, urlCount: 4 }, robots: { status: 200, disallowAll: false } },
      verifyAttempts: 2,
      verifyCostUsd: 0.4,
      mergedAt: NOW,
    });
    expect(st).toMatchObject({ recommendationId: r.id, approvedBy: "AUTOPILOT", verifyAttempts: 2, verifyCostUsd: 0.4, mergedAt: NOW, attentionReason: null });
    expect(st.verifyReasons).toEqual([{ code: "INVENTED_PRICE", message: "Prix inventé", file: "src/p.ts", line: 3 }]);
    expect(st.baselineSnapshot?.pages[0]?.url).toBe("/");

    const st2 = await e.patchRecState(r.id, { deployState: "RUNNING", postDeployResult: { ok: true, checkedAt: NOW.toISOString(), findings: [] }, verifyReasons: null });
    expect(st2).toMatchObject({ approvedBy: "AUTOPILOT", deployState: "RUNNING", verifyReasons: null, verifyVerdict: "REFUS" });
    expect(st2.postDeployResult).toEqual({ ok: true, checkedAt: NOW.toISOString(), findings: [] });
    expect(await db.prisma.autopilotRecState.count()).toBe(1);
    expect(await e.getRecState(r.id)).toEqual(st2);
  });

  it("masque et borne les textes libres", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    const st = await e.patchRecState(r.id, {
      verifiedHeadSha: "a".repeat(200),
      rollbackPrUrl: `https://user:motdepasse@github.com/x/y/pull/1?${"q".repeat(900)}`,
      verifyReasons: [{ code: "OTHER", message: `clé ghp_abcdefghijklmnopqrstuvwxyz0123456789 ${"m".repeat(900)}` }],
    });
    expect(st.verifiedHeadSha).toHaveLength(80);
    expect(st.rollbackPrUrl!.length).toBeLessThanOrEqual(500);
    expect(st.rollbackPrUrl).not.toContain("motdepasse");
    expect(st.verifyReasons![0]!.message.length).toBeLessThanOrEqual(500);
    expect(st.verifyReasons![0]!.message).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("recommandation inexistante : RecommendationIntrouvable", async () => {
    await expect(e.patchRecState("absente", { approvedBy: "USER" })).rejects.toThrow(store.RecommendationIntrouvable);
  });

  it("tolère des JSON illisibles en base : null", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    await db.prisma.autopilotRecState.create({
      data: { recommendationId: r.id, verifyReasons: "pas du json", baselineSnapshot: "[1]", postDeployResult: '{"ok":"oui"}', deployState: "INCONNU", attentionReason: "BIZARRE" },
    });
    const st = await e.getRecState(r.id);
    expect(st).toMatchObject({ verifyReasons: null, baselineSnapshot: null, postDeployResult: null, deployState: null, attentionReason: null });
  });

  it("la suppression de la recommandation supprime son état", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    await e.patchRecState(r.id, { approvedBy: "USER" });
    await db.prisma.seoRecommendation.delete({ where: { id: r.id } });
    expect(await db.prisma.autopilotRecState.count()).toBe(0);
  });
});

describe("attention", () => {
  it("setAttention : vrai la première fois, faux pour la même raison (attentionAt inchangé), vrai si la raison change", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    expect(await e.setAttention(r.id, "CI_FAILING", NOW)).toBe(true);
    expect(await e.setAttention(r.id, "CI_FAILING", new Date(NOW.getTime() + HOUR))).toBe(false);
    expect(await e.getRecState(r.id)).toMatchObject({ attentionReason: "CI_FAILING", attentionAt: NOW });
    const later = new Date(NOW.getTime() + 2 * HOUR);
    expect(await e.setAttention(r.id, "MERGE_CONFLICT", later)).toBe(true);
    expect(await e.getRecState(r.id)).toMatchObject({ attentionReason: "MERGE_CONFLICT", attentionAt: later });
  });

  it("clearAttention efface, puis la même raison est de nouveau nouvelle", async () => {
    const s = await mkSite();
    const r = await mkReco(s.id);
    await e.setAttention(r.id, "PROTECTED_PATH", NOW);
    await e.clearAttention(r.id);
    expect(await e.getRecState(r.id)).toMatchObject({ attentionReason: null, attentionAt: null });
    await e.clearAttention("absente");
    expect(await e.setAttention(r.id, "PROTECTED_PATH", NOW)).toBe(true);
  });

  it("recommandation inexistante : RecommendationIntrouvable", async () => {
    await expect(e.setAttention("absente", "CI_FAILING", NOW)).rejects.toThrow(store.RecommendationIntrouvable);
  });

  it("listAttention : filtre par date et par site, plus récentes d'abord", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const r1 = await mkReco(a.id, { prUrl: "https://github.com/x/y/pull/1" });
    const r2 = await mkReco(a.id);
    const r3 = await mkReco(b.id);
    const r4 = await mkReco(a.id);
    await e.setAttention(r1.id, "VERIFIER_REFUSED", new Date(NOW.getTime() - 3 * HOUR));
    await e.setAttention(r2.id, "CI_FAILING", NOW);
    await e.setAttention(r3.id, "ROLLBACK_FAILED", new Date(NOW.getTime() - HOUR));
    await e.patchRecState(r4.id, { approvedBy: "USER" });

    const tous = await e.listAttention({});
    expect(tous.map((x) => x.recommendationId)).toEqual([r2.id, r3.id, r1.id]);
    expect(tous[2]).toMatchObject({ siteId: a.id, reason: "VERIFIER_REFUSED", title: r1.title, prUrl: "https://github.com/x/y/pull/1" });
    expect((await e.listAttention({ siteId: a.id })).map((x) => x.recommendationId)).toEqual([r2.id, r1.id]);
    expect((await e.listAttention({ since: new Date(NOW.getTime() - 90 * 60_000) })).map((x) => x.recommendationId)).toEqual([r2.id, r3.id]);
    expect(await e.listAttention({ since: new Date(NOW.getTime() + HOUR) })).toEqual([]);
  });
});

describe("compteurs du jour", () => {
  it("countApprovalsToday : approbations de l'autopilote du site depuis minuit UTC", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const dedans1 = await mkReco(a.id, { decidedAt: MIDNIGHT });
    const dedans2 = await mkReco(a.id, { decidedAt: new Date(NOW.getTime() - HOUR) });
    const hier = await mkReco(a.id, { decidedAt: new Date(MIDNIGHT.getTime() - 1) });
    const humain = await mkReco(a.id, { decidedAt: NOW });
    const autre = await mkReco(b.id, { decidedAt: NOW });
    const sansDecision = await mkReco(a.id);
    for (const r of [dedans1, dedans2, hier, autre, sansDecision]) await e.patchRecState(r.id, { approvedBy: "AUTOPILOT" });
    await e.patchRecState(humain.id, { approvedBy: "USER" });
    expect(await e.countApprovalsToday(a.id, NOW)).toBe(2);
    expect(await e.countApprovalsToday(b.id, NOW)).toBe(1);
  });

  it("countMergesToday : fusions de l'autopilote du site depuis minuit UTC", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const r1 = await mkReco(a.id);
    const r2 = await mkReco(a.id);
    const r3 = await mkReco(a.id);
    const r4 = await mkReco(a.id);
    const r5 = await mkReco(b.id);
    await e.patchRecState(r1.id, { mergedBy: "AUTOPILOT", mergedAt: MIDNIGHT });
    await e.patchRecState(r2.id, { mergedBy: "AUTOPILOT", mergedAt: NOW });
    await e.patchRecState(r3.id, { mergedBy: "AUTOPILOT", mergedAt: new Date(MIDNIGHT.getTime() - 1) });
    await e.patchRecState(r4.id, { mergedBy: "USER", mergedAt: NOW });
    await e.patchRecState(r5.id, { mergedBy: "AUTOPILOT", mergedAt: NOW });
    expect(await e.countMergesToday(a.id, NOW)).toBe(2);
    expect(await e.countMergesToday(b.id, NOW)).toBe(1);
    expect(await e.countMergesToday(a.id, new Date(NOW.getTime() + 24 * HOUR))).toBe(0);
  });

  it("hasMergeInFlight : fusion CODE de l'autopilote encore MERGED ou DEPLOYING", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(false);

    const fait = await mkReco(a.id, { kind: "CODE", status: "DONE" });
    await e.patchRecState(fait.id, { mergedBy: "AUTOPILOT", mergedAt: NOW });
    const humain = await mkReco(a.id, { kind: "CODE", status: "MERGED" });
    await e.patchRecState(humain.id, { mergedBy: "USER", mergedAt: NOW });
    const autreSite = await mkReco(b.id, { kind: "CODE", status: "MERGED" });
    await e.patchRecState(autreSite.id, { mergedBy: "AUTOPILOT", mergedAt: NOW });
    const wp = await mkReco(a.id, { kind: "WORDPRESS_DRAFT", status: "MERGED" });
    await e.patchRecState(wp.id, { mergedBy: "AUTOPILOT", mergedAt: NOW });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(false);
    expect(await e.hasMergeInFlight(b.id, NOW)).toBe(true);

    const enCours = await mkReco(a.id, { kind: "CODE", status: "MERGED" });
    await e.patchRecState(enCours.id, { mergedBy: "AUTOPILOT", mergedAt: NOW });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(true);

    await db.prisma.seoRecommendation.update({ where: { id: enCours.id }, data: { status: "DEPLOYING" } });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(true);
    await db.prisma.seoRecommendation.update({ where: { id: enCours.id }, data: { status: "DONE" } });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(false);
  });

  it("hasMergeInFlight : une intention de fusion non confirmée compte, la recommandation examinée est écartée", async () => {
    const a = await mkSite("a.com");
    const intention = await mkReco(a.id, { kind: "CODE", status: "READY_TO_MERGE" });
    await e.patchRecState(intention.id, { mergedBy: "AUTOPILOT", mergedAt: NOW, mergeCommitSha: null });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(true);
    expect(await e.hasMergeInFlight(a.id, NOW, intention.id)).toBe(false);
    await db.prisma.seoRecommendation.update({ where: { id: intention.id }, data: { status: "VERIFYING" } });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(true);
    // Confirmée mais statut pas encore avancé : la réconciliation n'a pas terminé, la fusion reste en cours.
    await e.patchRecState(intention.id, { mergeCommitSha: "c".repeat(40) });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(true);
    // Annulée, ou fusion manuelle : ne compte pas.
    await e.patchRecState(intention.id, { mergedBy: null, mergedAt: null, mergeCommitSha: null });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(false);
    const humain = await mkReco(a.id, { kind: "CODE", status: "READY_TO_MERGE" });
    await e.patchRecState(humain.id, { mergedBy: "USER", mergedAt: NOW });
    expect(await e.hasMergeInFlight(a.id, NOW)).toBe(false);
  });
});
