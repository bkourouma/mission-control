import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ReleaseBaseline } from "./types";

/** Vraie base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let checkups: typeof import("./checkups");

const DAY = 86_400_000;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-releases-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  checkups = await import("./checkups");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoReleaseActivation.deleteMany();
  await p.seoChartAnnotation.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

let n = 0;
const uid = () => `x${++n}`;

async function mkSite(over: { archivedAt?: Date } = {}) {
  const domain = `${uid()}.test`;
  return db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...over } });
}

async function mkKeyword(siteId: string, query: string, over: { page?: string; status?: "TRACKED" | "PROPOSED"; locationCode?: number } = {}) {
  return db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "d.test", query, status: "TRACKED", ...over } });
}

let week = 0;
async function mkCheck(keywordId: string, siteId: string, at: Date, over: { device?: string; position?: number | null; url?: string | null; status?: string; locationCode?: number; languageCode?: string } = {}) {
  return db.prisma.seoRankCheck.create({
    data: { keywordId, siteId, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: `w${++week}`, checkedAt: at, position: 5, results: '[[1,"secret-results.test"]]', ...over },
  });
}

async function mkAnnotation(siteId: string, numero: number, mergedAt: Date, pages: string[], pagesProbables: string[] = [], depot = "Acme/Site") {
  return db.prisma.seoChartAnnotation.create({
    data: {
      siteId, date: mergedAt.toISOString().slice(0, 10), type: "deploy", source: "autopilot", label: `PR n°${numero} : Nouvelle page`,
      url: `https://github.com/${depot}/pull/${numero}`, ref: `pr:${depot}#${numero}`,
      detail: JSON.stringify({ pr: numero, depot, mergedAt: mergedAt.toISOString(), pages, pagesProbables }),
    },
  });
}

async function mkReco(siteId: string, numero: number, pageUrl: string | null, state: { mergedAt: Date; deployState?: string; deployFinishedAt?: Date; rollbackState?: string }, depot = "acme/site") {
  return db.prisma.seoRecommendation.create({
    data: {
      siteId, source: "AGENT", fingerprint: uid(), title: "Améliorer la page", pageUrl, prNumber: numero, prState: "MERGED", status: "DONE",
      prUrl: `https://github.com/${depot}/pull/${numero}`, autopilotState: { create: state },
    },
  });
}

const activate = (at: Date) => db.prisma.seoReleaseActivation.create({ data: { id: "default", activatedAt: at } });

const NOW = new Date("2027-03-20T12:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const baselines = async () => (await db.prisma.seoReleaseCheckup.findMany()).map((r) => ({ row: r, baseline: JSON.parse(r.baseline) as ReleaseBaseline }));

describe("référence d'une mise en ligne", () => {
  it("apparie page relative, absolue ou URL d'un relevé ; desktop et mobile au même lieu ; ERREUR ignoré, SUSPECT marqué, sans results", async () => {
    await activate(ago(5));
    const site = await mkSite();
    const relative = await mkKeyword(site.id, "a relative", { page: "/Tarifs/" });
    const absolute = await mkKeyword(site.id, "b absolue", { page: "https://www.d.test/tarifs?utm=1" });
    const parUrl = await mkKeyword(site.id, "c url");
    const autre = await mkKeyword(site.id, "d autre", { page: "/contact" });
    const propose = await mkKeyword(site.id, "e proposé", { page: "/tarifs", status: "PROPOSED" });
    await mkCheck(relative.id, site.id, ago(10), { position: 8 });
    await mkCheck(relative.id, site.id, ago(3), { position: 4, status: "SUSPECT" });
    await mkCheck(relative.id, site.id, ago(2.5), { position: 1, status: "ERREUR" });
    await mkCheck(relative.id, site.id, ago(4), { device: "mobile", position: 9 });
    await mkCheck(relative.id, site.id, ago(2.2), { device: "mobile", position: 2, locationCode: 2250 }); // autre lieu, plus récent
    await mkCheck(relative.id, site.id, ago(1), { position: 2 }); // après la mise en ligne
    await mkCheck(parUrl.id, site.id, ago(6), { url: "https://d.test/tarifs", position: null });
    await mkCheck(autre.id, site.id, ago(6), { url: "https://d.test/contact" });
    await mkCheck(propose.id, site.id, ago(6));
    await mkCheck(absolute.id, site.id, ago(40)); // trop ancien
    await mkAnnotation(site.id, 1, ago(2), ["https://d.test/tarifs"], ["/blog/[slug]"]);

    expect(await checkups.runReleaseCheckupsTick(NOW)).toEqual({ created: 1, evaluated: 0, errors: 0 });
    const [{ row, baseline }] = await baselines();
    expect(row).toMatchObject({ ref: "pr:acme/site#1", repo: "Acme/Site", prNumber: 1, title: "Nouvelle page", pages: '["/tarifs"]' });
    expect(row.due7At.getTime() - row.releasedAt.getTime()).toBe(7 * DAY);
    expect(row.due28At.getTime() - row.releasedAt.getTime()).toBe(28 * DAY);
    expect(row.baseline).not.toContain("secret-results");
    expect([...new Set(baseline.entries.map((e) => e.keywordId))].sort()).toEqual([relative.id, absolute.id, parUrl.id].sort());
    const of = (id: string, device: string) => baseline.entries.find((e) => e.keywordId === id && e.device === device)!;
    // Lieu du dernier relevé antérieur (2250, mobile) : les deux appareils y sont comparés.
    expect(of(relative.id, "mobile")).toMatchObject({ locationCode: 2250, point: { position: 2 } });
    expect(of(relative.id, "desktop")).toMatchObject({ locationCode: 2250, point: null });
    expect(of(absolute.id, "desktop").point).toBeNull();
    expect(of(parUrl.id, "desktop")).toMatchObject({ locationCode: 2384, point: { position: null } });
  });

  it("lieu propre au mot-clé : seul ce lieu sert ; SUSPECT marqué ; un second passage ne crée rien et ne change rien", async () => {
    await activate(ago(5));
    const site = await mkSite();
    const k = await mkKeyword(site.id, "mot", { page: "/tarifs", locationCode: 2384 });
    await mkCheck(k.id, site.id, ago(10), { position: 8 });
    await mkCheck(k.id, site.id, ago(3), { position: 4, status: "SUSPECT" });
    await mkCheck(k.id, site.id, ago(2.5), { position: 1, status: "ERREUR" });
    await mkCheck(k.id, site.id, ago(2.2), { position: 1, locationCode: 2250 });
    await mkAnnotation(site.id, 2, ago(2), ["/tarifs"]);
    const two = await Promise.all([checkups.runReleaseCheckupsTick(NOW), checkups.runReleaseCheckupsTick(NOW)]);
    expect(two[0].created + two[1].created).toBe(1);
    expect(two[0].errors + two[1].errors).toBe(0);
    const [{ row, baseline }] = await baselines();
    expect(baseline.entries[0].point).toMatchObject({ position: 4, suspect: true });
    await mkCheck(k.id, site.id, ago(2.1), { position: 50 });
    expect(await checkups.runReleaseCheckupsTick(NOW)).toEqual({ created: 0, evaluated: 0, errors: 0 });
    expect((await baselines()).map((b) => b.row.baseline)).toEqual([row.baseline]);
  });

  it("activation : créée au premier passage, les PR anciennes sont ignorées", async () => {
    const site = await mkSite();
    const k = await mkKeyword(site.id, "mot", { page: "/tarifs" });
    await mkCheck(k.id, site.id, ago(20));
    await mkAnnotation(site.id, 3, ago(3), ["/tarifs"]); // plus de 48 h avant l'activation
    await mkAnnotation(site.id, 4, ago(1), ["/tarifs"]);
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(1);
    expect((await baselines()).map((b) => b.row.prNumber)).toEqual([4]);
    expect((await db.prisma.seoReleaseActivation.findUniqueOrThrow({ where: { id: "default" } })).activatedAt).toEqual(NOW);
  });

  it("annotation et recommandation de la même PR : une seule référence, pages réunies, date du déploiement", async () => {
    await activate(ago(10));
    const site = await mkSite();
    const a = await mkKeyword(site.id, "a", { page: "/a" });
    const b = await mkKeyword(site.id, "b", { page: "/b" });
    await mkAnnotation(site.id, 5, ago(3), ["/a"]);
    await mkReco(site.id, 5, "https://d.test/b", { mergedAt: ago(3), deployState: "SUCCEEDED", deployFinishedAt: ago(2) });
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(1);
    const [{ row, baseline }] = await baselines();
    expect(row.releasedAt).toEqual(ago(2));
    expect(row.pages).toBe('["/a","/b"]');
    expect(new Set(baseline.entries.map((e) => e.keywordId))).toEqual(new Set([a.id, b.id]));
  });

  it("recommandation seule (fusion à la main) ; déploiement en cours : attente ; échec : rien", async () => {
    await activate(ago(10));
    const site = await mkSite();
    await mkKeyword(site.id, "a", { page: "/a" });
    const attente = await mkReco(site.id, 6, "/a", { mergedAt: ago(0.5), deployState: "RUNNING" });
    await mkAnnotation(site.id, 6, ago(0.5), ["/a"]);
    await mkReco(site.id, 7, "/a", { mergedAt: ago(1), deployState: "FAILED" });
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(0);
    await db.prisma.autopilotRecState.update({ where: { recommendationId: attente.id }, data: { deployState: "TIMEOUT" } });
    await mkReco(site.id, 8, "/a", { mergedAt: ago(1) });
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(2);
    expect((await baselines()).map((x) => x.row.prNumber).sort()).toEqual([6, 8]);
  });

  it("site archivé, site supprimé, page inconnue ou sans mot-clé : rien", async () => {
    await activate(ago(5));
    const archive = await mkSite({ archivedAt: ago(1) });
    await mkKeyword(archive.id, "a", { page: "/a" });
    await mkAnnotation(archive.id, 9, ago(1), ["/a"]);
    const gone = await mkSite();
    await mkKeyword(gone.id, "a", { page: "/a" });
    await mkAnnotation(gone.id, 10, ago(1), ["/a"]);
    await db.prisma.site.delete({ where: { id: gone.id } });
    const site = await mkSite();
    await mkKeyword(site.id, "a", { page: "/a" });
    await mkAnnotation(site.id, 11, ago(1), [], ["/blog/[slug]", "(not set)"]);
    await mkAnnotation(site.id, 12, ago(1), ["/autre"]);
    expect(await checkups.runReleaseCheckupsTick(NOW)).toEqual({ created: 0, evaluated: 0, errors: 0 });
  });
});

describe("retour arrière et déploiement bloqué", () => {
  async function ready() {
    await activate(ago(5));
    const site = await mkSite();
    const k = await mkKeyword(site.id, "mot", { page: "/tarifs" });
    await mkCheck(k.id, site.id, ago(6), { position: 8 });
    return site;
  }

  it("PR annulée avant la détection : jamais suivie ; retour seulement ouvert : suivie", async () => {
    const site = await ready();
    await mkAnnotation(site.id, 1, ago(3), ["/tarifs"]);
    await mkReco(site.id, 1, "/tarifs", { mergedAt: ago(3), rollbackState: "MERGED" });
    await mkReco(site.id, 2, "/tarifs", { mergedAt: ago(3), rollbackState: "PR_OPEN" });
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(1);
    expect((await baselines()).map((b) => b.row.prNumber)).toEqual([2]);
  });

  it("annulation pendant le suivi : la vue la dit annulée, sans relevé payant", async () => {
    const site = await ready();
    const reco = await mkReco(site.id, 1, "/tarifs", { mergedAt: ago(3) });
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(1);
    const view = await import("./view");
    expect((await view.loadReleaseCheckups(site.id))[0]).toMatchObject({ cancelled: false });
    await db.prisma.autopilotRecState.update({ where: { recommendationId: reco.id }, data: { rollbackState: "DONE" } });
    expect((await view.loadReleaseCheckups(site.id))[0]).toMatchObject({ cancelled: true, refreshableKeywordIds: [] });
  });

  it("déploiement resté en attente ou en cours : on attend 24 h, puis la date de fusion fait foi", async () => {
    const site = await ready();
    await mkReco(site.id, 1, "/tarifs", { mergedAt: ago(0.5), deployState: "WAITING" });
    await mkReco(site.id, 2, "/tarifs", { mergedAt: ago(2), deployState: "RUNNING" });
    expect((await checkups.runReleaseCheckupsTick(NOW)).created).toBe(1);
    const [{ row }] = await baselines();
    expect(row.prNumber).toBe(2);
    expect(row.releasedAt).toEqual(ago(2));
    expect((await checkups.runReleaseCheckupsTick(new Date(NOW.getTime() + DAY))).created).toBe(1);
  });
});
