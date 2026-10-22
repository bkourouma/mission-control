import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** File des audits contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/audit/job-queue");
let settingsLib: typeof import("@/lib/seo/audit/schedule-settings");
let sched: typeof import("@/lib/seo/audit/schedule");
let render: typeof import("@/lib/seo/audit/render-path");

const NOW = new Date("2026-10-21T15:00:00Z");
const min = (n: number) => n * 60_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

let seq = 0;
const makeSite = async (extra: Record<string, unknown> = {}) => {
  seq++;
  return (await db.prisma.site.create({ data: { name: `Site ${seq}`, domain: `site${seq}.com`, scopeValue: `site${seq}.com`, ...extra } })).id;
};
const makeAudit = (siteId: string, extra: Record<string, unknown> = {}) =>
  db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "QUEUED", queuedAt: NOW, ...extra } });
const reload = (id: string) => db.prisma.siteAudit.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-job-queue-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("@/lib/seo/audit/job-queue");
  settingsLib = await import("@/lib/seo/audit/schedule-settings");
  sched = await import("@/lib/seo/audit/schedule");
  render = await import("@/lib/seo/audit/render-path");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

// Chaque test part d'une file vide ; les sites sont conservés (identifiants uniques par test).
beforeEach(async () => {
  await db.prisma.siteAudit.deleteMany({});
});

describe("enqueueAudit", () => {
  it("crée un audit QUEUED avec sa progression et le plafond de pages", async () => {
    const siteId = await makeSite();
    const r = await q.enqueueAudit(siteId, "MANUAL", NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.audit).toMatchObject({ status: "QUEUED", trigger: "MANUAL", detailsPurged: false, error: null });
    expect(r.audit.queuedAt.getTime()).toBe(NOW.getTime());
    expect(r.audit.progress).toEqual({ pagesDiscovered: 0, pagesCrawled: 0, maxPages: 5000, percent: null });
  });

  it("refuse un site inconnu (404) et un site archivé (409)", async () => {
    expect(await q.enqueueAudit("inconnu", "MANUAL", NOW)).toMatchObject({ ok: false, status: 404 });
    const archived = await makeSite({ archivedAt: new Date() });
    const r = await q.enqueueAudit(archived, "MANUAL", NOW);
    expect(r).toMatchObject({ ok: false, status: 409 });
    if (!r.ok) expect(r.message).toContain("Ce site est archivé");
    if (!r.ok) expect(r.code).toBe("SITE_ARCHIVED");
    expect(await db.prisma.siteAudit.count({ where: { siteId: archived } })).toBe(0);
  });

  it("refuse un second audit pour le même site (en file, puis en cours), pas pour un autre site", async () => {
    const a = await makeSite();
    const b = await makeSite();
    const first = await q.enqueueAudit(a, "MANUAL", NOW);
    expect(await q.enqueueAudit(a, "MANUAL", NOW)).toMatchObject({ ok: false, status: 409, message: "Un audit est déjà en cours ou en file pour ce site.", code: "AUDIT_ALREADY_RUNNING" });
    if (first.ok) await db.prisma.siteAudit.update({ where: { id: first.audit.id }, data: { status: "RUNNING" } });
    expect(await q.enqueueAudit(a, "SCHEDULED", NOW)).toMatchObject({ ok: false, status: 409 });
    expect((await q.enqueueAudit(b, "MANUAL", NOW)).ok).toBe(true);
  });

  it("deux appels simultanés ne créent qu'un audit", async () => {
    const siteId = await makeSite();
    const results = await Promise.all([q.enqueueAudit(siteId, "MANUAL", NOW), q.enqueueAudit(siteId, "MANUAL", NOW), q.enqueueAudit(siteId, "SCHEDULED", NOW)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.status === 409)).toHaveLength(2);
    expect(await db.prisma.siteAudit.count({ where: { siteId } })).toBe(1);
  });

  it("refuse (400) le rendu JavaScript sans Chromium, l'accepte avec", async () => {
    const siteId = await makeSite();
    await settingsLib.updateAuditSettings(siteId, { renderJs: true });
    const sans = await q.enqueueAudit(siteId, "MANUAL", NOW, { chromiumPath: () => null });
    expect(sans).toMatchObject({ ok: false, status: 400, message: render.CHROMIUM_MISSING_MESSAGE });
    expect(await db.prisma.siteAudit.count({ where: { siteId } })).toBe(0);
    const avec = await q.enqueueAudit(siteId, "MANUAL", NOW, { chromiumPath: () => "/usr/bin/chromium" });
    expect(avec.ok).toBe(true);
  });

  it("n'écrit jamais d'identifiants dans le snapshot", async () => {
    const siteId = await makeSite();
    await settingsLib.updateAuditSettings(siteId, { credentials: { utilisateur: "zoe-secrète", motDePasse: "mdp-secret-77" } });
    const r = await q.enqueueAudit(siteId, "MANUAL", NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const row = await reload(r.audit.id);
    expect(row.settingsSnapshot).not.toContain("zoe-secrète");
    expect(row.settingsSnapshot).not.toContain("mdp-secret-77");
    expect(JSON.parse(row.settingsSnapshot).hasCredentials).toBe(true);
    const detail = await q.getAudit(siteId, r.audit.id);
    expect(JSON.stringify(detail)).not.toContain("mdp-secret-77");
  });
});

describe("cancelAudit", () => {
  it("annule un audit en file", async () => {
    const siteId = await makeSite();
    const a = await makeAudit(siteId);
    const r = await q.cancelAudit(siteId, a.id, NOW);
    expect(r.ok).toBe(true);
    const row = await reload(a.id);
    expect(row).toMatchObject({ status: "CANCELED", error: null });
    expect(row.finishedAt?.getTime()).toBe(NOW.getTime());
  });

  it("annule un audit en cours ; touchAudit renvoie alors faux", async () => {
    const siteId = await makeSite();
    const a = await makeAudit(siteId, { status: "RUNNING", startedAt: NOW, heartbeatAt: NOW, error: "ancienne" });
    expect(await q.touchAudit(a.id, { pagesCrawled: 3 }, NOW)).toBe(true);
    expect((await q.cancelAudit(siteId, a.id, NOW)).ok).toBe(true);
    expect(await q.touchAudit(a.id, { pagesCrawled: 9 }, NOW)).toBe(false);
    expect(await q.isAuditRunning(a.id)).toBe(false);
    const row = await reload(a.id);
    expect(row.status).toBe("CANCELED");
    expect(row.pagesCrawled).toBe(3);
    expect(row.error).toBeNull();
  });

  it("404 pour un audit d'un autre site ou inconnu, 409 pour un audit terminé", async () => {
    const siteId = await makeSite();
    const autre = await makeSite();
    const a = await makeAudit(siteId);
    expect(await q.cancelAudit(autre, a.id, NOW)).toMatchObject({ ok: false, status: 404 });
    expect(await q.cancelAudit(siteId, "inconnu", NOW)).toMatchObject({ ok: false, status: 404 });
    for (const status of ["SUCCESS", "FAILED", "CANCELED"] as const) {
      const done = await makeAudit(siteId, { status, finishedAt: NOW });
      expect(await q.cancelAudit(siteId, done.id, NOW)).toMatchObject({ ok: false, status: 409 });
      expect((await reload(done.id)).status).toBe(status);
    }
    expect((await reload(a.id)).status).toBe("QUEUED");
  });
});

describe("listAudits et getAudit", () => {
  it("liste du plus récent au plus ancien avec limite", async () => {
    const siteId = await makeSite();
    for (let i = 0; i < 5; i++) await makeAudit(siteId, { status: "SUCCESS", queuedAt: ago(min(10 * (5 - i))) });
    const all = await q.listAudits(siteId);
    expect(all).toHaveLength(5);
    const times = all.map((a) => a.queuedAt.getTime());
    expect(times).toEqual([...times].sort((x, y) => y - x));
    expect(await q.listAudits(siteId, { limit: 2 })).toHaveLength(2);
    expect(await q.listAudits(siteId, { limit: 0 })).toHaveLength(1); // borné à 1 au moins
    expect(await q.listAudits(siteId, { limit: 100_000 })).toHaveLength(5);
  });

  it("ne mélange pas les sites", async () => {
    const a = await makeSite();
    const b = await makeSite();
    await makeAudit(a);
    expect(await q.listAudits(b)).toEqual([]);
  });

  it("détail : faits du site, réglages, battement ; null si autre site", async () => {
    const siteId = await makeSite();
    const facts = { scopeDomain: "exemple.com", robotsTxt: { present: true, valid: true, text: "User-agent: *" }, sitemaps: [], httpRedirectsToHttps: true, certificate: null };
    const a = await makeAudit(siteId, { status: "SUCCESS", heartbeatAt: NOW, siteFacts: JSON.stringify(facts), settingsSnapshot: JSON.stringify({ maxPages: 120, hasCredentials: false }), pagesCrawled: 10, pagesDiscovered: 10 });
    const d = await q.getAudit(siteId, a.id);
    expect(d?.siteFacts?.scopeDomain).toBe("exemple.com");
    expect(d?.settings).toEqual({ maxPages: 120, hasCredentials: false });
    expect(d?.heartbeatAt?.getTime()).toBe(NOW.getTime());
    expect(d?.progress).toEqual({ pagesDiscovered: 10, pagesCrawled: 10, maxPages: 120, percent: 100 });
    expect(await q.getAudit(await makeSite(), a.id)).toBeNull();
    expect(await q.getAudit(siteId, "inconnu")).toBeNull();
  });

  it("détail : JSON vide donne siteFacts et settings nuls", async () => {
    const siteId = await makeSite();
    const a = await makeAudit(siteId);
    const d = await q.getAudit(siteId, a.id);
    expect(d?.siteFacts).toBeNull();
    expect(d?.settings).toBeNull();
    expect(d?.progress.maxPages).toBeNull();
  });
});

describe("progressOf et toRunSummary", () => {
  const row = (status: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "CANCELED", pagesDiscovered: number, pagesCrawled: number) => ({ status, pagesDiscovered, pagesCrawled, settingsSnapshot: "{}" });

  it("pourcentage borné", () => {
    expect(q.progressOf(row("QUEUED", 0, 0)).percent).toBeNull();
    expect(q.progressOf(row("RUNNING", 0, 0)).percent).toBe(0);
    expect(q.progressOf(row("RUNNING", 200, 50)).percent).toBe(25);
    expect(q.progressOf(row("RUNNING", 100, 100)).percent).toBe(99);
    expect(q.progressOf(row("SUCCESS", 100, 100)).percent).toBe(100);
    expect(q.progressOf(row("RUNNING", 10, 1), 500).maxPages).toBe(500);
  });

  it("detailsPurged vient de detailsPurgedAt", async () => {
    const siteId = await makeSite();
    const a = await makeAudit(siteId, { detailsPurgedAt: NOW });
    expect(q.toRunSummary(a).detailsPurged).toBe(true);
    expect(q.toRunSummary(await makeAudit(siteId)).detailsPurged).toBe(false);
  });
});

describe("failStaleAudits", () => {
  it("clôt à 31 minutes, pas à 29 ; ne touche pas un audit en file", async () => {
    const s1 = await makeSite();
    const s2 = await makeSite();
    const s3 = await makeSite();
    const vieux = await makeAudit(s1, { status: "RUNNING", startedAt: ago(min(120)), heartbeatAt: ago(min(31)) });
    const vivant = await makeAudit(s2, { status: "RUNNING", startedAt: ago(min(120)), heartbeatAt: ago(min(29)) });
    const enFile = await makeAudit(s3, { status: "QUEUED", queuedAt: ago(min(600)) });
    expect(await q.failStaleAudits(NOW)).toBe(1);
    const r = await reload(vieux.id);
    expect(r.status).toBe("FAILED");
    expect(r.finishedAt?.getTime()).toBe(NOW.getTime());
    expect(r.error?.startsWith(sched.AUDIT_INTERRUPTED_PREFIX)).toBe(true);
    expect(r.error).toContain("aucun signe de vie depuis 30 minutes");
    expect((await reload(vivant.id)).status).toBe("RUNNING");
    expect((await reload(enFile.id)).status).toBe("QUEUED");
    expect(await q.failStaleAudits(NOW)).toBe(0);
  });

  it("sans battement, se fie à startedAt", async () => {
    const s = await makeSite();
    const a = await makeAudit(s, { status: "RUNNING", startedAt: ago(min(45)), heartbeatAt: null });
    expect(await q.failStaleAudits(NOW)).toBe(1);
    expect((await reload(a.id)).status).toBe("FAILED");
  });
});

describe("claimNextAudit", () => {
  it("prend le plus ancien en file, dans l'ordre d'arrivée, un seul RUNNING à la fois", async () => {
    const s1 = await makeSite();
    const s2 = await makeSite();
    const s3 = await makeSite();
    const second = await makeAudit(s2, { queuedAt: ago(min(5)) });
    const premier = await makeAudit(s1, { queuedAt: ago(min(10)) });
    const troisieme = await makeAudit(s3, { queuedAt: ago(min(1)) });

    const c1 = await q.claimNextAudit(NOW);
    expect(c1).toEqual({ id: premier.id, siteId: s1 });
    const row = await reload(premier.id);
    expect(row.status).toBe("RUNNING");
    expect(row.startedAt?.getTime()).toBe(NOW.getTime());
    expect(row.heartbeatAt?.getTime()).toBe(NOW.getTime());

    expect(await q.claimNextAudit(NOW)).toBeNull(); // un audit vivant tourne

    await db.prisma.siteAudit.update({ where: { id: premier.id }, data: { status: "SUCCESS", finishedAt: NOW } });
    expect((await q.claimNextAudit(NOW))?.id).toBe(second.id);
    await db.prisma.siteAudit.update({ where: { id: second.id }, data: { status: "SUCCESS" } });
    expect((await q.claimNextAudit(NOW))?.id).toBe(troisieme.id);
    await db.prisma.siteAudit.update({ where: { id: troisieme.id }, data: { status: "SUCCESS" } });
    expect(await q.claimNextAudit(NOW)).toBeNull();
  });

  it("deux claims simultanés : un seul gagne", async () => {
    const s1 = await makeSite();
    const s2 = await makeSite();
    await makeAudit(s1, { queuedAt: ago(min(5)) });
    await makeAudit(s2, { queuedAt: ago(min(4)) });
    const [a, b] = await Promise.all([q.claimNextAudit(NOW), q.claimNextAudit(NOW)]);
    expect([a, b].filter((x) => x !== null)).toHaveLength(1);
    expect(await db.prisma.siteAudit.count({ where: { status: "RUNNING" } })).toBe(1);
    expect(await db.prisma.siteAudit.count({ where: { status: "QUEUED" } })).toBe(1);
  });

  it("annule les audits en file d'un site archivé et prend le suivant", async () => {
    const archive = await makeSite({ archivedAt: new Date() });
    const actif = await makeSite();
    const enFileArchive = await makeAudit(archive, { queuedAt: ago(min(30)) });
    const enFileActif = await makeAudit(actif, { queuedAt: ago(min(5)) });
    expect((await q.claimNextAudit(NOW))?.id).toBe(enFileActif.id);
    const r = await reload(enFileArchive.id);
    expect(r).toMatchObject({ status: "CANCELED", error: "Site archivé." });
    expect(r.finishedAt?.getTime()).toBe(NOW.getTime());
  });

  it("un audit RUNNING abandonné ne bloque pas la file", async () => {
    const s1 = await makeSite();
    const s2 = await makeSite();
    await makeAudit(s1, { status: "RUNNING", startedAt: ago(min(200)), heartbeatAt: ago(min(100)) });
    const suivant = await makeAudit(s2);
    expect((await q.claimNextAudit(NOW))?.id).toBe(suivant.id);
  });

  it("file vide : null", async () => {
    expect(await q.claimNextAudit(NOW)).toBeNull();
  });
});

describe("planification", () => {
  // Les autres sites de la base sont sans effet : on isole en archivant ceux d'avant.
  beforeEach(async () => {
    await db.prisma.site.updateMany({ data: { archivedAt: new Date() } });
  });

  it("met en file un audit SCHEDULED pour un site neuf, une seule fois (idempotent)", async () => {
    const siteId = await makeSite();
    expect(await q.enqueueDueAudits(NOW)).toBe(1);
    expect(await q.enqueueDueAudits(NOW)).toBe(0);
    const audits = await db.prisma.siteAudit.findMany({ where: { siteId } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ trigger: "SCHEDULED", status: "QUEUED" });
  });

  it("ne planifie ni un site archivé ni un site manuel", async () => {
    const manuel = await makeSite();
    await settingsLib.updateAuditSettings(manuel, { frequency: "MANUAL" });
    await makeSite({ archivedAt: new Date() });
    expect(await q.enqueueDueAudits(NOW)).toBe(0);
    expect(await db.prisma.siteAudit.count()).toBe(0);
    expect(await q.listSitesToSchedule(NOW)).toEqual([expect.objectContaining({ siteId: manuel })]);
  });

  it("n'exige pas Chromium pour un audit programmé", async () => {
    const siteId = await makeSite();
    await settingsLib.updateAuditSettings(siteId, { renderJs: true });
    expect(await q.enqueueDueAudits(NOW)).toBe(1);
    expect(await db.prisma.siteAudit.count({ where: { siteId } })).toBe(1);
  });

  it("rien n'est dû si l'audit du jour a eu lieu ; reprise après interruption", async () => {
    const siteId = await makeSite();
    const deja = await makeAudit(siteId, { trigger: "SCHEDULED", status: "SUCCESS", queuedAt: ago(min(30)), finishedAt: NOW });
    expect(await q.enqueueDueAudits(NOW)).toBe(0);
    await db.prisma.siteAudit.update({ where: { id: deja.id }, data: { status: "FAILED", error: `${sched.AUDIT_INTERRUPTED_PREFIX} : test` } });
    expect(await q.enqueueDueAudits(NOW)).toBe(1);
  });

  it("n'ajoute pas d'audit si un audit manuel est en file", async () => {
    const siteId = await makeSite();
    await makeAudit(siteId, { trigger: "MANUAL", status: "QUEUED", queuedAt: ago(min(10)) });
    expect(await q.enqueueDueAudits(NOW)).toBe(0);
  });

  it("listSitesToSchedule : défauts, réglages et audits récents (3 jours) en peu de requêtes", async () => {
    const a = await makeSite();
    const b = await makeSite();
    await settingsLib.updateAuditSettings(b, { hour: 6 });
    await makeAudit(a, { status: "SUCCESS", queuedAt: ago(min(60)) });
    await makeAudit(a, { status: "SUCCESS", queuedAt: new Date(NOW.getTime() - 4 * 24 * 3_600_000) });
    const list = await q.listSitesToSchedule(NOW);
    const la = list.find((x) => x.siteId === a)!;
    const lb = list.find((x) => x.siteId === b)!;
    expect(la.settings.hour).toBe(2);
    expect(la.recentAudits).toHaveLength(1);
    expect(lb.settings.hour).toBe(6);
    expect(lb.recentAudits).toEqual([]);
  });

  it("quasi instantané quand rien n'est dû (200 sites)", async () => {
    await db.prisma.site.createMany({ data: Array.from({ length: 200 }, (_, i) => ({ name: `P${i}`, domain: `perf${i}.com`, scopeValue: `perf${i}.com` })) });
    const sites = await db.prisma.site.findMany({ where: { archivedAt: null }, select: { id: true } });
    await db.prisma.siteAudit.createMany({ data: sites.map((s) => ({ siteId: s.id, trigger: "SCHEDULED" as const, status: "SUCCESS" as const, queuedAt: ago(min(30)) })) });
    const t0 = Date.now();
    expect(await q.enqueueDueAudits(NOW)).toBe(0);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
