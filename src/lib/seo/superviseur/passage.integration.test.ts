import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollectContext, CollectResult, Collector } from "./collecteurs/types";
import type { RecommendationCandidate } from "./types";
import { SUPERVISOR_MAX_NEW_PER_SITE_PASS } from "./types";

/** Passage du superviseur contre une VRAIE base SQLite temporaire, avec des collecteurs injectés (aucun appel externe). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let passage: typeof import("./passage");
let journal: typeof import("./journal");
let store: typeof import("./store");
let collecteurs: typeof import("./collecteurs");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-passage-"));
  const url = toUrl(join(dir, "passage.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  passage = await import("./passage");
  journal = await import("./journal");
  store = await import("./store");
  collecteurs = await import("./collecteurs");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoSupervisorPass.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.seoWordPressConnection.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const mkSite = (domain: string, extra: { umamiWebsiteId?: string; archivedAt?: Date } = {}) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });

const cand = (siteId: string, key: string, over: Partial<RecommendationCandidate> = {}): RecommendationCandidate => ({
  siteId,
  source: "AUDIT",
  key,
  title: `Recommandation ${key}`,
  priority: "MEDIUM",
  ...over,
});

/** Collecteur de test : renvoie les candidates données par site (clé = domaine). */
function fakeCollector(bySite: Record<string, RecommendationCandidate[] | Error>, spy?: (ctx: CollectContext) => void): Collector {
  return async (ctx): Promise<CollectResult> => {
    spy?.(ctx);
    const value = bySite[ctx.site.domain] ?? [];
    if (value instanceof Error) throw value;
    return { source: "AUDIT", unchanged: false, candidates: value.map((c) => ({ ...c, siteId: ctx.site.id })) };
  };
}

const count = () => db.prisma.seoRecommendation.count();

describe("runSupervisorPass : sites, idempotence, journal", () => {
  it("inspecte tous les sites non archivés, avec ou sans Umami, et ignore les sites archivés", async () => {
    const a = await mkSite("avec-umami.test", { umamiWebsiteId: "umami-1" });
    const b = await mkSite("sans-umami.test");
    await mkSite("archive.test", { archivedAt: new Date() });
    const seen: string[] = [];
    const res = await passage.runSupervisorPass({
      trigger: "MANUAL",
      deps: { collectors: [fakeCollector({ "avec-umami.test": [cand(a.id, "k1"), cand(a.id, "k2")], "sans-umami.test": [cand(b.id, "k1")] }, (c) => seen.push(c.site.domain))] },
    });
    expect(seen.sort()).toEqual(["avec-umami.test", "sans-umami.test"]);
    expect(res).toMatchObject({ trigger: "MANUAL", sitesChecked: 2, newRecommendations: 3, updatedRecommendations: 0, errors: [] });
    expect(await count()).toBe(3);
    const last = await journal.lastPass();
    expect(last).toMatchObject({ id: res.passId, trigger: "MANUAL", sitesChecked: 2, newRecommendations: 3 });
    expect(last?.finishedAt).not.toBeNull();
  });

  it("un deuxième passage identique ne crée rien (idempotence) et rafraîchit les existantes", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test", { umamiWebsiteId: "u" });
    const collectors = [fakeCollector({ "a.test": [cand(a.id, "k1")], "b.test": [cand(b.id, "k1"), cand(b.id, "k2")] })];
    const first = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    const second = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    expect(first.newRecommendations).toBe(3);
    expect(second).toMatchObject({ newRecommendations: 0, updatedRecommendations: 3, errors: [] });
    expect(await count()).toBe(3);
  });

  it("limite le passage aux sites demandés", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", siteIds: [b.id], deps: { collectors: [fakeCollector({ "a.test": [cand(a.id, "k")], "b.test": [cand(b.id, "k")] })] } });
    expect(res.sitesChecked).toBe(1);
    expect(await db.prisma.seoRecommendation.count({ where: { siteId: a.id } })).toBe(0);
    expect(await db.prisma.seoRecommendation.count({ where: { siteId: b.id } })).toBe(1);
  });

  it("ne rouvre pas une recommandation rejetée", async () => {
    const a = await mkSite("a.test");
    const collectors = [fakeCollector({ "a.test": [cand(a.id, "k1")] })];
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    const row = await db.prisma.seoRecommendation.findFirstOrThrow();
    await store.dismissRecommendation(row.id);
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    expect(res.newRecommendations).toBe(0);
    expect((await db.prisma.seoRecommendation.findFirstOrThrow()).status).toBe("DISMISSED");
  });
});

describe("runSupervisorPass : plafond et isolation des erreurs", () => {
  it("plafonne les nouvelles recommandations par site, les plus prioritaires d'abord, et reprend le reste au passage suivant", async () => {
    const a = await mkSite("a.test");
    const total = SUPERVISOR_MAX_NEW_PER_SITE_PASS + 5;
    const candidates = [
      ...Array.from({ length: total - 2 }, (_, i) => cand(a.id, `moy-${i}`, { priority: "MEDIUM" })),
      cand(a.id, "haute-1", { priority: "HIGH" }),
      cand(a.id, "haute-2", { priority: "HIGH" }),
    ];
    const collectors = [fakeCollector({ "a.test": candidates })];
    const first = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    expect(first.newRecommendations).toBe(SUPERVISOR_MAX_NEW_PER_SITE_PASS);
    expect(first.capped).toBe(5);
    expect(first.errors.join("\n")).toContain("plafond");
    const highs = await db.prisma.seoRecommendation.count({ where: { priority: "HIGH" } });
    expect(highs).toBe(2);

    const second = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    expect(second.newRecommendations).toBe(5);
    expect(await count()).toBe(total);
  });

  it("le plafond est propre à chaque site", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    const many = (id: string) => Array.from({ length: SUPERVISOR_MAX_NEW_PER_SITE_PASS + 3 }, (_, i) => cand(id, `k-${i}`));
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [fakeCollector({ "a.test": many(a.id), "b.test": many(b.id) })] } });
    expect(res.newRecommendations).toBe(2 * SUPERVISOR_MAX_NEW_PER_SITE_PASS);
  });

  it("l'échec d'un site n'arrête pas les autres et il est consigné", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    const res = await passage.runSupervisorPass({
      trigger: "MANUAL",
      deps: { collectors: [fakeCollector({ "a.test": new Error("lecture impossible"), "b.test": [cand(b.id, "k")] })] },
    });
    expect(res.sitesChecked).toBe(2);
    expect(res.newRecommendations).toBe(1);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain("a.test");
    expect(res.errors[0]).toContain("lecture impossible");
    expect(await db.prisma.seoRecommendation.count({ where: { siteId: a.id } })).toBe(0);
    const last = await journal.lastPass();
    expect(last?.errors).toContain("lecture impossible");
    expect(last?.finishedAt).not.toBeNull();
  });

  it("l'échec d'un collecteur n'empêche pas les autres collecteurs du même site", async () => {
    const a = await mkSite("a.test");
    const failing: Collector = async () => {
      throw new Error("source cassée");
    };
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [failing, fakeCollector({ "a.test": [cand(a.id, "k")] })] } });
    expect(res.newRecommendations).toBe(1);
    expect(res.errors).toHaveLength(1);
  });
});

describe("runSupervisorPass : détection de changement", () => {
  it("un passage automatique transmet le début du dernier passage propre ; un passage à la demande relit tout", async () => {
    const a = await mkSite("a.test");
    const sinceSeen: (Date | null)[] = [];
    const collectors = [fakeCollector({ "a.test": [cand(a.id, "k")] }, (c) => sinceSeen.push(c.since))];
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors } });
    const first = await journal.lastPass();
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors } });
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    expect(sinceSeen[0]).toBeNull();
    expect(sinceSeen[1]?.getTime()).toBe(first?.startedAt.getTime());
    expect(sinceSeen[2]).toBeNull();
  });

  it("un passage partiel (siteIds) ne sert jamais de référence : AUTO, audit du site B terminé, MANUAL {A}, AUTO relit B", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    const sinceByDomain: Record<string, (Date | null)[]> = { "a.test": [], "b.test": [] };
    const collectors = [fakeCollector({ "a.test": [cand(a.id, "k")], "b.test": [cand(b.id, "k")] }, (c) => sinceByDomain[c.site.domain].push(c.since))];
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors } });
    const premier = await journal.lastPass();
    // (Entre-temps, l'audit du site B se termine ; puis un passage à la demande limité au site A.)
    await passage.runSupervisorPass({ trigger: "MANUAL", siteIds: [a.id], deps: { collectors } });
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors } });
    // Dernier AUTO : le début du premier passage COMPLET sert de référence, pas celui du passage partiel.
    expect(sinceByDomain["b.test"].at(-1)?.getTime()).toBe(premier?.startedAt.getTime());
    expect(sinceByDomain["a.test"].at(-1)?.getTime()).toBe(premier?.startedAt.getTime());
  });

  it("un passage sur événement relit tout (since nul) et, limité à un site, ne sert pas de référence au passage automatique suivant", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    const sinceByDomain: Record<string, (Date | null)[]> = { "a.test": [], "b.test": [] };
    const collectors = [fakeCollector({ "a.test": [cand(a.id, "k")], "b.test": [cand(b.id, "k")] }, (c) => sinceByDomain[c.site.domain].push(c.since))];
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors } });
    const premier = await journal.lastPass();
    await passage.runSupervisorPass({ trigger: "EVENT", siteIds: [a.id], deps: { collectors } });
    // Le passage EVENT relit tout, même quand un passage complet précède.
    expect(sinceByDomain["a.test"].at(-1)).toBeNull();
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors } });
    expect(sinceByDomain["b.test"].at(-1)?.getTime()).toBe(premier?.startedAt.getTime());
    expect(sinceByDomain["a.test"].at(-1)?.getTime()).toBe(premier?.startedAt.getTime());
  });

  it("deux démarrages simultanés dans le même processus : un seul passe", async () => {
    await mkSite("a.test");
    const results = await Promise.allSettled([
      passage.startSupervisorPass({ trigger: "MANUAL", deps: { collectors: [] } }),
      passage.startSupervisorPass({ trigger: "MANUAL", deps: { collectors: [] } }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const ok = results.find((r) => r.status === "fulfilled");
    if (ok?.status === "fulfilled") await ok.value.done;
    expect(await db.prisma.seoSupervisorPass.count()).toBe(1);
  });

  it("après un passage en erreur, le suivant relit tout", async () => {
    await mkSite("a.test");
    const sinceSeen: (Date | null)[] = [];
    const spy = (c: CollectContext) => sinceSeen.push(c.since);
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors: [fakeCollector({ "a.test": new Error("panne") }, spy)] } });
    await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors: [fakeCollector({ "a.test": [] }, spy)] } });
    expect(sinceSeen).toEqual([null, null]);
  });

  it("une source inchangée n'est pas retraitée : ni dépôt ni résolution", async () => {
    const a = await mkSite("a.test");
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [fakeCollector({ "a.test": [cand(a.id, "k")] })] } });
    const unchanged: Collector = async () => ({ source: "AUDIT", unchanged: true, candidates: [] });
    const res = await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors: [unchanged] } });
    expect(res).toMatchObject({ newRecommendations: 0, updatedRecommendations: 0, sourcesUnchanged: 1, sourcesRead: 0, vanished: [], resolved: 0 });
    expect((await db.prisma.seoRecommendation.findFirstOrThrow()).seenCount).toBe(1);
  });
});

describe("runSupervisorPass : résolution automatique", () => {
  it("résout les recommandations PROPOSED dont la situation a disparu ; jamais une approuvée ni une rejetée", async () => {
    const a = await mkSite("a.test");
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [fakeCollector({ "a.test": [cand(a.id, "k1"), cand(a.id, "k2"), cand(a.id, "k3")] })] } });
    const byTitle = (t: string) => db.prisma.seoRecommendation.findFirstOrThrow({ where: { title: `Recommandation ${t}` } });
    await store.approveRecommendation((await byTitle("k2")).id);
    await store.dismissRecommendation((await byTitle("k3")).id);
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [fakeCollector({ "a.test": [] })] } });
    // k1 (PROPOSED) a disparu ; k2 (APPROUVÉE) et k3 (REJETÉE) ne sont jamais touchées.
    expect(res.vanished.map((v) => v.title)).toEqual(["Recommandation k1"]);
    expect(res.resolved).toBe(1);
    const statuses = (await db.prisma.seoRecommendation.findMany({ orderBy: { title: "asc" } })).map((r) => r.status);
    expect(statuses).toEqual(["RESOLVED", "APPROVED", "DISMISSED"]);
  });

  it("de bout en bout : déposée, résolue quand le constat disparaît, rouverte quand il revient", async () => {
    const a = await mkSite("a.test");
    const present = fakeCollector({ "a.test": [cand(a.id, "k1")] });
    const absent = fakeCollector({ "a.test": [] });
    const row = () => db.prisma.seoRecommendation.findFirstOrThrow();

    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [present] } });
    expect(await row()).toMatchObject({ status: "PROPOSED", seenCount: 1 });

    const second = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [absent] } });
    expect(second.resolved).toBe(1);
    expect(await row()).toMatchObject({ status: "RESOLVED", seenCount: 1, decidedAt: null });

    // Une recommandation déjà résolue n'est plus signalée ni recomptée.
    const again = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [absent] } });
    expect(again).toMatchObject({ resolved: 0, vanished: [] });

    const third = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [present] } });
    expect(third).toMatchObject({ newRecommendations: 0, updatedRecommendations: 1, resolved: 0 });
    expect(await row()).toMatchObject({ status: "PROPOSED", seenCount: 2 });
    expect(await count()).toBe(1);
  });

  it("ne résout rien d'une source en échec (exception du collecteur), seulement de celles relues", async () => {
    const a = await mkSite("a.test");
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [fakeCollector({ "a.test": [cand(a.id, "k1")] })] } });
    const boom = fakeCollector({ "a.test": new Error("source indisponible") });
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [boom] } });
    expect(res).toMatchObject({ resolved: 0, vanished: [] });
    expect(res.errors.join(" ")).toContain("source indisponible");
    expect((await db.prisma.seoRecommendation.findFirstOrThrow()).status).toBe("PROPOSED");
  });

  it("ne résout pas les recommandations d'une autre source que celle relue", async () => {
    const a = await mkSite("a.test");
    const agent: Collector = async (ctx) => ({ source: "AGENT", unchanged: false, candidates: [{ ...cand(ctx.site.id, "ka"), source: "AGENT" }] });
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [agent, fakeCollector({ "a.test": [cand(a.id, "k1")] })] } });
    // Au passage suivant seule la source AUDIT est relue (et vide) : la recommandation AGENT reste proposée.
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [fakeCollector({ "a.test": [] })] } });
    expect(res.resolved).toBe(1);
    const rows = await db.prisma.seoRecommendation.findMany({ orderBy: { source: "asc" } });
    expect(rows.map((r) => `${r.source}:${r.status}`)).toEqual(["AGENT:PROPOSED", "AUDIT:RESOLVED"]);
  });

  it("ne résout pas automatiquement les recommandations PROPOSED de source SUPERVISOR (ex: sujets de blog)", async () => {
    const a = await mkSite("a.test");
    const blog1: Collector = async (ctx) => ({
      source: "SUPERVISOR",
      unchanged: false,
      candidates: [{ ...cand(ctx.site.id, "blog:keyword:sujet-1", { title: "Blog : Sujet 1" }), source: "SUPERVISOR" }],
    });
    const blog2: Collector = async (ctx) => ({
      source: "SUPERVISOR",
      unchanged: false,
      candidates: [{ ...cand(ctx.site.id, "blog:keyword:sujet-2", { title: "Blog : Sujet 2" }), source: "SUPERVISOR" }],
    });
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [blog1] } });
    const second = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [blog2] } });
    expect(second.resolved).toBe(0);
    expect(second.vanished).toEqual([]);
    const rows = await db.prisma.seoRecommendation.findMany({ orderBy: { title: "asc" } });
    expect(rows.map((r) => `${r.title}:${r.status}`)).toEqual(["Blog : Sujet 1:PROPOSED", "Blog : Sujet 2:PROPOSED"]);
  });

  it("ne signale pas une situation plafonnée mais toujours présente", async () => {
    const a = await mkSite("a.test");
    const total = SUPERVISOR_MAX_NEW_PER_SITE_PASS + 2;
    const collectors = [fakeCollector({ "a.test": Array.from({ length: total }, (_, i) => cand(a.id, `k-${i}`)) })];
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    const res = await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors } });
    expect(res.vanished).toEqual([]);
    expect(res.resolved).toBe(0);
  });
});

describe("runSupervisorPass : audits relancés", () => {
  it("met en file un audit par site sans doublon avec la file existante", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    await db.prisma.siteAudit.create({ data: { siteId: b.id, trigger: "SCHEDULED", status: "RUNNING" } });
    const chromium = () => "chromium-factice";
    const real = (await import("@/lib/seo/audit/job-queue")).enqueueAudit;
    const res = await passage.runSupervisorPass({
      trigger: "MANUAL",
      relaunchAudits: true,
      deps: { collectors: [], enqueueAudit: (siteId, trigger) => real(siteId, trigger, new Date(), { chromiumPath: chromium }) },
    });
    expect(res.auditsQueued).toBe(1);
    expect(res.errors).toEqual([]);
    expect(await db.prisma.siteAudit.count({ where: { siteId: a.id, status: "QUEUED" } })).toBe(1);
    expect(await db.prisma.siteAudit.count({ where: { siteId: b.id } })).toBe(1);

    const again = await passage.runSupervisorPass({
      trigger: "MANUAL",
      relaunchAudits: true,
      deps: { collectors: [], enqueueAudit: (siteId, trigger) => real(siteId, trigger, new Date(), { chromiumPath: chromium }) },
    });
    expect(again.auditsQueued).toBe(0);
    expect(await db.prisma.siteAudit.count()).toBe(2);
  });

  it("sans relaunchAudits, aucun audit n'est mis en file", async () => {
    await mkSite("a.test");
    const enqueue = vi.fn();
    await passage.runSupervisorPass({ trigger: "MANUAL", deps: { collectors: [], enqueueAudit: enqueue } });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("consigne un refus d'audit autre qu'un doublon, sans arrêter le passage", async () => {
    await mkSite("a.test");
    const res = await passage.runSupervisorPass({
      trigger: "MANUAL",
      relaunchAudits: true,
      deps: { collectors: [], enqueueAudit: async () => ({ ok: false, status: 400, message: "Chromium absent." }) },
    });
    expect(res.auditsQueued).toBe(0);
    expect(res.errors[0]).toContain("Chromium absent.");
  });
});

describe("passage en cours", () => {
  it("findRunningPass voit un passage ouvert récent, pas un passage terminé ni abandonné", async () => {
    expect(await passage.findRunningPass()).toBeNull();
    const now = new Date("2026-10-27T10:00:00.000Z");
    const open = await journal.startPass("MANUAL", new Date(now.getTime() - 60_000));
    expect((await passage.findRunningPass(now))?.id).toBe(open.id);
    // Abandonné (plus de 45 minutes sans fin) : ne bloque plus.
    expect(await passage.findRunningPass(new Date(now.getTime() + 50 * 60_000))).toBeNull();
    await journal.finishPass(open.id, { sitesChecked: 0, newRecommendations: 0, updatedRecommendations: 0, errors: [] });
    expect(await passage.findRunningPass(now)).toBeNull();
  });

  it("startSupervisorPass refuse un second passage tant que le premier tourne, et renvoie l'identifiant sans attendre", async () => {
    const a = await mkSite("a.test");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: Collector = async (ctx) => {
      await gate;
      return { source: "AUDIT", unchanged: false, candidates: [cand(ctx.site.id, "k")] };
    };
    const started = await passage.startSupervisorPass({ trigger: "MANUAL", deps: { collectors: [slow] } });
    await expect(passage.startSupervisorPass({ trigger: "MANUAL", deps: { collectors: [] } })).rejects.toMatchObject({ name: "PassageDejaEnCours", passId: started.passId });
    // Le passage automatique du worker ne fait rien pendant ce temps.
    const auto = await passage.runSupervisorPass({ trigger: "AUTO", deps: { collectors: [] } });
    expect(auto.passId).toBeNull();
    release();
    const done = await started.done;
    expect(done).toMatchObject({ passId: started.passId, newRecommendations: 1 });
    expect(await db.prisma.seoRecommendation.count({ where: { siteId: a.id } })).toBe(1);
    // Terminé : un nouveau passage est possible.
    const next = await passage.startSupervisorPass({ trigger: "MANUAL", deps: { collectors: [] } });
    await next.done;
  });
});

describe("collecteurs réels : aucun appel réseau", () => {
  it("un passage avec les collecteurs par défaut ne fait aucun appel réseau et dépose les constats attendus", async () => {
    const withUmami = await mkSite("avec-umami.test", { umamiWebsiteId: "umami-1" });
    const without = await mkSite("sans-umami.test");
    await db.prisma.seoAlert.createMany({
      data: [withUmami, without].map((s) => ({ siteId: s.id, kind: "page_error", dedupKey: `page_error|${s.id}|/x`, subject: "/x", title: "Page en erreur", severity: "critical", status: "OPEN" })),
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("appel réseau interdit pendant un passage"));
    const res = await passage.runSupervisorPass({ trigger: "MANUAL" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.errors).toEqual([]);
    expect(res.sitesChecked).toBe(2);
    expect(res.newRecommendations).toBe(2);
    const again = await passage.runSupervisorPass({ trigger: "MANUAL" });
    expect(again.newRecommendations).toBe(0);
    expect(collecteurs.COLLECTEURS.length).toBeGreaterThanOrEqual(6);
  });
});
