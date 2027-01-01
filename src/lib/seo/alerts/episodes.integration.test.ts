import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import type { AlertSettings } from "@/generated/prisma/client";
import { DEFAULT_SITE_ALERT_SETTINGS, parseAlertDetail, type SeoAlertKind, type SiteAlertSettings } from "./types";

/**
 * Vie d'une alerte de position, semaine après semaine : relevés en base -> évaluation -> enregistrement -> messages WhatsApp collectés
 * (jamais envoyés). Chaque cas rejoue un défaut du diagnostic.
 */

let t: TestDb;
let ev: typeof import("./rank-eval");
let store: typeof import("./store");
let collect: typeof import("./collect");

const LOC = 2384;
const WEEKS = ["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"];

beforeAll(async () => {
  t = await openTestDb("mc-alerts-episodes-");
  ev = await import("./rank-eval");
  store = await import("./store");
  collect = await import("./collect");
}, 120_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  const p = t.db.prisma;
  await p.alertLog.deleteMany();
  await p.seoAlert.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

type Site = Awaited<ReturnType<typeof seedSite>>;
type R = number | null | { lu: number } | "-";
let seq = 0;
const keyword = (site: Site, query: string, page: string | null = null) =>
  t.db.prisma.seoKeyword.create({ data: { siteId: `umami-ep${++seq}`, seoSiteId: site.id, siteDomain: site.domain, query, status: "TRACKED", page } });

async function check(site: Site, keywordId: string, device: string, week: number, r: R | undefined, url = "https://exemple.com/p") {
  if (r === undefined || r === "-") return;
  const position = typeof r === "number" ? r : null;
  const depthRead = r !== null && typeof r === "object" ? r.lu : 100;
  await t.db.prisma.seoRankCheck.create({
    data: {
      siteId: site.id, keywordId, device, locationCode: LOC, languageCode: "fr", weekStart: WEEKS[week]!, position, depthRead,
      url: position === null ? null : url, results: JSON.stringify([[1, "autre.com"]]), checkedAt: new Date(`${WEEKS[week]}T01:00:00Z`),
    },
  });
}

const ONLY_DROPS: Partial<SiteAlertSettings> = { leaveTop10: false, competitorAhead: false, cannibalisation: false, weeklyDigest: false };

/** Un passage complet à la semaine `week` ; renvoie les messages WhatsApp qui partiraient (et les note comme envoyés). */
async function passe(site: Site, week: number, over: Partial<SiteAlertSettings> = ONLY_DROPS, day = 0): Promise<string[]> {
  const now = new Date(Date.parse(`${WEEKS[week]}T08:00:00Z`) + day * 86_400_000);
  const settings = { ...DEFAULT_SITE_ALERT_SETTINGS, ...over };
  // Sans récapitulatif hebdomadaire, une alerte « à surveiller » n'attend pas : chaque passage montre ce qui part.
  await t.db.prisma.seoSiteAlertSettings.upsert({ where: { siteId: site.id }, create: { siteId: site.id, weeklyDigest: false }, update: {} });
  const openAlerts = await store.loadOpenAlerts(site.id, ev.RANK_EVAL_KINDS as readonly SeoAlertKind[]);
  const r = await ev.evaluateRankAlerts({ site: { id: site.id, name: site.name, domain: site.domain }, settings, rules: [], openAlerts, now });
  await store.reconcileAlerts({ siteId: site.id, kinds: ev.RANK_EVAL_KINDS, ...r, now });
  const out = (await collect.collectSeoAlerts({ alertSeo: true } as AlertSettings, { now, appUrl: "http://app" })).filter((m) => m.kind === "seo");
  for (const m of out) await t.db.prisma.alertLog.create({ data: { dedupKey: m.key, kind: m.kind, text: m.text, status: "SENT", attempts: 1, updatedAt: now } });
  // Le passage suivant du moteur note l'envoi sur les alertes.
  await collect.collectSeoAlerts({ alertSeo: true } as AlertSettings, { now: new Date(now.getTime() + 600_000), appUrl: "http://app" });
  return out.map((m) => m.text);
}

/** Rejoue une série : ordinateur et mobile, semaine par semaine. Renvoie le nombre de messages de chaque passage. */
async function rejoue(desktop: R[], mobile: R[] = [], over: Partial<SiteAlertSettings> = ONLY_DROPS) {
  const site = await seedSite(t);
  const k = await keyword(site, "logiciel syndic");
  const messages: number[] = [];
  for (let w = 0; w < Math.max(desktop.length, mobile.length); w++) {
    await check(site, k.id, "desktop", w, desktop[w]);
    await check(site, k.id, "mobile", w, mobile[w]);
    messages.push((await passe(site, w, over)).length);
  }
  return { site, k, messages, alertes: await alertes(site) };
}
const alertes = async (site: Site) =>
  (await t.db.prisma.seoAlert.findMany({ where: { siteId: site.id }, orderBy: { dedupKey: "asc" } })).map((a) => ({ ...a, detail: parseAlertDetail(a.detail) }));
const resoudre = (id: string, at: string) => t.db.prisma.seoAlert.update({ where: { id }, data: { status: "RESOLVED", autoResolved: false, resolvedAt: new Date(at) } });

describe("baisse : une seule alerte, aggravée en place", () => {
  it("3, 3, 3 puis absent sur les deux appareils : à surveiller, puis critique la semaine suivante, un seul nouveau message", async () => {
    const { site, messages } = await rejoue([3, 3, 3, null], [3, 3, 3, null]);
    expect(messages).toEqual([0, 0, 0, 1]); // une ligne pour les deux appareils
    const first = await alertes(site);
    expect(first.map((a) => a.severity)).toEqual(["warning", "warning"]);
    expect(first.every((a) => a.detail.awaitingConfirmation)).toBe(true);
    // L'utilisateur a vu l'alerte de l'ordinateur.
    await t.db.prisma.seoAlert.updateMany({ where: { dedupKey: { contains: ":desktop:" } }, data: { status: "SEEN" } });

    const k = await t.db.prisma.seoKeyword.findFirstOrThrow();
    for (const d of ["desktop", "mobile"]) await check(site, k.id, d, 4, null);
    expect(await passe(site, 4)).toHaveLength(1);
    expect(await passe(site, 4, ONLY_DROPS, 2)).toHaveLength(0); // même semaine, deux jours plus tard
    const second = await alertes(site);
    expect(second.map((a) => a.id)).toEqual(first.map((a) => a.id)); // mêmes alertes
    expect(second.map((a) => [a.status, a.severity])).toEqual([["OPEN", "critical"], ["OPEN", "critical"]]);
    expect(second[0]!.detail.note).toContain("D'abord signalée « à surveiller »");

    // Toujours absent ensuite : plus aucun message.
    for (const d of ["desktop", "mobile"]) await check(site, k.id, d, 5, null);
    expect(await passe(site, 5)).toHaveLength(0);
    expect(await alertes(site)).toHaveLength(2);
  });

  it.each([
    ["5, 5, 11, absent", [5, 5, 11, null]],
    ["2, 2, 8, 60", [2, 2, 8, 60]],
  ])("%s : la grande chute n'a été vue qu'une fois, jamais critique (chute et sortie du top 10)", async (_n, serie) => {
    const site = await seedSite(t);
    const k = await keyword(site, "promoteur");
    for (const [w, r] of (serie as R[]).entries()) {
      await check(site, k.id, "desktop", w, r);
      await passe(site, w, { ...ONLY_DROPS, leaveTop10: true });
    }
    const all = await alertes(site);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((a) => a.severity === "warning")).toBe(true);
  });

  it("résolue à la main : la même baisse ne revient pas, même si elle s'aggrave (4, 4, 4, 30, 30, puis absent)", async () => {
    const { site, k, alertes: first } = await rejoue([1, 1, 4, 4], [4, 4, 4, 30]);
    expect(first).toHaveLength(0);
    await check(site, k.id, "mobile", 4, 30);
    expect(await passe(site, 4)).toHaveLength(1);
    await resoudre((await alertes(site))[0]!.id, "2026-11-18T08:00:00Z");
    await check(site, k.id, "mobile", 5, null);
    await check(site, k.id, "mobile", 6, null);
    expect(await passe(site, 5)).toHaveLength(0);
    expect(await passe(site, 6)).toHaveLength(0);
    expect((await alertes(site)).map((a) => a.status)).toEqual(["RESOLVED"]);
  });

  it("doublon déjà ouvert à côté d'une alerte résolue à la main : clos sans message, motif lisible", async () => {
    const { site, k } = await rejoue([5, 5, 6, { lu: 19 }, 14], [5, 5, 6, 24, 17]);
    const [a] = (await alertes(site)).filter((x) => x.dedupKey.includes(":desktop:"));
    await resoudre(a!.id, "2026-11-18T08:00:00Z");
    // Ancienne règle : seconde alerte à la semaine suivante pour la même baisse.
    await t.db.prisma.seoAlert.create({
      data: {
        siteId: site.id, kind: "position_drop", dedupKey: `seo:position_drop:${site.id}:${k.id}:desktop:${WEEKS[5]}`, subject: "x", title: "doublon", severity: "critical", status: "OPEN",
        detail: JSON.stringify({ before: 6, after: 14, weekStart: WEEKS[5] }), firstSeenAt: new Date(), lastSeenAt: new Date(), notifiedAt: new Date(),
      },
    });
    for (const d of ["desktop", "mobile"]) await check(site, k.id, d, 5, 15);
    expect(await passe(site, 5)).toHaveLength(0);
    const dup = (await alertes(site)).find((x) => x.title === "doublon")!;
    expect(dup).toMatchObject({ status: "RESOLVED", autoResolved: true, detail: { resolvedCause: "handled" } });
  });

  it("rétablie puis rechute (3, 3, 20, 3, 25, 26) : la rechute est signalée une fois confirmée", async () => {
    const { messages, alertes: all } = await rejoue([3, 3, 20, 3, 25, 26]);
    expect(messages).toEqual([0, 0, 0, 0, 0, 1]);
    expect(all).toMatchObject([{ status: "OPEN", detail: { before: 3, after: 26 } }]);
  });

  it("alerte ouverte, deux relevés revenus, puis rechute confirmée : close, puis nouvelle alerte", async () => {
    const { messages, alertes: all } = await rejoue([3, 3, 20, 21, 3, 3, 25, 26]);
    expect(messages).toEqual([0, 0, 0, 1, 0, 0, 0, 1]);
    expect(all.map((a) => [a.status, a.detail.resolvedCause ?? null])).toEqual([["RESOLVED", "recovered"], ["OPEN", null]]);
  });
});

describe("relevés non mesurés", () => {
  it("absent d'une page lue en partie : ni chute hors du top 100, ni rétablissement", async () => {
    const { alertes: none } = await rejoue([10, 10, { lu: 12 }, { lu: 12 }], [10, 10, { lu: 12 }, { lu: 12 }]);
    expect(none).toEqual([]);
    // Une page lue en partie, recoupée par un relevé sûr (rang lu) : la borne basse sert au texte.
    const { alertes: known } = await rejoue([5, 5, 30, { lu: 18 }]);
    expect(known).toHaveLength(1);
    expect(known[0]!.severity).toBe("warning");
    expect(known[0]!.title).toContain("au moins 14 places");
    expect(known[0]!.title).toContain("non mesuré au-delà du rang 18");
    expect(known.some((a) => `${a.title} ${a.detail.note}`.includes("hors du top 100"))).toBe(false);
  });

  it("relevé sauté entre les deux relevés bas : la note le dit", async () => {
    const { alertes: all } = await rejoue([8, 8, 20, { lu: 9 }, 21]);
    expect(all).toHaveLength(1);
    expect(all[0]!.detail.note).toContain("n'a pas pu être mesuré");
  });
});

describe("alertes ouvertes par les anciennes règles", () => {
  it("baisse jamais confirmée : close sans message, puis rouverte avec un message si le relevé suivant la confirme", async () => {
    const site = await seedSite(t);
    const k = await keyword(site, "syndic");
    const old = await t.db.prisma.seoAlert.create({
      data: {
        siteId: site.id, kind: "position_drop", dedupKey: `seo:position_drop:${site.id}:${k.id}:mobile:${WEEKS[3]}`, subject: "syndic", title: "ancienne", severity: "critical", status: "OPEN",
        detail: JSON.stringify({ before: 5, after: null, beforeWeek: WEEKS[2], weekStart: WEEKS[3] }), firstSeenAt: new Date(`${WEEKS[3]}T00:15:00Z`), lastSeenAt: new Date(`${WEEKS[3]}T00:15:00Z`), notifiedAt: new Date(`${WEEKS[3]}T07:00:00Z`),
      },
    });
    for (const [w, r] of [5, 5, 5, null].entries()) await check(site, k.id, "mobile", w, r);
    expect(await passe(site, 3)).toHaveLength(0);
    expect((await alertes(site))[0]).toMatchObject({ id: old.id, status: "RESOLVED", autoResolved: true, detail: { resolvedCause: "unconfirmed" } });

    await check(site, k.id, "mobile", 4, null);
    expect(await passe(site, 4)).toHaveLength(1);
    const after = await alertes(site);
    expect(after.filter((a) => a.status === "OPEN")).toMatchObject([{ severity: "critical", detail: { before: 5, after: null } }]);
    expect(await passe(site, 4, ONLY_DROPS, 2)).toHaveLength(0);
  });
});

describe("cannibalisation : une alerte par mot-clé, un message par site", () => {
  const ONLY: Partial<SiteAlertSettings> = { positionDrop: false, leaveTop10: false, competitorAhead: false, weeklyDigest: false, cannibalisation: true };
  const AUTRE = "https://exemple.com/logiciel-immobilier";

  it("premier passage sur trois mots-clés et deux appareils : trois alertes, un seul message, anciennes alertes par appareil réunies", async () => {
    const site = await seedSite(t);
    const ids: string[] = [];
    for (const q of ["gestion locative", "syndic", "tarifs"]) {
      const k = await keyword(site, q, `/${q.replace(" ", "-")}`);
      ids.push(k.id);
      for (const d of ["desktop", "mobile"]) for (const w of [0, 1, 2]) await check(site, k.id, d, w, 12, AUTRE);
    }
    // Deux anciennes alertes (une par appareil) déjà notifiées pour « gestion locative ».
    for (const d of ["desktop", "mobile"]) {
      await t.db.prisma.seoAlert.create({
        data: { siteId: site.id, kind: "cannibalisation", dedupKey: `seo:cannibalisation:${site.id}:${ids[0]}:${d}:${WEEKS[0]}`, subject: "gestion locative", title: "ancienne", severity: "critical", detail: "{}", firstSeenAt: new Date(`${WEEKS[1]}T00:15:00Z`), lastSeenAt: new Date(), notifiedAt: new Date() },
      });
    }
    const messages = await passe(site, 2, ONLY);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("2 mots-clés");
    const open = (await alertes(site)).filter((a) => a.status === "OPEN");
    expect(open.map((a) => [a.subject, a.severity]).sort()).toEqual([["gestion locative", "warning"], ["syndic", "warning"], ["tarifs", "warning"]]);
    expect((await alertes(site)).filter((a) => a.status === "RESOLVED")).toMatchObject([{ detail: { resolvedCause: "duplicate" } }]);

    // La situation dure : mêmes alertes, mises à jour, aucun message.
    for (const id of ids) for (const d of ["desktop", "mobile"]) await check(site, id, d, 3, 14, AUTRE);
    expect(await passe(site, 3, ONLY)).toHaveLength(0);
    expect(await alertes(site)).toHaveLength(4);
  });
});

/** Un test par défaut reproduit à la seconde relecture : chacun échoue sur les règles d'avant. */
describe("défauts de la seconde relecture", () => {
  const AVEC_TOP10: Partial<SiteAlertSettings> = { ...ONLY_DROPS, leaveTop10: true };
  const ouvertes = (all: Awaited<ReturnType<typeof alertes>>) => all.filter((a) => a.status !== "RESOLVED");

  it("1a. 3 vers 25 sur les deux appareils : deux fiches, une seule ligne, aucune « sortie du top 10 » en plus", async () => {
    const site = await seedSite(t);
    const k = await keyword(site, "logiciel syndic");
    const messages: string[][] = [];
    for (const [w, r] of ([3, 3, 25, 25] as R[]).entries()) {
      for (const d of ["desktop", "mobile"]) await check(site, k.id, d, w, r);
      messages.push(await passe(site, w, AVEC_TOP10));
    }
    expect(messages.map((m) => m.length)).toEqual([0, 0, 1, 1]); // constat, puis aggravation
    expect(messages[2]![0]).toContain("« logiciel syndic » recule : ordinateur 3 → 25, mobile 3 → 25");
    // Même position que dans l'annonce : elle se confirme, elle ne s'aggrave pas.
    expect(messages[3]![0]).toContain("La baisse de « logiciel syndic » se confirme et devient critique : ordinateur 3 → 25, mobile 3 → 25");
    expect((await alertes(site)).map((a) => [a.kind, a.severity])).toEqual([["position_drop", "critical"], ["position_drop", "critical"]]);
  });

  it("1b. sortie du top 10 déjà ouverte à côté d'une chute : close sans message ; sans chute (9 vers 12), elle part seule", async () => {
    const { site, k } = await rejoue([3, 3, 25, 25]);
    await t.db.prisma.seoAlert.create({
      data: { siteId: site.id, kind: "leave_top10", dedupKey: `seo:leave_top10:${site.id}:${k.id}:desktop:${WEEKS[3]}`, subject: "x", title: "doublon", severity: "warning", detail: JSON.stringify({ before: 3, after: 25, weekStart: WEEKS[3] }), firstSeenAt: new Date(`${WEEKS[3]}T08:00:00Z`), lastSeenAt: new Date(), notifiedAt: new Date() },
    });
    await check(site, k.id, "desktop", 4, 26);
    expect(await passe(site, 4, AVEC_TOP10)).toEqual([]);
    expect((await alertes(site)).find((a) => a.title === "doublon")).toMatchObject({ status: "RESOLVED", autoResolved: true, detail: { resolvedCause: "duplicate" } });

    const petite = await rejoue([9, 9, 12, 12], [], AVEC_TOP10);
    expect(petite.messages).toEqual([0, 0, 0, 1]);
    expect(petite.alertes.map((a) => a.kind)).toEqual(["leave_top10"]);
  });

  it("1c. salve de 6 mots-clés : les deux chutes groupées, rien qui les masque", async () => {
    const site = await seedSite(t);
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await keyword(site, `mot ${i}`)).id);
    let messages: string[] = [];
    for (const [w, r] of ([2, 2, null] as R[]).entries()) {
      for (const id of ids) for (const d of ["desktop", "mobile"]) await check(site, id, d, w, r);
      messages = await passe(site, w, AVEC_TOP10);
    }
    expect(messages).toHaveLength(2);
    expect(messages.every((m) => m.includes("Chute groupée de 6 mots-clés"))).toBe(true);
  });

  it("2a. résolue à la main, une seule bonne semaine, puis rechute (3, 25, 25, résolue, 4, 25, 25) : rien ne repart", async () => {
    const { site, k } = await rejoue([3, 3, 25, 25]);
    for (const a of await alertes(site)) await resoudre(a.id, `${WEEKS[3]}T12:00:00Z`);
    for (const [i, r] of ([4, 25, 25] as R[]).entries()) {
      await check(site, k.id, "desktop", 4 + i, r);
      expect(await passe(site, 4 + i)).toEqual([]);
    }
    expect((await alertes(site)).map((a) => a.status)).toEqual(["RESOLVED"]);
  });

  it("2b. une bonne semaine sur trois : toujours la même alerte, un seul message", async () => {
    const { messages, alertes: all } = await rejoue([3, 3, 25, 25, 4, 25, 25, 4, 25, 25]);
    expect(messages).toEqual([0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(all.map((a) => a.status)).toEqual(["OPEN"]);
  });

  it("3a. deux pages lues jusqu'au rang 18, la même semaine ou deux semaines de suite : aucune alerte", async () => {
    expect((await rejoue([5, 5, { lu: 18 }, { lu: 18 }], [5, 5, { lu: 18 }, { lu: 18 }], AVEC_TOP10)).alertes).toEqual([]);
  });

  it("3b. un seul relevé sûr : à surveiller ; le second relevé sûr de suite : critique", async () => {
    const gravites = async (...list: R[]) => (await rejoue([5, 5, ...list])).alertes.map((a) => a.severity);
    expect(await gravites({ lu: 30 }, 60)).toEqual(["warning"]);
    expect(await gravites({ lu: 30 }, 60, 61)).toEqual(["critical"]);
  });

  it("4. cannibalisation : ni site disparu, ni départ plus loin que 30 ; le cas utile reste", async () => {
    const site = await seedSite(t);
    const SEULE: Partial<SiteAlertSettings> = { ...ONLY_DROPS, positionDrop: false, cannibalisation: true };
    const CIBLE = "https://exemple.com/cible";
    const AUTRE = "https://exemple.com/autre";
    const cas: Array<[string, R[]]> = [["disparu", [4, 18, null]], ["crm", [46, 60, 67]], ["courrier", [81, 70, 66]], ["utile", [4, 18, 19]]];
    for (const [q, list] of cas) {
      const k = await keyword(site, q, "/cible");
      for (const [w, r] of list.entries()) await check(site, k.id, "desktop", w, r, w === 0 ? CIBLE : AUTRE);
    }
    await passe(site, 2, SEULE);
    expect((await alertes(site)).map((a) => a.subject)).toEqual(["utile"]);
  });

  it("5a. critique déjà envoyée, ramenée à « à surveiller », puis confirmée : redevient critique sans second message", async () => {
    const site = await seedSite(t);
    const k = await keyword(site, "agence");
    for (const d of ["desktop", "mobile"]) for (const [w, r] of ([5, 5, null] as R[]).entries()) await check(site, k.id, d, w, r);
    const vue = new Date(`${WEEKS[2]}T00:15:00Z`);
    await t.db.prisma.seoAlert.create({
      data: { siteId: site.id, kind: "position_drop", dedupKey: `seo:position_drop:${site.id}:${k.id}:mobile:${WEEKS[2]}`, subject: "agence", title: "ancienne", severity: "critical", detail: JSON.stringify({ before: 5, after: null, weekStart: WEEKS[2] }), firstSeenAt: vue, lastSeenAt: vue, notifiedAt: vue },
    });
    // L'ordinateur n'avait pas d'alerte : la sienne est déjà partie elle aussi.
    await passe(site, 2);
    const mobile = async () => (await alertes(site)).find((a) => a.dedupKey.includes(":mobile:"))!;
    expect(await mobile()).toMatchObject({ severity: "warning", status: "OPEN" });
    await t.db.prisma.seoAlert.deleteMany({ where: { dedupKey: { contains: ":desktop:" } } });
    await t.db.prisma.seoRankCheck.deleteMany({ where: { device: "desktop" } });

    await check(site, k.id, "mobile", 3, null);
    expect(await passe(site, 3)).toEqual([]);
    expect(await mobile()).toMatchObject({ severity: "critical", status: "OPEN", firstSeenAt: vue });
  });

  it("5b. « Apparue » garde la date du premier constat après une aggravation", async () => {
    const { listAlerts } = await import("./queries");
    const { parseAlertListQuery } = await import("./list-query");
    const { site } = await rejoue([3, 3, 25, 25], [3, 3, 25, 25]);
    const liste = (await listAlerts(site.id, parseAlertListQuery(new URLSearchParams()))).alerts;
    expect(liste.map((a) => [a.severity, a.firstSeenAt.slice(0, 10)])).toEqual([["critical", WEEKS[2]], ["critical", WEEKS[2]]]);
  });

  it("6. un seul relevé sur les deux appareils : jamais « confirmée » et « en attente » à la fois, et le message le dit", async () => {
    const site = await seedSite(t);
    const k = await keyword(site, "agence");
    for (const d of ["desktop", "mobile"]) for (const [w, r] of ([1, 1, null] as R[]).entries()) await check(site, k.id, d, w, r);
    const [message] = await passe(site, 2);
    expect(message).toContain("vue sur les deux appareils, mais sur un seul relevé");
    for (const a of await alertes(site)) {
      expect(a.detail.note).toContain("vue sur les deux appareils, mais sur un seul relevé");
      expect(a.detail.note).not.toMatch(/confirmée|\d{4}-\d{2}-\d{2}/);
    }
  });

  it("8. « syndic » mobile : premier pendant des semaines, loin, revenu une fois, puis deux absences de suite", async () => {
    const { alertes: all } = await rejoue([], [1, 2, 1, 2, 1, null, 56, 54, 61, 5, null, null]);
    const syndic = ouvertes(all);
    expect(syndic).toHaveLength(1);
    expect(syndic[0]).toMatchObject({ kind: "position_drop", severity: "critical" });
    // Alerte d'avant close par l'ancienne règle : la seconde absence suffit à la signaler.
    const site = await seedSite(t);
    const k = await keyword(site, "syndic");
    for (const [w, r] of ([1, 2, 1, 2, 1, null, 56, 54, 61, 5, null] as R[]).entries()) await check(site, k.id, "mobile", w, r);
    expect(await passe(site, 10)).toEqual([]);
    await check(site, k.id, "mobile", 11, null);
    expect(await passe(site, 11)).toHaveLength(1);
  });
});

describe("attente du prochain message", () => {
  it("à surveiller : attend le récapitulatif ; l'aggravation critique part le jour même", async () => {
    const site = await seedSite(t);
    const k = await keyword(site, "syndic");
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: site.id, weeklyDigest: true } });
    for (const d of ["desktop", "mobile"]) for (const w of [0, 1]) await check(site, k.id, d, w, 3);
    for (const d of ["desktop", "mobile"]) await check(site, k.id, d, 2, 25);
    expect(await passe(site, 2, ONLY_DROPS, 2)).toEqual([]); // mercredi : elle attend
    expect(await passe(site, 3)).toEqual([]); // pas de récapitulatif dans ce test
    expect(await passe(site, 3, ONLY_DROPS, 2)).toHaveLength(1); // 7 jours plus tard : plus d'attente
    for (const d of ["desktop", "mobile"]) await check(site, k.id, d, 3, 26);
    const urgent = await passe(site, 3, ONLY_DROPS, 3);
    expect(urgent).toHaveLength(1);
    expect(urgent[0]).toContain("s'aggrave et devient critique");
  });

  /** Site avec récapitulatif actif, relevés posés sur les deux appareils, un passage le jour voulu. */
  async function suivi(jours: number = 0) {
    const site = await seedSite(t);
    const k = await keyword(site, "syndic");
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: site.id, weeklyDigest: true } });
    const releve = async (w: number, r: R) => {
      for (const d of ["desktop", "mobile"]) await check(site, k.id, d, w, r);
    };
    for (const w of [0, 1]) await releve(w, 3);
    await releve(2, 12);
    return { site, releve, premier: () => passe(site, 2, ONLY_DROPS, jours) };
  }

  it("retenue parce que revenue à 3, puis rechute à 12 des semaines : un seul message", async () => {
    const { site, releve, premier } = await suivi(2);
    expect(await premier()).toEqual([]); // mercredi : elle attend
    await releve(3, 3);
    expect(await passe(site, 3)).toEqual([]);
    const messages: string[] = [];
    for (const w of [4, 5, 6, 7]) {
      await releve(w, 12);
      messages.push(...(await passe(site, w)), ...(await passe(site, w, ONLY_DROPS, 2)));
    }
    expect(messages).toHaveLength(1);
    expect((await alertes(site)).map((a) => [a.status, a.notifiedAt !== null])).toEqual([["OPEN", true], ["OPEN", true]]);
  });

  it("close avant l'envoi, puis rouverte trois semaines plus tard : un seul message", async () => {
    const { site, releve, premier } = await suivi();
    expect(await premier()).toEqual([]);
    for (const a of await alertes(site)) await t.db.prisma.seoAlert.update({ where: { id: a.id }, data: { status: "RESOLVED", autoResolved: true, resolvedAt: new Date(`${WEEKS[3]}T00:00:00Z`) } });
    for (const w of [3, 4, 5]) await releve(w, 13);
    expect(await passe(site, 5)).toHaveLength(1);
    expect(await passe(site, 5, ONLY_DROPS, 2)).toEqual([]);
  });

  it("moteur arrêté au-delà du 7e jour : un seul message à la reprise", async () => {
    const { site, releve, premier } = await suivi();
    expect(await premier()).toEqual([]);
    for (const w of [3, 4]) await releve(w, 13);
    expect(await passe(site, 4)).toHaveLength(1);
    expect(await passe(site, 4, ONLY_DROPS, 2)).toEqual([]);
  });

  it("annoncée « hors du top 100 », puis 56 : elle se confirme, elle ne s'aggrave pas", async () => {
    const site = await seedSite(t);
    const k = await keyword(site, "syndic");
    const messages: string[] = [];
    for (const [w, r] of ([1, 1, null, 56] as R[]).entries()) {
      for (const d of ["desktop", "mobile"]) await check(site, k.id, d, w, r);
      messages.push(...(await passe(site, w)));
    }
    expect(messages).toHaveLength(2);
    expect(messages[1]).toContain("La baisse de « syndic » se confirme et devient critique : ordinateur 1 → 56, mobile 1 → 56");
  });

  it("disparition durable : 12 puis absent est signalé, 25 puis absent ne l'est pas", async () => {
    expect((await rejoue([15, 12, null, null])).alertes).toHaveLength(1);
    expect((await rejoue([25, 25, null, null])).alertes).toEqual([]);
  });
});

describe("baisse par étapes : 8, 12, puis 40", () => {
  it("sortie du top 10 coupée : la chute est annoncée une fois confirmée, contre le niveau de départ", async () => {
    const { messages, alertes: all } = await rejoue([8, 8, 12, 40, 41, 41]);
    expect(messages).toEqual([0, 0, 0, 0, 1, 0]);
    expect(all).toMatchObject([{ kind: "position_drop", severity: "critical", detail: { before: 8, after: 41 } }]);
  });

  it("sortie du top 10 active : 12 est annoncé, puis la chute à 40 l'est aussi, une fois, et la remplace", async () => {
    const { messages, alertes: all } = await rejoue([8, 8, 12, 12, 40, 41, 41], [], { ...ONLY_DROPS, leaveTop10: true });
    expect(messages).toEqual([0, 0, 0, 1, 0, 1, 0]);
    expect(all.map((a) => [a.kind, a.status, a.severity, a.detail.resolvedCause ?? null])).toEqual([["leave_top10", "RESOLVED", "warning", "duplicate"], ["position_drop", "OPEN", "critical", null]]);
  });
});

describe("liste des alertes : date de dernière constatation", () => {
  it("résolue à la main puis rajeunie par l'ancien défaut : affichée, triée et filtrée à la date de résolution", async () => {
    const { listAlerts } = await import("./queries");
    const { parseAlertListQuery } = await import("./list-query");
    const site = await seedSite(t);
    const mk = (title: string, over: Record<string, unknown>) =>
      t.db.prisma.seoAlert.create({ data: { siteId: site.id, kind: "position_drop", dedupKey: `seo:test:${title}`, subject: title, title, severity: "warning", status: "RESOLVED", firstSeenAt: new Date("2026-12-01T00:00:00Z"), lastSeenAt: new Date("2026-12-28T00:00:00Z"), ...over } });
    await mk("rajeunie", { resolvedAt: new Date("2026-12-23T08:00:00Z") });
    await mk("normale", { resolvedAt: new Date("2026-12-26T08:00:00Z"), lastSeenAt: new Date("2026-12-25T00:00:00Z") });
    const list = async (q: Record<string, string>) => (await listAlerts(site.id, parseAlertListQuery(new URLSearchParams(q)))).alerts;
    expect((await list({})).map((a) => [a.title, a.lastSeenAt.slice(0, 10)])).toEqual([["normale", "2026-12-25"], ["rajeunie", "2026-12-23"]]);
    expect((await list({ from: "2026-12-24" })).map((a) => a.title)).toEqual(["normale"]);
    expect((await list({ to: "2026-12-23" })).map((a) => a.title)).toEqual(["rajeunie"]);
  });
});
