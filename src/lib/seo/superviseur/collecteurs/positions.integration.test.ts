import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { keyOf } from "../empreinte";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur « Positions » contre une VRAIE base SQLite temporaire. Maintenant : 2026-10-20 10:00 UTC. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let collecte: typeof import("./positions");
let events: typeof import("@/lib/seo/rank-events");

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
  events = await import("@/lib/seo/rank-events");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-10-20T10:00:00.000Z");
const SITE_ID = "site-1";
const W0 = "2026-09-28";
const W1 = "2026-10-05";
const W2 = "2026-10-12";
const W3 = "2026-10-19";
const at = (week: string, hours = 6) => new Date(`${week}T0${hours}:00:00.000Z`);
/** `results` d'un relevé dont le résultat Google a bien été lu (site absent du top 100). */
const READ = '[[1,"autre.com"]]';

const site = (over: Partial<CollectSite> = {}): CollectSite => ({ id: SITE_ID, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...over });
const ctxOf = (s: CollectSite, since: Date | null = null, now: Date = NOW): CollectContext => ({ site: s, now, since });
const run = (s: CollectSite = site()) => collecte.collectePositions(ctxOf(s));

const mkSite = () => db.prisma.site.create({ data: { id: SITE_ID, name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });

async function mkKeyword(
  query: string,
  over: { status?: "TRACKED" | "PROPOSED"; page?: string | null; seoSiteId?: string | null; siteId?: string } = {},
) {
  return db.prisma.seoKeyword.create({
    data: {
      siteId: over.siteId ?? SITE_ID,
      seoSiteId: over.seoSiteId === undefined ? SITE_ID : over.seoSiteId,
      siteDomain: "exemple.com",
      query,
      status: over.status ?? "TRACKED",
      page: over.page === undefined ? null : over.page,
    },
  });
}

interface CheckOver {
  device?: string;
  locationCode?: number;
  checkedAt?: Date;
  url?: string | null;
  results?: string;
  /** undefined = étiquette standard ; null = relevé sans identifiant de tâche. */
  taskId?: string | null;
}

const check = (keywordId: string, week: string, position: number | null, over: CheckOver = {}) =>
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
      taskId:
        over.taskId === undefined
          ? `acc:${keywordId}:${(over.device ?? "mobile") === "mobile" ? "m" : "d"}:${over.locationCode ?? 2250}:${week}`
          : over.taskId,
      // Position nulle : par défaut un résultat Google lu (null valide) ; passer "[]" pour un échec d'analyse.
      results: over.results ?? (position === null ? READ : '[[1,"exemple.com"]]'),
    },
  });

/** Deux relevés mobile (semaines W2 puis W3, la courante) pour un mot-clé. */
async function series(query: string, p1: number | null, p2: number | null, page: string | null = null) {
  const kw = await mkKeyword(query, { page });
  await check(kw.id, W2, p1);
  await check(kw.id, W3, p2);
  return kw;
}

/** Les deux relevés ordinateur (autre appareil) d'un mot-clé : le second signal. */
async function desktop(keywordId: string, p1: number | null, p2: number | null, over: CheckOver = {}) {
  await check(keywordId, W2, p1, { device: "desktop", ...over });
  await check(keywordId, W3, p2, { device: "desktop", ...over });
}

describe("collectePositions", () => {
  it("détecte chutes et sorties du top 10, triées par priorité puis par gravité", async () => {
    await mkSite();
    const totale = await series("sortie totale", 7, null); // hors des 100 premiers, résultat lu
    await desktop(totale.id, 6, 30);
    const grosse = await series("grosse chute", 12, 20); // -8
    await desktop(grosse.id, 12, 18); // -6 : confirmée
    const sortie = await series("sortie du top", 4, 11, "https://exemple.com/sortie"); // sortie ET chute de 7 : seule la sortie
    await desktop(sortie.id, 3, 12);
    await series("petite chute", 5, 8, "https://exemple.com/petite"); // -3, non confirmée : MEDIUM
    await series("stable", 5, 6); // -1 : rien
    await series("progres", 9, 3); // amélioration : rien
    await series("nouveau", null, 4); // pas de position avant : rien
    const res = await run();
    expect(res.source).toBe("POSITIONS");
    expect(res.unchanged).toBe(false);
    expect(res.candidates.map((c) => c.key)).toEqual([
      keyOf("sortie-top10", "sortie totale"),
      keyOf("chute", "grosse chute"),
      keyOf("sortie-top10", "sortie du top"),
      keyOf("chute", "petite chute"),
    ]);
    const [t, g, s, p] = res.candidates;
    expect(t).toMatchObject({ siteId: SITE_ID, source: "POSITIONS", priority: "HIGH", effort: "MEDIUM", kind: "CODE", pageUrl: null });
    expect(t.rationale).toContain("de 7 à hors des 100 premiers");
    expect(t.rationale).toContain("résultat Google bien lu");
    expect(g.priority).toBe("HIGH");
    expect(s).toMatchObject({ priority: "HIGH", pageUrl: "https://exemple.com/sortie" });
    expect(p).toMatchObject({ priority: "MEDIUM", pageUrl: "https://exemple.com/petite" });
    expect(p.rationale).toBe(
      "Position passée de 5 à 8 sur mobile (3 places perdues) entre les semaines du 2026-10-12 et du 2026-10-19. Non confirmé par un second relevé.",
    );
  });

  it("ne renvoie rien sans mot-clé suivi (les mots-clés proposés ne comptent pas)", async () => {
    await mkSite();
    expect(await run()).toEqual({ source: "POSITIONS", unchanged: false, candidates: [] });
    const kw = await mkKeyword("proposé", { status: "PROPOSED" });
    await check(kw.id, W2, 3);
    await check(kw.id, W3, 30);
    expect((await run()).candidates).toEqual([]);
  });

  it("utilise l'URL du relevé à défaut de la page du mot-clé, et une seule série par mot-clé (la plus récente, mobile en cas d'égalité)", async () => {
    await mkSite();
    const kw = await mkKeyword("deux appareils");
    // Mobile : stable ; ordinateur : fort recul, mais relevé plus ancien -> la série mobile est retenue.
    await check(kw.id, W2, 5, { device: "mobile", checkedAt: at(W2, 6) });
    await check(kw.id, W3, 5, { device: "mobile", checkedAt: at(W3, 6) });
    await check(kw.id, W2, 3, { device: "desktop", checkedAt: at(W2, 5) });
    await check(kw.id, W3, 15, { device: "desktop", checkedAt: at(W3, 5) });
    expect((await run()).candidates).toEqual([]);
    // Égalité de date : mobile gagne ; ici le mobile recule et porte l'URL du relevé.
    const kw2 = await mkKeyword("egalite");
    await check(kw2.id, W2, 2, { device: "mobile", checkedAt: at(W2, 7) });
    await check(kw2.id, W3, 9, { device: "mobile", checkedAt: at(W3, 7), url: "https://exemple.com/relevee" });
    await check(kw2.id, W2, 2, { device: "desktop", checkedAt: at(W2, 7) });
    await check(kw2.id, W3, 2, { device: "desktop", checkedAt: at(W3, 7) });
    const res = await run();
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]).toMatchObject({ key: keyOf("chute", "egalite"), pageUrl: "https://exemple.com/relevee" });
  });

  it("garde les mêmes clés d'une lecture à l'autre et après une nouvelle semaine pour la même situation", async () => {
    await mkSite();
    const kw = await series("grosse chute", 12, 20);
    const first = (await run()).candidates.map((c) => c.key);
    expect(first).toEqual([keyOf("chute", "grosse chute")]);
    expect((await run()).candidates.map((c) => c.key)).toEqual(first);
    // Nouvelle semaine : le mot-clé recule encore (20 -> 28), c'est la même situation donc la même clé.
    await check(kw.id, "2026-10-26", 28);
    const later = await collecte.collectePositions(ctxOf(site(), null, new Date("2026-10-27T10:00:00.000Z")));
    expect(later.candidates.map((c) => c.key)).toEqual(first);
  });

  it("répond « inchangé » quand aucun relevé n'est plus récent que since", async () => {
    await mkSite();
    await series("grosse chute", 3, 12); // dernier relevé : at(W3) = 19 octobre 06:00
    const apres = await collecte.collectePositions(ctxOf(site(), new Date("2026-10-20T00:00:00.000Z")));
    expect(apres).toEqual({ source: "POSITIONS", unchanged: true, candidates: [] });
    const avant = await collecte.collectePositions(ctxOf(site(), new Date("2026-10-18T00:00:00.000Z")));
    expect(avant.unchanged).toBe(false);
    expect(avant.candidates).toHaveLength(1);
  });

  it("propose un brouillon WordPress quand le site en a un (baisse confirmée par l'autre appareil)", async () => {
    await mkSite();
    const kw = await series("grosse chute", 3, 12);
    await desktop(kw.id, 3, 12);
    const res = await run(site({ hasWordPress: true }));
    expect(res.candidates[0].kind).toBe("WORDPRESS_DRAFT");
  });

  it("baisse non confirmée : action à faire soi-même, jamais confiée à un agent ni à WordPress", async () => {
    await mkSite();
    await series("chute seule", 3, 12);
    await series("sortie seule", 1, 46);
    for (const s of [site(), site({ hasWordPress: true })]) {
      const res = await run(s);
      expect(res.candidates.map((c) => c.kind)).toEqual(["EXTERNAL_MANUAL", "EXTERNAL_MANUAL"]);
      expect(res.candidates.every((c) => c.title.includes("à confirmer"))).toBe(true);
    }
  });

  describe("fiabilité des relevés", () => {
    it("une position nulle avec résultats lus est une vraie sortie ; sans résultats (échec d'analyse), rien", async () => {
      await mkSite();
      const lu = await mkKeyword("lu");
      await check(lu.id, W2, 7);
      await check(lu.id, W3, null, { results: READ });
      const vide = await mkKeyword("vide");
      await check(vide.id, W2, 7);
      await check(vide.id, W3, null, { results: "[]" });
      const illisible = await mkKeyword("illisible");
      await check(illisible.id, W2, 7);
      await check(illisible.id, W3, null, { results: "pas du json" });
      const objet = await mkKeyword("objet");
      await check(objet.id, W2, 7);
      await check(objet.id, W3, null, { results: '{"a":1}' });
      const res = await run();
      expect(res.candidates.map((c) => c.key)).toEqual([keyOf("sortie-top10", "lu")]);
    });

    it("un relevé nul sans résultats ni identifiant de tâche (historique repris) ne produit rien", async () => {
      await mkSite();
      const kw = await mkKeyword("sans tache");
      await check(kw.id, W2, 7);
      await check(kw.id, W3, null, { results: "[]", taskId: null });
      expect((await run()).candidates).toEqual([]);
    });

    it("un relevé précédent à position nulle sans résultats n'est pas valide : rien", async () => {
      await mkSite();
      const kw = await mkKeyword("avant vide");
      await check(kw.id, W2, null, { results: "[]" });
      await check(kw.id, W3, 20);
      expect((await run()).candidates).toEqual([]);
    });

    it("ne produit rien pour un dernier relevé de plus de 8 jours (mais le relevé ancien reste géré)", async () => {
      await mkSite();
      await series("grosse chute", 3, 12);
      const tard = new Date("2026-10-28T10:00:00.000Z"); // dernier relevé : 9,2 jours
      expect((await collecte.collectePositions(ctxOf(site(), null, tard))).candidates).toEqual([]);
      const tresTard = new Date("2026-11-20T10:00:00.000Z"); // > 21 jours
      expect((await collecte.collectePositions(ctxOf(site(), null, tresTard))).candidates.map((c) => c.key)).toEqual(["releve-ancien"]);
    });

    it("ne produit rien avec un seul relevé", async () => {
      await mkSite();
      const kw = await mkKeyword("seul");
      await check(kw.id, W3, 30);
      expect((await run()).candidates).toEqual([]);
    });

    it("ne produit rien quand plus de 14 jours séparent les deux relevés", async () => {
      await mkSite();
      const kw = await mkKeyword("trou");
      await check(kw.id, W0, 3); // 21 jours avant W3
      await check(kw.id, W3, 20);
      const limite = await mkKeyword("limite"); // exactement 14 jours : accepté
      await check(limite.id, W1, 3);
      await check(limite.id, W3, 20);
      expect((await run()).candidates.map((c) => c.key)).toEqual([keyOf("sortie-top10", "limite")]);
    });

    it("anti-oscillation : un mot-clé déjà hors du top 10 deux semaines avant n'en « sort » pas", async () => {
      await mkSite();
      const dehors = await mkKeyword("deja dehors");
      await check(dehors.id, W1, 15);
      await check(dehors.id, W2, 8);
      await check(dehors.id, W3, 14);
      const absent = await mkKeyword("deja absent");
      await check(absent.id, W1, null, { results: READ });
      await check(absent.id, W2, 7);
      await check(absent.id, W3, null);
      const retour = await mkKeyword("retour niveau"); // 14 -> 11 -> 14 : retour au niveau d'avant
      await check(retour.id, W1, 14);
      await check(retour.id, W2, 11);
      await check(retour.id, W3, 14);
      const vrai = await mkKeyword("vraie chute"); // 5 -> 11 -> 14 : l'écart à W1 est bien >= 3
      await check(vrai.id, W1, 5);
      await check(vrai.id, W2, 11);
      await check(vrai.id, W3, 14);
      const invalide = await mkKeyword("avant invalide"); // relevé encore précédent invalide : ne bloque pas
      await check(invalide.id, W1, null, { results: "[]" });
      await check(invalide.id, W2, 7);
      await check(invalide.id, W3, 20);
      const res = await run();
      expect(res.candidates.map((c) => c.key).sort()).toEqual([keyOf("chute", "vraie chute"), keyOf("sortie-top10", "avant invalide")].sort());
    });

    it("anti-oscillation, chute : un relevé encore précédent nul mais valide (hors top 100) ne bloque pas la chute", async () => {
      await mkSite();
      const kw = await mkKeyword("p0 nul");
      await check(kw.id, W1, null, { results: READ });
      await check(kw.id, W2, 12);
      await check(kw.id, W3, 20);
      expect((await run()).candidates.map((c) => c.key)).toEqual([keyOf("chute", "p0 nul")]);
    });

    it("n'alerte pas sur un mot-clé dont le relevé est en attente (marqueur serp_pending récent)", async () => {
      await mkSite();
      const kw = await series("en attente", 3, 20);
      const autre = await series("sans attente", 3, 20);
      await db.prisma.dataForSeoSpend.create({
        data: { month: "2026-10", createdAt: new Date("2026-10-20T08:00:00.000Z"), service: "serp_pending", costUsd: 0, taskId: `acc:${kw.id}:d:2250:${W3}` },
      });
      expect((await run()).candidates.map((c) => c.key)).toEqual([keyOf("sortie-top10", "sans attente")]);
      expect(autre.id).not.toBe(kw.id);
    });

    it("un marqueur serp_pending de plus de 24 heures ne bloque plus", async () => {
      await mkSite();
      const kw = await series("marqueur vieux", 3, 20);
      await db.prisma.dataForSeoSpend.create({
        data: { month: "2026-10", createdAt: new Date("2026-10-19T08:00:00.000Z"), service: "serp_pending", costUsd: 0, taskId: `acc:${kw.id}:d:2250:${W3}` },
      });
      expect((await run()).candidates).toHaveLength(1);
    });

    it("n'alerte pas sur un mot-clé dont un échec hebdomadaire est ouvert dans le journal", async () => {
      await mkSite();
      const kw = await series("en echec", 3, 20);
      await series("sans echec", 3, 20);
      await events.recordRankEvent(db.prisma as unknown as PrismaClient, {
        type: "failure",
        siteId: SITE_ID,
        at: "2026-10-20T08:00:00.000Z",
        tag: `acc:${kw.id}:d:2250:${W3}`,
        source: "ingest",
        message: "Réponse illisible.",
        onDemand: false,
      });
      expect((await run()).candidates.map((c) => c.key)).toEqual([keyOf("sortie-top10", "sans echec")]);
    });
  });

  describe("confirmation par l'autre appareil", () => {
    it("chute confirmée : priorité haute, titre « probable » pour une sortie", async () => {
      await mkSite();
      const sortie = await series("sortie confirmee", 6, 15);
      await desktop(sortie.id, 5, 14);
      const chute = await series("chute confirmee", 12, 20);
      await desktop(chute.id, 11, 15);
      const res = await run();
      const bySortie = res.candidates.find((c) => c.key === keyOf("sortie-top10", "sortie confirmee"))!;
      const byChute = res.candidates.find((c) => c.key === keyOf("chute", "chute confirmee"))!;
      expect(bySortie.priority).toBe("HIGH");
      expect(bySortie.title).toBe("Sortie probable du top 10 : « sortie confirmee »");
      expect(bySortie.rationale).toContain("Confirmé par l'autre appareil (ordinateur : 5 -> 14).");
      expect(bySortie.detail).toContain("Les deux appareils");
      expect(byChute.priority).toBe("HIGH"); // -8 places et confirmée
      expect(byChute.title).toBe("Position en baisse : « chute confirmee »");
    });

    it("chute confirmée de plus de 6 places : HIGH ; de 3 à 5 places : MEDIUM même confirmée", async () => {
      await mkSite();
      const grosse = await series("grosse confirmee", 12, 20); // -8
      await desktop(grosse.id, 12, 17);
      const petite = await series("petite confirmee", 12, 15); // -3
      await desktop(petite.id, 12, 16);
      const res = await run();
      const g = res.candidates.find((c) => c.key === keyOf("chute", "grosse confirmee"))!;
      const p = res.candidates.find((c) => c.key === keyOf("chute", "petite confirmee"))!;
      expect(g.priority).toBe("HIGH");
      expect(g.title).toBe("Position en baisse : « grosse confirmee »");
      expect(p.priority).toBe("MEDIUM");
    });

    it("chute non confirmée : MEDIUM même pour une sortie du top 10 ou une grosse chute, texte « à confirmer »", async () => {
      await mkSite();
      await series("sortie seule", 4, null);
      await series("chute seule", 12, 25);
      const res = await run();
      const sortie = res.candidates.find((c) => c.key === keyOf("sortie-top10", "sortie seule"))!;
      const chute = res.candidates.find((c) => c.key === keyOf("chute", "chute seule"))!;
      expect(sortie.priority).toBe("MEDIUM");
      expect(sortie.title).toBe("Sortie possible du top 10 (à confirmer) : « sortie seule »");
      expect(chute.priority).toBe("MEDIUM");
      expect(chute.title).toBe("Baisse possible de position (à confirmer) : « chute seule »");
      for (const c of [sortie, chute]) {
        expect(c.detail).toContain("Relever maintenant");
        expect(c.detail).toContain("peut varier d'une semaine à l'autre");
        expect(c.detail).not.toContain("n'apparaît plus");
        expect(c.rationale).toContain("Non confirmé par un second relevé.");
      }
    });

    it("autre appareil valide mais qui ne baisse pas : MEDIUM", async () => {
      await mkSite();
      const kw = await series("autre stable", 12, 25);
      await desktop(kw.id, 12, 13);
      expect((await run()).candidates[0]).toMatchObject({ key: keyOf("chute", "autre stable"), priority: "MEDIUM" });
    });

    it("autre appareil dont le dernier relevé est invalide : MEDIUM", async () => {
      await mkSite();
      const kw = await series("autre invalide", 12, 25);
      await check(kw.id, W1, 5, { device: "desktop" });
      await check(kw.id, W2, 12, { device: "desktop" });
      await check(kw.id, W3, null, { device: "desktop", results: "[]" });
      expect((await run()).candidates[0]).toMatchObject({ key: keyOf("chute", "autre invalide"), priority: "MEDIUM" });
    });

    it("l'autre appareil doit avoir le même lieu et un relevé récent ; le précédent-précédent ne confirme pas", async () => {
      await mkSite();
      const lieu = await series("autre lieu", 12, 25);
      await desktop(lieu.id, 12, 25, { locationCode: 9999 });
      const vieux = await series("autre vieux", 12, 25);
      await desktop(vieux.id, 12, 25, { checkedAt: new Date("2026-10-05T06:00:00.000Z") }); // dernier relevé : plus de 8 jours
      const res = await run();
      expect(res.candidates).toHaveLength(2);
      expect(res.candidates.every((c) => c.priority === "MEDIUM")).toBe(true);
    });
  });

  describe("mots-clés du site", () => {
    it("prend en compte un mot-clé hérité (seoSiteId vide, siteId = identifiant du site)", async () => {
      await mkSite();
      const kw = await mkKeyword("herite", { seoSiteId: null, siteId: SITE_ID });
      await check(kw.id, W2, 3);
      await check(kw.id, W3, 20);
      expect((await run()).candidates.map((c) => c.key)).toEqual([keyOf("sortie-top10", "herite")]);
    });

    it("prend en compte un mot-clé hérité portant l'UUID Umami quand le site en a un", async () => {
      await mkSite();
      const kw = await mkKeyword("umami", { seoSiteId: null, siteId: "umami-uuid" });
      await check(kw.id, W2, 3);
      await check(kw.id, W3, 20);
      expect((await run(site({ umamiWebsiteId: "umami-uuid" }))).candidates.map((c) => c.key)).toEqual([keyOf("sortie-top10", "umami")]);
      // Sans Umami sur le site, ce mot-clé n'est pas le sien.
      expect((await run()).candidates).toEqual([]);
    });

    it("ignore le mot-clé d'un autre site", async () => {
      await mkSite();
      const kw = await mkKeyword("autre site", { seoSiteId: null, siteId: "autre-site" });
      await check(kw.id, W2, 3);
      await check(kw.id, W3, 20);
      expect((await run()).candidates).toEqual([]);
    });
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

    it("renvoie vers le bouton « Relever maintenant » de l'écran Positions", async () => {
      await mkSite();
      await mkKeyword("jamais relevé");
      const [c] = (await run()).candidates;
      expect(c.key).toBe("releve-ancien");
      expect(c.detail).toContain("Relever maintenant");
      expect(c.detail).toContain("écran Positions");
      expect(c.detail).toContain("coût estimé");
      expect(c.title).toContain("relevé des positions");
    });

    it("signale aussi des mots-clés suivis sans aucun relevé", async () => {
      await mkSite();
      await mkKeyword("jamais relevé");
      const res = await run();
      expect(res.candidates.map((c) => c.key)).toEqual(["releve-ancien"]);
      expect(res.candidates[0].rationale).toContain("Aucun relevé");
    });

    it("ne signale rien pour un relevé de moins de 21 jours", async () => {
      await mkSite();
      const kw = await mkKeyword("recent");
      await check(kw.id, W1, 5, { checkedAt: new Date("2026-09-30T06:00:00.000Z") }); // 20 jours
      expect((await run()).candidates).toEqual([]);
    });

    it("après 21 jours, les chutes ne sont plus produites (relevé périmé) : il ne reste que le relevé ancien", async () => {
      await mkSite();
      await series("grosse chute", 12, 20);
      expect((await run()).candidates.map((c) => c.key)).not.toContain("releve-ancien");
      const later = new Date("2026-11-20T10:00:00.000Z");
      const res = await collecte.collectePositions({ site: site(), now: later, since: null });
      expect(res.candidates.map((c) => c.key)).toEqual(["releve-ancien"]);
    });
  });
});
