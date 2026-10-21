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
    expect(await admin.loadKeywordAdmin("inconnu")).toEqual({ retired: [], refusedProposals: [], orphans: { count: 0, attachable: 0 } });
  });
});
