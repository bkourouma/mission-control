import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { creerBaseTest, donneesDe, type BaseTest } from "@/lib/seo/chat/outils/lecture/test-utils";

/**
 * Lecteurs de `SeoRankCheck` face au statut du relevé : une erreur de mesure n'est ni un relevé frais, ni une sortie du top 100,
 * et un relevé incertain ne fonde jamais une action sur le code. Base SQLite temporaire. Maintenant : mardi 2026-10-20 10 h UTC.
 */

const NOW = new Date("2026-10-20T10:00:00.000Z");
const SITE = "site-1";
const W1 = "2026-10-05";
const W2 = "2026-10-12";
const W3 = "2026-10-19";
const READ = '[[1,"autre.com"]]';

let base: BaseTest;
let db: BaseTest["prisma"];
let seq = 0;

beforeAll(async () => {
  base = await creerBaseTest("lecteurs-statut");
  db = base.prisma;
}, 180_000);

afterAll(async () => {
  await base?.fermer();
});

beforeEach(async () => {
  await db.seoRankCheck.deleteMany();
  await db.seoKeyword.deleteMany();
  await db.serpCheck.deleteMany();
  await db.seoRecommendation.deleteMany();
  await db.dataForSeoSpend.deleteMany();
  await db.site.deleteMany();
  await db.site.create({ data: { id: SITE, name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "CI" } });
});

const mkKeyword = (query: string) =>
  db.seoKeyword.create({ data: { id: `k-${query}`, siteId: SITE, seoSiteId: SITE, siteDomain: "exemple.com", query, status: "TRACKED" } });

interface Over {
  device?: string;
  status?: string;
  confirmStatus?: string;
  depthRead?: number | null;
  checkedAt?: Date;
  url?: string | null;
  results?: string;
  features?: string;
}

const check = (keywordId: string, week: string, position: number | null, over: Over = {}) =>
  db.seoRankCheck.create({
    data: {
      siteId: SITE,
      keywordId,
      device: "mobile",
      locationCode: 2384,
      languageCode: "fr",
      weekStart: week,
      checkedAt: new Date(`${week}T06:00:00.000Z`),
      position,
      url: position === null ? null : "https://exemple.com/page",
      results: READ,
      taskId: `t-${++seq}`,
      ...over,
    },
  });

const ERREUR: Over = { status: "ERREUR", results: "[]" };

async function collect() {
  const { collectePositions } = await import("@/lib/seo/superviseur/collecteurs/positions");
  const site = { id: SITE, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false };
  return (await collectePositions({ site, now: NOW, since: null })).candidates;
}

/** Deux appareils en position 4 la semaine précédente, puis `last` sur les deux. */
async function twoDevices(position: number | null, last: Over) {
  const k = await mkKeyword("tarifs");
  for (const device of ["mobile", "desktop"]) {
    await check(k.id, W2, 4, { device });
    await check(k.id, W3, position, { device, ...last });
  }
}

describe("collecteur « Positions » du superviseur", () => {
  it("ERREUR sur les deux appareils : aucune sortie du top 10", async () => {
    await twoDevices(null, { status: "ERREUR" });
    expect(await collect()).toEqual([]);
  });

  it("SUSPECT en attente depuis moins de 24 h : on attend", async () => {
    await twoDevices(null, { status: "SUSPECT", confirmStatus: "PENDING", checkedAt: new Date("2026-10-20T08:00:00.000Z") });
    expect(await collect()).toEqual([]);
  });

  it("absence lue jusqu'au rang 18 : aucune recommandation", async () => {
    await twoDevices(null, { depthRead: 18 });
    expect(await collect()).toEqual([]);
  });

  it("chute non confirmée avec un rang : jamais une action sur le code", async () => {
    await twoDevices(40, { status: "SUSPECT", confirmStatus: "EXPIRED" });
    const out = await collect();
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "EXTERNAL_MANUAL", priority: "MEDIUM" });
  });
});

describe("déclencheur de relevé hebdomadaire", () => {
  const run = async () => (await import("@/lib/seo/autopilote/declencheurs")).detectSiteEvents(SITE, NOW);
  const weekEvent = async () => (await run()).events.find((e) => e.type === "RANK_WEEK");
  const marker = (tag: string) => db.dataForSeoSpend.create({ data: { service: "serp_pending", taskId: tag, costUsd: 0, createdAt: NOW, month: "2026-10" } });

  it("un marqueur « :cf » ou « :od » de la semaine retient le relevé", async () => {
    const k = await mkKeyword("tarifs");
    await check(k.id, W3, 4);
    await marker(`acc:${k.id}:m:2384:${W3}:cf`);
    expect(await weekEvent()).toBeUndefined();
    await db.dataForSeoSpend.deleteMany();
    await marker(`acc:${k.id}:m:2384:${W3}:od`);
    expect(await weekEvent()).toBeUndefined();
  });

  it("une semaine faite d'erreurs n'est pas un relevé", async () => {
    const k = await mkKeyword("tarifs");
    await check(k.id, W3, null, ERREUR);
    expect(await weekEvent()).toBeUndefined();
  });
});

describe("lecteurs de fraîcheur : un échec n'est pas un relevé", () => {
  /** Rang 5 la semaine 2, échec la semaine 3. */
  async function failedLastWeek() {
    const k = await mkKeyword("tarifs");
    await check(k.id, W2, 5, { features: '["featured_snippet"]' });
    await check(k.id, W3, null, ERREUR);
    return k;
  }

  it("concurrents : la dernière semaine reste la dernière lue", async () => {
    await failedLastWeek();
    const { loadSerpGap } = await import("@/lib/seo/competitors-data");
    const gap = await loadSerpGap(SITE, { competitors: ["autre.com"] });
    expect(gap?.latestWeek).toBe(W2);
  });

  it("liste des mots-clés : rang de la dernière semaine lue", async () => {
    await failedLastWeek();
    const { listSiteKeywords } = await import("@/lib/seo/site-keywords");
    const dto = await listSiteKeywords(SITE);
    expect(dto.keywords[0].lastRank).toMatchObject({ weekStart: W2, mobile: 5 });
  });

  it("outil de vue d'ensemble : semaine et classement du dernier relevé lu", async () => {
    await failedLastWeek();
    const { lireVueEnsembleSite } = await import("@/lib/seo/chat/outils/lecture/sites");
    const out = await donneesDe<{ positions: Record<string, unknown> }>(lireVueEnsembleSite, { siteId: SITE }, base.contexte());
    expect(JSON.stringify(out.positions)).toContain(W2);
    expect(JSON.stringify(out.positions)).not.toContain(W3);
  });

  it("aperçus IA : le relevé en échec n'est pas compté", async () => {
    await failedLastWeek();
    const { getAiOverviews } = await import("@/lib/seo/ai-visibility/ai-overviews");
    const out = await getAiOverviews(SITE, NOW);
    expect(JSON.stringify(out)).not.toContain(W3);
  });

  it("changements de page : une absence non mesurée ne sert pas de référence", async () => {
    const k = await mkKeyword("tarifs");
    await check(k.id, W1, 5, { url: "https://exemple.com/a" });
    await check(k.id, W2, null, { depthRead: 10 });
    await check(k.id, W3, 5, { url: "https://exemple.com/b" });
    const { synchroniserChangementsSerie } = await import("@/lib/seo/ranked-page-change");
    const bilan = await synchroniserChangementsSerie(db, { siteId: SITE, keywordId: k.id, device: "mobile", locationCode: 2384 });
    expect(bilan.crees).toBe(1);
  });
});

describe("vues, blocs et référence de mise en ligne", () => {
  async function truncatedSecond() {
    const a = await mkKeyword("a");
    const b = await mkKeyword("b");
    await check(a.id, W3, 4);
    await check(b.id, W3, null, { depthRead: 18 });
    return { a, b };
  }

  it("bloc du tableau de bord : l'absence non mesurée est exclue et comptée", async () => {
    await truncatedSecond();
    const { loadSiteRankBlocks } = await import("@/lib/seo/rank-queries");
    const block = (await loadSiteRankBlocks([SITE], NOW)).get(SITE);
    expect(block).toMatchObject({ checkedKeywords: 1, unrankedCount: 0, excludedCount: 1 });
  });

  it("écrans Positions : la ligne dit jusqu'où la page a été lue", async () => {
    const { b } = await truncatedSecond();
    const { loadRankContext, loadOverviewView } = await import("@/lib/seo/rank-queries");
    const ctx = await loadRankContext(SITE, {}, NOW);
    const view = await loadOverviewView(ctx!);
    expect(view.rows.find((r) => r.keywordId === b.id)?.positionNote).toBe("Non mesuré au-delà du rang 18");
  });

  it("comparaison des concurrents : exclu de la moyenne, nombre donné", async () => {
    await truncatedSecond();
    const { loadComparison } = await import("@/lib/seo/competitors-data");
    const report = await loadComparison(SITE, { device: "mobile", weeks: 4 });
    expect(report).toMatchObject({ keywordCount: 1, excludedCount: 1 });
  });

  it("référence d'une mise en ligne : jamais un « hors top 100 » non mesuré", async () => {
    const k = await mkKeyword("tarifs");
    await db.seoKeyword.update({ where: { id: k.id }, data: { page: "/page" } });
    await check(k.id, W2, 5);
    await check(k.id, W3, null, { depthRead: 18 });
    const { buildBaseline } = await import("@/lib/seo/releases/baseline");
    const out = await buildBaseline({ siteId: SITE, pages: ["/page"], releasedAt: NOW }, NOW);
    const entry = out?.entries.find((e) => e.device === "mobile");
    expect(entry?.point?.position ?? "aucun").toBe(5);
  });

  it("concurrence d'une page : aucune comparaison depuis un échec", async () => {
    const k = await mkKeyword("tarifs");
    await check(k.id, W2, 5);
    await check(k.id, W3, null, ERREUR);
    const { loadDiagnosticSources } = await import("@/lib/seo/operations/diagnostic-sources");
    const out = await loadDiagnosticSources(SITE, null, NOW);
    expect(JSON.stringify(out)).not.toContain("ownAfter");
  });
});

describe("autres lecteurs : un échec ne remplace pas le dernier relevé lu", () => {
  /** Rang 5 la semaine 2, puis échec la semaine 3 (ligne sans rang, comme l'écrit la collecte). */
  async function failedLastWeek(over: Over = {}) {
    const k = await mkKeyword("tarifs");
    await check(k.id, W2, 5, { features: '["featured_snippet"]', ...over });
    await check(k.id, W3, null, ERREUR);
    return k;
  }

  it("idées de contenu : la position reste celle du dernier relevé lu", async () => {
    await failedLastWeek();
    const { loadTrackedKeywords } = await import("@/lib/seo/actions/generators-content");
    expect((await loadTrackedKeywords(SITE)).keywords[0].position).toBe(5);
  });

  it("idées « éléments de la page de résultats » : inchangées par l'échec", async () => {
    for (const q of ["a", "b", "c", "d"]) {
      const k = await mkKeyword(q);
      await check(k.id, W2, 5, { features: '["featured_snippet"]' });
      await check(k.id, W3, null, ERREUR);
    }
    const { generateSearchIdeas } = await import("@/lib/seo/actions/generators-search");
    expect(JSON.stringify(await generateSearchIdeas(SITE, NOW))).toContain("serp-feature-gap");
  });

  it("dossier d'analyse : la dernière position reste 5", async () => {
    await db.site.update({ where: { id: SITE }, data: { umamiWebsiteId: SITE } });
    await failedLastWeek();
    const { prepareTargets } = await import("@/lib/seo-keywords");
    const out = await prepareTargets(SITE, "exemple.com", NOW.getTime());
    expect(out.tracked[0].googlePosition).toBe(5);
  });

  it("top 10 : la position précédente est celle du dernier relevé lu", async () => {
    const k = await failedLastWeek();
    const { preparerTop10 } = await import("@/lib/seo/serp-historique/enregistrement");
    await db.seoSerpTop10Settings.create({ data: { siteId: SITE, mode: "prioritaires_et_chutes" } });
    const plan = await preparerTop10(db, { cache: new Map(), site: { id: SITE, country: "CI" }, keywordId: k.id, tags: "[]", device: "mobile", locationCode: 2384 });
    expect(plan?.positionAvant).toBe(5);
  });

  it("lecture du top 10 : l'échec n'est pas un relevé", async () => {
    const k = await failedLastWeek();
    const { lireTop10MotCle } = await import("@/lib/seo/serp-historique/lecture");
    const out = await lireTop10MotCle({ siteId: SITE, motCleId: k.id, now: NOW });
    expect(JSON.stringify(out)).not.toContain(`${W3}T`);
  });

  it("outil lire_positions : position du dernier relevé lu, série dite en retard", async () => {
    await failedLastWeek();
    await db.seoRankCheck.updateMany({ where: { status: "ERREUR" }, data: { results: READ } });
    const { lirePositions } = await import("@/lib/seo/chat/outils/lecture/positions");
    const out = await donneesDe(lirePositions, { siteId: SITE, jours: null, statut: null, appareil: null, lieu: null, recherche: null, tri: null, limite: null }, base.contexte({ maintenant: () => NOW }));
    const text = JSON.stringify(out);
    expect(text).toContain('"position":5');
    expect(text).toContain('"enRetard":true');
  });

  it("rapport : le mot-clé non mesuré est annoncé comme exclu", async () => {
    const a = await mkKeyword("a");
    const b = await mkKeyword("b");
    await check(a.id, W3, 4);
    await check(b.id, W3, null, { depthRead: 18 });
    const { resolveRanksBlock } = await import("@/lib/seo/reports/data/ranks");
    const out = await resolveRanksBlock(
      { id: "x", type: "metric", source: "ranks", measure: "avg_position", period: "report", compare: false },
      { siteId: SITE, now: NOW, period: { start: "2026-10-01", end: "2026-10-20" } },
    );
    expect(out).toMatchObject({ value: 4 });
    expect(out.note).toContain("1 non mesuré, exclu du calcul.");
  });
});

describe("un relevé ERREUR plus récent qu'un OK ne change pas le résultat", () => {
  /** Calcule, ajoute une mesure en erreur la semaine suivante, recalcule. */
  async function avantApres<T>(lire: () => Promise<T>): Promise<[T, T]> {
    const k = await mkKeyword("tarifs");
    await check(k.id, W2, 4);
    const avant = await lire();
    await check(k.id, W3, null, ERREUR);
    return [avant, await lire()];
  }

  it("centre de pilotage : date du dernier relevé", async () => {
    const { lireEtatCentre } = await import("@/lib/seo/superviseur/centre/etat");
    const [avant, apres] = await avantApres(async () => (await lireEtatCentre({ siteIds: [SITE], now: NOW })).find((e) => e.actionId === "POSITIONS_RELEVE"));
    expect(avant?.dernierSucces).toBe(`${W2}T06:00:00.000Z`);
    expect(apres).toEqual(avant);
  });

  it("outil du superviseur : lire_centre_pilotage", async () => {
    const { lireCentrePilotage } = await import("@/lib/seo/chat/outils/lecture/superviseur");
    const [avant, apres] = await avantApres(() => donneesDe(lireCentrePilotage, { siteId: SITE }, base.contexte({ maintenant: () => NOW })));
    expect(JSON.stringify(avant)).toContain(W2);
    expect(apres).toEqual(avant);
  });

  it("décision éditoriale", async () => {
    const { getEditorialDecision } = await import("@/lib/seo/operations/editorial");
    const [avant, apres] = await avantApres(() => getEditorialDecision(SITE, "tarifs", NOW));
    expect(avant.source).toBe("POSITIONS");
    expect(apres).toEqual(avant);
  });

  it("preuve d'une recommandation de positions", async () => {
    const { ensureRecommendationEvidence } = await import("@/lib/seo/operations/preuves");
    let n = 0;
    const [avant, apres] = await avantApres(async () => {
      const rec = await db.seoRecommendation.create({ data: { siteId: SITE, fingerprint: `p-${++n}`, title: "Position en baisse : « tarifs »", source: "POSITIONS" } });
      const proof = await ensureRecommendationEvidence(rec.id, NOW);
      return { sourceRef: proof.sourceRef, confidence: proof.confidence, observedAt: proof.observedAt, facts: proof.facts, blockers: proof.blockers };
    });
    expect(avant.facts).toContain(W2);
    expect(apres).toEqual(avant);
  });

  it("état des lieux", async () => {
    const { generateStatusReport } = await import("@/lib/seo/autopilote/etat-des-lieux");
    const [avant, apres] = await avantApres(() => generateStatusReport(SITE, NOW));
    expect(avant.positions).toMatchObject({ tracked: 1, top10: 1 });
    expect(apres).toEqual(avant);
  });
});

describe("vue top 10 : page de résultats tronquée", () => {
  it("le site n'est pas dit non classé au-delà du rang lu", async () => {
    const k = await mkKeyword("tarifs");
    await check(k.id, W3, null, { depthRead: 30 });
    await db.serpCheck.create({ data: { keywordId: k.id, country: "ci", appareil: "mobile", codeLieu: 2384, checkedAt: new Date(`${W3}T06:00:00.000Z`), ownPosition: null, blocs: "[]", results: "[]" } });
    await check(k.id, W3, null, { depthRead: 30, device: "desktop" });

    const { lireTop10MotCle } = await import("@/lib/seo/serp-historique/lecture");
    const lecture = await lireTop10MotCle({ siteId: SITE, motCleId: k.id, now: NOW, prisma: db });
    expect(lecture!.releves.map((r) => r.positionNote)).toEqual(["non mesuré au-delà du rang 30", "non mesuré au-delà du rang 30"]);

    const { lireSerpMotCle } = await import("@/lib/seo/chat/outils/lecture/serp-mot-cle");
    const out = await donneesDe(lireSerpMotCle, { siteId: SITE, motCleId: k.id, texte: null, appareil: null, semaines: null, limite: null, dateAvant: null, dateApres: null }, base.contexte({ maintenant: () => NOW }));
    expect(JSON.stringify(out)).toContain('"positionNote":"non mesuré au-delà du rang 30"');
  });
});
