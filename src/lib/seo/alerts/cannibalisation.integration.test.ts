import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import type { AlertCandidate, EvalInput, OpenAlertRef } from "./eval-types";
import { cannibalisationKey, DEFAULT_SITE_ALERT_SETTINGS, type SiteAlertSettings } from "./types";

/** Alerte « cannibalisation possible » de bout en bout (chargeur, évaluateur, enregistrement), contre une SQLite temporaire. */

let t: TestDb;
let ev: typeof import("./rank-eval");
let loader: typeof import("./cannibalisation-data");
let store: typeof import("./store");
const LOC = 2384;
const CIBLE = "https://exemple.com/casques";
const AUTRE = "https://exemple.com/blog/choisir-casque";
const W = { a: "2026-11-23", b: "2026-11-30", c: "2026-12-07", d: "2026-12-14", e: "2026-12-21", f: "2026-12-28" };
const NOW = new Date("2026-12-15T08:00:00Z");

beforeAll(async () => {
  t = await openTestDb("mc-alerts-cannibalisation-");
  ev = await import("./rank-eval");
  loader = await import("./cannibalisation-data");
  store = await import("./store");
}, 60_000);
afterAll(async () => {
  await t?.close();
});
beforeEach(async () => {
  const p = t.db.prisma;
  await p.seoAlert.deleteMany();
  await p.rankedPageChange.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

let seq = 0;
async function keyword(siteId: string, query: string, over: Record<string, unknown> = {}) {
  seq++;
  return t.db.prisma.seoKeyword.create({ data: { siteId: `umami-c${seq}`, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", locationCode: LOC, page: CIBLE, ...over } });
}
async function check(siteId: string, keywordId: string, weekStart: string, position: number | null, url: string | null, over: Record<string, unknown> = {}) {
  return t.db.prisma.seoRankCheck.create({
    data: { siteId, keywordId, device: "mobile", locationCode: LOC, languageCode: "fr", weekStart, position, url, ...(position === null ? { results: JSON.stringify([[1, "autre.com"]]) } : {}), ...over },
  });
}
async function change(siteId: string, keywordId: string, date: string, over: Record<string, unknown> = {}) {
  return t.db.prisma.rankedPageChange.create({
    data: { siteId, motCleId: keywordId, appareil: "mobile", codeLieu: LOC, date, pageAvant: CIBLE, pageApres: AUTRE, positionAvant: 4, positionApres: 16, ...over },
  });
}
const settings = (over: Partial<SiteAlertSettings> = {}): SiteAlertSettings => ({ ...DEFAULT_SITE_ALERT_SETTINGS, ...over });
const input = (site: { id: string; name: string; domain: string }, over: Partial<EvalInput> = {}): EvalInput => ({
  site: { id: site.id, name: site.name, domain: site.domain },
  settings: settings(),
  rules: [],
  openAlerts: [],
  now: NOW,
  ...over,
});
const cannibal = (r: { candidates: AlertCandidate[] }) => r.candidates.filter((c) => c.kind === "cannibalisation");

/** Scénario type : cible à la position 4 en W.a, page remplacée en W.b (16), puis 18 en W.c. */
async function scenario(siteId: string, query = "casque velo ville", over: Record<string, unknown> = {}) {
  const k = await keyword(siteId, query, over);
  await check(siteId, k.id, W.a, 4, CIBLE);
  await check(siteId, k.id, W.b, 16, AUTRE);
  await check(siteId, k.id, W.c, 18, AUTRE);
  await change(siteId, k.id, W.b);
  return k;
}

describe("chargeur de la cannibalisation", () => {
  it("charge tous les mots-clés suivis avec page cible et relevés valides (même sans RankedPageChange), exclut sans page / non suivis / ERREUR", async () => {
    const site = await seedSite(t);
    const ok = await scenario(site.id);
    const sansPage = await keyword(site.id, "sans page", { page: null });
    await check(site.id, sansPage.id, W.b, 16, AUTRE);
    await change(site.id, sansPage.id, W.b);
    const pageVide = await keyword(site.id, "page vide", { page: "  " });
    await change(site.id, pageVide.id, W.b);
    const nonSuivi = await keyword(site.id, "pas suivi", { status: "PROPOSED" });
    await change(site.id, nonSuivi.id, W.b);
    const sansChangement = await keyword(site.id, "sans changement");
    await check(site.id, sansChangement.id, W.b, 16, AUTRE, {
      ownUrls: JSON.stringify([
        [16, AUTRE],
        [28, CIBLE],
      ]),
    });
    // Relevé ERREUR et SUSPECT/PENDING doivent être écartés.
    await check(site.id, sansChangement.id, W.c, null, null, { status: "ERREUR", confirmStatus: "EXPIRED" });

    const series = await loader.loadCannibalisationSeries(site.id);
    expect(series.map((s) => s.keywordId).sort()).toEqual([ok.id, sansChangement.id].sort());
    const sOk = series.find((s) => s.keywordId === ok.id)!;
    expect(sOk).toMatchObject({ query: "casque velo ville", device: "mobile", targetPage: CIBLE });
    expect(sOk.releves.map((r) => r.weekStart).sort()).toEqual([W.a, W.b, W.c]);
    expect(sOk.changements).toEqual([{ date: W.b, pageAvant: CIBLE, pageApres: AUTRE, positionAvant: 4, positionApres: 16 }]);
    const sSans = series.find((s) => s.keywordId === sansChangement.id)!;
    expect(sSans.releves).toHaveLength(1);
    expect(sSans.releves[0]!.ownUrls).toEqual([
      [16, AUTRE],
      [28, CIBLE],
    ]);
  });

  it("isolation par site : les changements et relevés d'un autre site ne sont jamais lus", async () => {
    const a = await seedSite(t, { name: "A", domain: "a.com", scopeValue: "a.com" });
    const b = await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    await scenario(b.id);
    expect(await loader.loadCannibalisationSeries(a.id)).toEqual([]);
    await scenario(a.id, "autre mot");
    const seriesA = await loader.loadCannibalisationSeries(a.id);
    expect(seriesA.map((s) => s.query)).toEqual(["autre mot"]);
    const resultat = await ev.evaluateRankAlerts(input(a));
    expect(cannibal(resultat).map((c) => c.subject)).toEqual(["autre mot"]);
  });

  it("lieu : celui du mot-clé ; un changement enregistré à un autre lieu est ignoré", async () => {
    const site = await seedSite(t);
    const k = await scenario(site.id);
    await t.db.prisma.rankedPageChange.create({
      data: { siteId: site.id, motCleId: k.id, appareil: "mobile", codeLieu: 9999, date: W.c, pageAvant: CIBLE, pageApres: AUTRE, positionAvant: 1, positionApres: 50 },
    });
    const series = await loader.loadCannibalisationSeries(site.id);
    expect(series).toHaveLength(1);
    expect(series[0]!.changements.map((c) => c.date)).toEqual([W.b]);
  });
});

describe("evaluateRankAlerts : cannibalisation", () => {
  it("alerte au second relevé après le changement, détail et clé attendus", async () => {
    const site = await seedSite(t);
    const k = await scenario(site.id);
    const r = await ev.evaluateRankAlerts(input(site));
    const [c] = cannibal(r);
    expect(cannibal(r)).toHaveLength(1);
    expect(c!.dedupKey).toBe(cannibalisationKey({ siteId: site.id, keywordId: k.id, changeDate: W.b }));
    expect(c!.severity).toBe("warning");
    expect(c!.title).toContain("Cannibalisation possible");
    expect(c!.detail).toMatchObject({ before: 4, after: 18, device: "mobile" });
    expect(String(c!.detail.note)).toContain("Hypothèse à vérifier");
  });

  it("un seul relevé après le changement : pas d'alerte ; seuil cannibalisationPlaces gouverne page_changed vs wrong_target_persistent", async () => {
    const site = await seedSite(t);
    const k = await keyword(site.id, "un seul");
    await check(site.id, k.id, W.a, 4, CIBLE);
    await check(site.id, k.id, W.b, 16, AUTRE);
    await change(site.id, k.id, W.b);
    expect(cannibal(await ev.evaluateRankAlerts(input(site)))).toHaveLength(0);
    await check(site.id, k.id, W.c, 18, AUTRE);
    const withDefault = cannibal(await ev.evaluateRankAlerts(input(site)));
    expect(withDefault).toHaveLength(1);
    expect(withDefault[0]!.detail.reason).toBe("page_changed");
    // Avec seuil 20 (perte 14 <= 20), la mauvaise page persistante sur 2 relevés OK reste signalée en wrong_target_persistent.
    const withHighThreshold = cannibal(await ev.evaluateRankAlerts(input(site, { settings: settings({ cannibalisationPlaces: 20 }) })));
    expect(withHighThreshold).toHaveLength(1);
    expect(withHighThreshold[0]!.detail.reason).toBe("wrong_target_persistent");
  });

  it("PR-3 SQLite : mauvaise page cible constante (scénario Immotopia), départ puis null, et co-classement intra-SERP ownUrls", async () => {
    const site = await seedSite(t);
    // 1. Scénario Immotopia : jamais classé sur la page cible, 0 RankedPageChange, 2 relevés OK sur la mauvaise page.
    const immo = await keyword(site.id, "gestion locative cote d'ivoire", { page: "/gestion-locative-cote-divoire" });
    await check(site.id, immo.id, W.b, 6, "https://immotopia.com/logiciel-immobilier-cote-divoire");
    await check(site.id, immo.id, W.c, 7, "https://immotopia.com/logiciel-immobilier-cote-divoire");

    // 2. Départ de la cible puis null : ne s'annule plus à tort -> alerte page_changed (jamais critique).
    const lost = await keyword(site.id, "logiciel agence", { page: CIBLE });
    await check(site.id, lost.id, W.a, 4, CIBLE);
    await check(site.id, lost.id, W.b, 18, AUTRE);
    await check(site.id, lost.id, W.c, null, null);
    await change(site.id, lost.id, W.b);

    // 3. Double classement intra-SERP via ownUrls sur 2 relevés OK consécutifs.
    const multi = await keyword(site.id, "logiciel syndic", { page: "/cible" });
    const own = JSON.stringify([
      [3, "/generique"],
      [12, "/cible"],
    ]);
    await check(site.id, multi.id, W.b, 3, "https://exemple.com/generique", { ownUrls: own });
    await check(site.id, multi.id, W.c, 3, "https://exemple.com/generique", { ownUrls: own });

    const out = cannibal(await ev.evaluateRankAlerts(input(site)));
    expect(out).toHaveLength(3);
    const cImmo = out.find((c) => c.subject === "gestion locative cote d'ivoire")!;
    expect(cImmo.detail).toMatchObject({
      reason: "wrong_target_persistent",
      targetPage: "/gestion-locative-cote-divoire",
      url: "https://immotopia.com/logiciel-immobilier-cote-divoire",
      previousUrl: "https://immotopia.com/logiciel-immobilier-cote-divoire",
      device: "mobile",
      weekStart: W.c,
    });
    const cLost = out.find((c) => c.subject === "logiciel agence")!;
    expect(cLost.severity).toBe("warning");
    expect(cLost.detail).toMatchObject({ reason: "page_changed", before: 4, after: null, url: AUTRE });
    const cMulti = out.find((c) => c.subject === "logiciel syndic")!;
    expect(cMulti.detail.reason).toBe("intra_serp_co_ranking");
    expect(cMulti.detail.items).toEqual([
      { label: "/generique", after: 3 },
      { label: "/cible", after: 12 },
    ]);
  });

  it("interrupteur coupé ou site coupé : aucun candidat, aucune clé gardée", async () => {
    const site = await seedSite(t);
    const k = await scenario(site.id);
    const open: OpenAlertRef = {
      dedupKey: cannibalisationKey({ siteId: site.id, keywordId: k.id, changeDate: W.b }),
      kind: "cannibalisation",
      subject: "casque velo ville",
      detail: { before: 4, after: 18 },
      ruleId: null,
    };
    const coupe = await ev.evaluateRankAlerts(input(site, { settings: settings({ cannibalisation: false }), openAlerts: [open] }));
    expect(cannibal(coupe)).toHaveLength(0);
    expect(coupe.keepKeys).not.toContain(open.dedupKey);
    const siteCoupe = await ev.evaluateRankAlerts(input(site, { settings: settings({ enabled: false }), openAlerts: [open] }));
    expect(siteCoupe).toEqual({ candidates: [], keepKeys: [] });
  });

  it("alerte ouverte non recréée : gardée si le mot-clé attend son relevé de la semaine, résolue sinon", async () => {
    const site = await seedSite(t);
    // Le mot-clé n'a que le premier relevé après le changement ; un autre mot-clé a déjà son relevé de W.c (semaine courante).
    const k = await keyword(site.id, "casque velo ville");
    await check(site.id, k.id, W.a, 4, CIBLE);
    await check(site.id, k.id, W.b, 16, AUTRE);
    await change(site.id, k.id, W.b);
    const autre = await keyword(site.id, "autre", { page: null });
    await check(site.id, autre.id, W.c, 3, "https://exemple.com/x");
    const open: OpenAlertRef = {
      dedupKey: cannibalisationKey({ siteId: site.id, keywordId: k.id, changeDate: W.b }),
      kind: "cannibalisation",
      subject: "casque velo ville",
      detail: { before: 4, after: 18 },
      ruleId: null,
    };
    // Relevé de W.c manquant pour le mot-clé : il est « en attente », l'alerte reste ouverte (aucun candidat pour l'instant).
    const attente = await ev.evaluateRankAlerts(input(site, { openAlerts: [open] }));
    expect(cannibal(attente)).toHaveLength(0);
    expect(attente.keepKeys).toContain(open.dedupKey);

    // Relevé de W.c arrivé et rétabli (1er relevé OK sur cible) : hystérésis maintient l'alerte ouverte.
    await check(site.id, k.id, W.c, 4, CIBLE);
    const unRetour = await ev.evaluateRankAlerts(input(site, { openAlerts: [open] }));
    expect(cannibal(unRetour)).toHaveLength(0);
    expect(unRetour.keepKeys).toContain(open.dedupKey);

    // 2e relevé OK consécutif sur la cible (W.d) : plus de candidat, plus de clé gardée -> résolue.
    await check(site.id, k.id, W.d, 4, CIBLE);
    await check(site.id, autre.id, W.d, 3, "https://exemple.com/x");
    const retabli = await ev.evaluateRankAlerts(input(site, { openAlerts: [open] }));
    expect(cannibal(retabli)).toHaveLength(0);
    expect(retabli.keepKeys).not.toContain(open.dedupKey);
  });
});

describe("enregistrement : création, mise à jour sans doublon, résolution", () => {
  const KINDS = ["position_drop", "position_drop_batch", "leave_top10", "competitor_ahead", "cannibalisation", "custom", "digest"] as const;
  async function passe(site: { id: string; name: string; domain: string }, over: Partial<EvalInput> = {}, at = NOW) {
    const openAlerts = await store.loadOpenAlerts(site.id, KINDS);
    const r = await ev.evaluateRankAlerts(input(site, { openAlerts, now: at, settings: settings({ positionDrop: false, leaveTop10: false, weeklyDigest: false }), ...over }));
    const summary = await store.reconcileAlerts({ siteId: site.id, kinds: KINDS, candidates: r.candidates, keepKeys: r.keepKeys, now: at });
    return { r, summary };
  }
  const rows = (siteId: string) => t.db.prisma.seoAlert.findMany({ where: { siteId, kind: "cannibalisation" } });

  it("crée, met à jour sans dupliquer (même clé), maintient sur 1 retour puis résout sur 2 relevés OK revenus sur la cible", async () => {
    const site = await seedSite(t);
    const k = await scenario(site.id);

    const un = await passe(site);
    expect(un.summary.created).toBe(1);
    const [creee] = await rows(site.id);
    expect(creee).toMatchObject({ status: "OPEN", severity: "warning", subject: "casque velo ville" });
    expect(JSON.parse(creee!.detail)).toMatchObject({ before: 4, after: 18 });

    // La situation dure : un relevé de plus, même clé, mise à jour.
    await check(site.id, k.id, W.d, 25, AUTRE);
    const deux = await passe(site, {}, new Date("2026-12-22T08:00:00Z"));
    expect(deux.summary).toMatchObject({ created: 0, updated: 1 });
    const apres = await rows(site.id);
    expect(apres).toHaveLength(1);
    expect(apres[0]!.dedupKey).toBe(creee!.dedupKey);
    expect(JSON.parse(apres[0]!.detail)).toMatchObject({ after: 25 });

    // 1er relevé OK revenu sur la cible (W.e) : hystérésis maintient l'alerte ouverte.
    await check(site.id, k.id, W.e, 5, CIBLE);
    const trois = await passe(site, {}, new Date("2026-12-29T08:00:00Z"));
    expect(trois.summary.resolved).toBe(0);
    expect(await rows(site.id)).toMatchObject([{ status: "OPEN" }]);

    // 2e relevé OK consécutif revenu sur la cible (W.f) : l'alerte se résout automatiquement.
    await check(site.id, k.id, W.f, 4, CIBLE);
    const quatre = await passe(site, {}, new Date("2027-01-05T08:00:00Z"));
    expect(quatre.summary.resolved).toBe(1);
    expect(await rows(site.id)).toMatchObject([{ status: "RESOLVED", autoResolved: true }]);
  });

  it("interrupteur coupé : l'alerte ouverte est résolue ; isolation : l'autre site n'est pas touché", async () => {
    const a = await seedSite(t, { name: "A", domain: "a.com", scopeValue: "a.com" });
    const b = await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    await scenario(a.id);
    await scenario(b.id);
    await passe(a);
    await passe(b);
    expect(await rows(a.id)).toHaveLength(1);
    expect(await rows(b.id)).toHaveLength(1);

    const coupe = await passe(a, { settings: settings({ cannibalisation: false }) });
    expect(coupe.summary.resolved).toBe(1);
    expect((await rows(a.id))[0]!.status).toBe("RESOLVED");
    expect((await rows(b.id))[0]!.status).toBe("OPEN");
  });
});
