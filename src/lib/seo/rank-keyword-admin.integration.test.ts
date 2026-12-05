import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Mots-clés retirés / propositions refusées / orphelins, contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let admin: typeof import("@/lib/seo/rank-keyword-admin");

const UMAMI = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-kwadmin-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  admin = await import("@/lib/seo/rank-keyword-admin");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const mkKeyword = (siteId: string | null, query: string, data: Record<string, unknown> = {}) =>
  db.prisma.seoKeyword.create({ data: { siteId: siteId ?? "orphelin", seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", ...data } });

describe("isRefusedProposal", () => {
  it("proposition de l'Agent jamais relevée = refusée ; le reste = retiré", () => {
    expect(admin.isRefusedProposal({ source: "agent", checked: false })).toBe(true);
    expect(admin.isRefusedProposal({ source: "agent", checked: true })).toBe(false);
    expect(admin.isRefusedProposal({ source: "manual", checked: false })).toBe(false);
  });
});

describe("loadKeywordAdmin", () => {
  it("indique le lieu d'un mot-clé retiré seulement s'il diffère de celui du site", async () => {
    const site = await mkSite({ country: "ci" });
    await mkKeyword(site.id, "en ville", { status: "REJECTED", source: "manual", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" });
    await mkKeyword(site.id, "en ville sans libelle", { status: "REJECTED", source: "manual", locationCode: 1003 });
    await mkKeyword(site.id, "comme le site", { status: "REJECTED", source: "manual", locationCode: 2384, locationLabel: "Côte d'Ivoire" });
    await mkKeyword(site.id, "sans lieu", { status: "REJECTED", source: "manual" });
    const view = await admin.loadKeywordAdmin(site.id);
    expect(Object.fromEntries(view.retired.map((k) => [k.query, k.place]))).toEqual({
      "en ville": "Abidjan, Côte d'Ivoire",
      "en ville sans libelle": "Lieu 1003",
      "comme le site": null,
      "sans lieu": null,
    });
  });

  it("distingue retirés et propositions refusées", async () => {
    const site = await mkSite();
    await mkKeyword(site.id, "propose refuse", { status: "REJECTED", source: "agent" });
    await mkKeyword(site.id, "retire manuel", { status: "REJECTED", source: "manual" });
    const suivi = await mkKeyword(site.id, "agent puis suivi puis retire", { status: "REJECTED", source: "agent" });
    await db.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: suivi.id, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-12", position: 4 } });
    await mkKeyword(site.id, "toujours suivi");
    await mkKeyword(site.id, "en attente", { status: "PROPOSED", source: "agent" });

    const view = await admin.loadKeywordAdmin(site.id);
    expect(view.refusedProposals.map((k) => k.query)).toEqual(["propose refuse"]);
    expect(view.retired.map((k) => k.query)).toEqual(["agent puis suivi puis retire", "retire manuel"]);
    expect(view.orphans).toEqual({ count: 0, attachable: 0 });
  });

  it("ne lit que les mots-clés du site", async () => {
    const a = await mkSite();
    const b = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await mkKeyword(a.id, "chez a", { status: "REJECTED" });
    await mkKeyword(b.id, "chez b", { status: "REJECTED" });
    expect((await admin.loadKeywordAdmin(a.id)).retired.map((k) => k.query)).toEqual(["chez a"]);
  });

  it("orphelins : total et rattachables à ce site", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    await mkKeyword(null, "orphelin du site", { siteId: UMAMI });
    await mkKeyword(null, "orphelin d'un autre", { siteId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect((await admin.loadKeywordAdmin(site.id)).orphans).toEqual({ count: 2, attachable: 1 });
  });

  it("site inconnu : vue vide", async () => {
    expect(await admin.loadKeywordAdmin("inconnu")).toEqual({
      retired: [],
      refusedProposals: [],
      orphans: { count: 0, attachable: 0 },
      maxKeywords: 500,
      tracked: [],
      addCost: { configured: false, capUsd: 50, spentUsd: 0, remainingUsd: 50, paused: false, trackedAllSites: 0 },
    });
  });

  it("mots-clés suivis avec leur lieu dit en clair (pays du site ou ville), sans les retirés ni les autres sites", async () => {
    const site = await mkSite({ country: "ci" });
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await mkKeyword(site.id, "agence web");
    await mkKeyword(site.id, "agence seo", { locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" });
    await mkKeyword(site.id, "comme le site", { locationCode: 2384, locationLabel: "Côte d'Ivoire" });
    await mkKeyword(site.id, "retire", { status: "REJECTED" });
    await mkKeyword(other.id, "ailleurs");
    expect((await admin.loadKeywordAdmin(site.id)).tracked).toEqual([
      { query: "agence seo", place: "Abidjan, Côte d'Ivoire", ownPlace: true },
      { query: "agence web", place: "la Côte d'Ivoire", ownPlace: false },
      { query: "comme le site", place: "la Côte d'Ivoire", ownPlace: false },
    ]);
  });

  it("budget de l'ajout : dépense du mois et mots-clés suivis de tous les sites non archivés", async () => {
    const site = await mkSite();
    const archived = await mkSite({ name: "Archivé", domain: "archive.com", scopeValue: "archive.com", archivedAt: new Date() });
    await mkKeyword(site.id, "un");
    await mkKeyword(site.id, "deux");
    await mkKeyword(archived.id, "archive");
    const month = new Date().toISOString().slice(0, 7);
    await db.prisma.dataForSeoSpend.create({ data: { month, service: "serp", costUsd: 49.95 } });
    const { addCost } = await admin.loadKeywordAdmin(site.id);
    expect(addCost).toMatchObject({ capUsd: 50, spentUsd: 49.95, remainingUsd: 0.05, paused: false, trackedAllSites: 2 });
  });
});
