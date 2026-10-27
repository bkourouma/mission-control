import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { keyOf } from "../empreinte";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur « Positions » contre une VRAIE base SQLite temporaire. Maintenant : 2026-10-20. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let collecte: typeof import("./positions");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-positions-"));
  const url = toUrl(join(dir, "positions.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  collecte = await import("./positions");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-10-20T10:00:00.000Z");
const SITE_ID = "site-1";
const W1 = "2026-10-05";
const W2 = "2026-10-12";
const W3 = "2026-10-19";
const at = (week: string, hours = 6) => new Date(`${week}T0${hours}:00:00.000Z`);

const site = (over: Partial<CollectSite> = {}): CollectSite => ({ id: SITE_ID, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...over });
const ctxOf = (s: CollectSite, since: Date | null = null): CollectContext => ({ site: s, now: NOW, since });

const mkSite = () => db.prisma.site.create({ data: { id: SITE_ID, name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });

async function mkKeyword(query: string, over: { status?: "TRACKED" | "PROPOSED"; page?: string | null } = {}) {
  return db.prisma.seoKeyword.create({
    data: { siteId: SITE_ID, seoSiteId: SITE_ID, siteDomain: "exemple.com", query, status: over.status ?? "TRACKED", page: over.page === undefined ? null : over.page },
  });
}

const check = (keywordId: string, week: string, position: number | null, over: { device?: string; locationCode?: number; checkedAt?: Date; url?: string | null } = {}) =>
  db.prisma.seoRankCheck.create({
    data: {
      siteId: SITE_ID,
      keywordId,
      device: over.device ?? "mobile",
      locationCode: over.locationCode ?? 2250,
      languageCode: "fr",
      weekStart: week,
      checkedAt: over.checkedAt ?? at(week),
      position,
      url: over.url === undefined ? null : over.url,
    },
  });

/** Deux relevés (semaines W1 puis W2) pour un mot-clé. */
async function series(query: string, p1: number | null, p2: number | null, page: string | null = null) {
  const kw = await mkKeyword(query, { page });
  await check(kw.id, W1, p1);
  await check(kw.id, W2, p2);
  return kw;
}

describe("collectePositions", () => {
  it("détecte chutes et sorties du top 10, triées par priorité puis par gravité", async () => {
    await mkSite();
    await series("petite chute", 5, 8, "https://exemple.com/petite"); // -3 : MEDIUM
    await series("grosse chute", 12, 20); // -8 : HIGH
    await series("sortie du top", 4, 11, "https://exemple.com/sortie"); // sortie ET chute de 7 : seule la sortie
    await series("sortie totale", 7, null); // hors des 100 premiers
    await series("stable", 5, 6); // -1 : rien
    await series("progres", 9, 3); // amélioration : rien
    await series("nouveau", null, 4); // pas de position avant : rien
    const res = await collecte.collectePositions(ctxOf(site()));
    expect(res.source).toBe("POSITIONS");
    expect(res.unchanged).toBe(false);
    expect(res.candidates.map((c) => c.key)).toEqual([
      keyOf("sortie-top10", "sortie totale"),
      keyOf("chute", "grosse chute"),
      keyOf("sortie-top10", "sortie du top"),
      keyOf("chute", "petite chute"),
    ]);
    const totale = res.candidates[0];
    expect(totale).toMatchObject({ siteId: SITE_ID, source: "POSITIONS", priority: "HIGH", effort: "MEDIUM", kind: "CODE", pageUrl: null });
    expect(totale.rationale).toContain("de 7 à hors des 100 premiers");
    expect(res.candidates[1].priority).toBe("HIGH");
    expect(res.candidates[2]).toMatchObject({ priority: "HIGH", pageUrl: "https://exemple.com/sortie" });
    expect(res.candidates[3]).toMatchObject({ priority: "MEDIUM", pageUrl: "https://exemple.com/petite" });
    expect(res.candidates[3].rationale).toBe("Position passée de 5 à 8 (3 places perdues) entre les semaines du 2026-10-05 et du 2026-10-12.");
  });

  it("ne renvoie rien sans mot-clé suivi (les mots-clés proposés ne comptent pas)", async () => {
    await mkSite();
    expect(await collecte.collectePositions(ctxOf(site()))).toEqual({ source: "POSITIONS", unchanged: false, candidates: [] });
    const kw = await mkKeyword("proposé", { status: "PROPOSED" });
    await check(kw.id, W1, 3);
    await check(kw.id, W2, 30);
    expect((await collecte.collectePositions(ctxOf(site()))).candidates).toEqual([]);
  });

  it("utilise l'URL du relevé à défaut de la page du mot-clé, et une seule série par mot-clé (la plus récente, mobile en cas d'égalité)", async () => {
    await mkSite();
    const kw = await mkKeyword("deux appareils");
    // Mobile : stable ; ordinateur : fort recul, mais relevé plus ancien -> la série mobile est retenue.
    await check(kw.id, W1, 5, { device: "mobile", checkedAt: at(W1, 6) });
    await check(kw.id, W2, 5, { device: "mobile", checkedAt: at(W2, 6) });
    await check(kw.id, W1, 3, { device: "desktop", checkedAt: at(W1, 5) });
    await check(kw.id, W2, 15, { device: "desktop", checkedAt: at(W2, 5) });
    expect((await collecte.collectePositions(ctxOf(site()))).candidates).toEqual([]);
    // Égalité de date : mobile gagne ; ici le mobile recule et porte l'URL du relevé.
    const kw2 = await mkKeyword("egalite");
    await check(kw2.id, W1, 2, { device: "mobile", checkedAt: at(W1, 7) });
    await check(kw2.id, W2, 9, { device: "mobile", checkedAt: at(W2, 7), url: "https://exemple.com/relevee" });
    await check(kw2.id, W1, 2, { device: "desktop", checkedAt: at(W1, 7) });
    await check(kw2.id, W2, 2, { device: "desktop", checkedAt: at(W2, 7) });
    const res = await collecte.collectePositions(ctxOf(site()));
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]).toMatchObject({ key: keyOf("chute", "egalite"), pageUrl: "https://exemple.com/relevee" });
  });

  it("garde les mêmes clés d'une lecture à l'autre et après une nouvelle semaine pour la même situation", async () => {
    await mkSite();
    const kw = await series("grosse chute", 12, 20);
    const first = (await collecte.collectePositions(ctxOf(site()))).candidates.map((c) => c.key);
    expect(first).toEqual([keyOf("chute", "grosse chute")]);
    expect((await collecte.collectePositions(ctxOf(site()))).candidates.map((c) => c.key)).toEqual(first);
    // Nouvelle semaine : le mot-clé recule encore (20 -> 28), c'est la même situation donc la même clé.
    await check(kw.id, W3, 28, { checkedAt: at(W3) });
    expect((await collecte.collectePositions(ctxOf(site()))).candidates.map((c) => c.key)).toEqual(first);
  });

  it("répond « inchangé » quand aucun relevé n'est plus récent que since", async () => {
    await mkSite();
    await series("grosse chute", 3, 12); // dernier relevé : at(W2) = 12 octobre
    const apres = await collecte.collectePositions(ctxOf(site(), new Date("2026-10-13T00:00:00.000Z")));
    expect(apres).toEqual({ source: "POSITIONS", unchanged: true, candidates: [] });
    const avant = await collecte.collectePositions(ctxOf(site(), new Date("2026-10-11T00:00:00.000Z")));
    expect(avant.unchanged).toBe(false);
    expect(avant.candidates).toHaveLength(1);
  });

  it("propose un brouillon WordPress quand le site en a un", async () => {
    await mkSite();
    await series("grosse chute", 3, 12);
    const res = await collecte.collectePositions(ctxOf(site({ hasWordPress: true })));
    expect(res.candidates[0].kind).toBe("WORDPRESS_DRAFT");
  });

  describe("relevé ancien", () => {
    it("signale un dernier relevé de plus de 21 jours et relit même sans changement", async () => {
      await mkSite();
      const kw = await mkKeyword("ancien");
      await check(kw.id, "2026-09-14", 5, { checkedAt: new Date("2026-09-14T06:00:00.000Z") }); // 36 jours
      const res = await collecte.collectePositions(ctxOf(site(), new Date("2026-10-19T00:00:00.000Z")));
      expect(res.unchanged).toBe(false);
      expect(res.candidates).toHaveLength(1);
      expect(res.candidates[0]).toMatchObject({ key: "releve-ancien", priority: "LOW", effort: "SMALL", kind: "EXTERNAL_AUTO", pageUrl: null });
    });

    it("signale aussi des mots-clés suivis sans aucun relevé", async () => {
      await mkSite();
      await mkKeyword("jamais relevé");
      const res = await collecte.collectePositions(ctxOf(site()));
      expect(res.candidates.map((c) => c.key)).toEqual(["releve-ancien"]);
      expect(res.candidates[0].rationale).toContain("Aucun relevé");
    });

    it("ne signale rien pour un relevé de moins de 21 jours", async () => {
      await mkSite();
      const kw = await mkKeyword("recent");
      await check(kw.id, W1, 5, { checkedAt: new Date("2026-09-30T06:00:00.000Z") }); // 20 jours
      expect((await collecte.collectePositions(ctxOf(site()))).candidates).toEqual([]);
    });

    it("se classe après les chutes (priorité basse)", async () => {
      await mkSite();
      await series("grosse chute", 12, 20);
      // Dernier relevé du site à 12 octobre : récent, donc pas de règle de relevé ancien ici.
      expect((await collecte.collectePositions(ctxOf(site()))).candidates.map((c) => c.key)).not.toContain("releve-ancien");
      const later = new Date("2026-11-20T10:00:00.000Z");
      const res = await collecte.collectePositions({ site: site(), now: later, since: null });
      expect(res.candidates.map((c) => c.key)).toEqual([keyOf("chute", "grosse chute"), "releve-ancien"]);
    });
  });
});
