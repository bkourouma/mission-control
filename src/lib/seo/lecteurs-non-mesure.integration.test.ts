import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { creerBaseTest, donneesDe, type BaseTest } from "@/lib/seo/chat/outils/lecture/test-utils";

/**
 * Semaine entièrement non mesurée : deux mots-clés classés 4e et 2e les 05/10 et 12/10, puis pages tronquées au rang 30 le 19/10.
 * Aucun lecteur ne doit afficher des zéros, un « premier relevé » ni les chiffres d'une autre semaine comme s'ils étaient les derniers.
 */
const NOW = new Date("2026-10-20T10:00:00.000Z");
const SITE = "site-1";

let base: BaseTest;

beforeAll(async () => {
  base = await creerBaseTest("lecteurs-non-mesure");
  const db = base.prisma;
  await db.site.create({ data: { id: SITE, name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "CI" } });
  await db.siteCompetitor.create({ data: { siteId: SITE, domain: "concurrent.com" } });
  for (const [query, position] of [["tarifs", 4], ["devis", 2]] as const) {
    const k = await db.seoKeyword.create({ data: { id: `k-${query}`, siteId: SITE, seoSiteId: SITE, siteDomain: "exemple.com", query, status: "TRACKED", locationCode: 2384 } });
    for (const week of ["2026-10-05", "2026-10-12", "2026-10-19"]) {
      const truncated = week === "2026-10-19";
      await db.seoRankCheck.create({
        data: {
          siteId: SITE,
          keywordId: k.id,
          device: "mobile",
          locationCode: 2384,
          languageCode: "fr",
          weekStart: week,
          checkedAt: new Date(`${week}T06:00:00.000Z`),
          position: truncated ? null : position,
          url: truncated ? null : "https://exemple.com/page",
          depthRead: truncated ? 30 : null,
          results: '[[1,"autre.com"]]',
        },
      });
    }
  }
}, 180_000);

afterAll(async () => {
  await base?.fermer();
});

const rankContext = async () => {
  const { loadRankContext } = await import("@/lib/seo/rank-queries");
  return (await loadRankContext(SITE, {}, NOW))!;
};

describe("1. dernière semaine entièrement non mesurée", () => {
  it("tableau de bord : ni zéros ni « premier relevé », le nombre non mesuré", async () => {
    const { loadSiteRankBlocks } = await import("@/lib/seo/rank-queries");
    const { visibilityBlockFromRank } = await import("@/lib/seo/dashboard-logic");
    const block = visibilityBlockFromRank((await loadSiteRankBlocks([SITE], NOW)).get(SITE));
    expect(block).toMatchObject({ state: "NOT_MEASURED", excludedCount: 2, lastCheckAt: "2026-10-19T00:00:00.000Z" });
    expect(block.state === "NOT_MEASURED" && block.sparkline).toHaveLength(2);
  });

  it("Paysage : semaine retirée des courbes, valeurs absentes, résumé qui le dit", async () => {
    const { loadLandscapeView } = await import("@/lib/seo/rank-queries");
    const view = await loadLandscapeView(await rankContext());
    expect(view.visibility.value).toBeNull();
    expect(view.visibility.sparkline).toHaveLength(2);
    expect(view.summary.join(" ")).toContain("2 non mesurés");
    expect(view.summary.join(" ")).not.toContain("pas encore de relevé");
  });

  it("Vue d'ensemble : pas de point à 0 sur la courbe, nombre exclu", async () => {
    const { loadOverviewView } = await import("@/lib/seo/rank-queries");
    const view = await loadOverviewView(await rankContext());
    expect(view.series.map((w) => w.week)).toEqual(["2026-10-05", "2026-10-12"]);
    expect(view.excludedCount).toBe(2);
  });

  it("Concurrents : indicateurs absents, jamais une visibilité à 0", async () => {
    const { loadComparison } = await import("@/lib/seo/competitors-data");
    const report = await loadComparison(SITE, { device: "mobile", weeks: 4 });
    expect(report.rows.map((r) => r.current)).toEqual([null, null]);
    expect(report.series[0].points.at(-1)).toEqual({ week: "2026-10-19", value: null });
  });

  it("rapport : top 3, top 10 et top 100 absents", async () => {
    const { resolveRanksBlock } = await import("@/lib/seo/reports/data/ranks");
    for (const measure of ["top3", "top10", "top100"] as const) {
      const out = await resolveRanksBlock({ id: "x", type: "metric", source: "ranks", measure, period: "report", compare: false }, { siteId: SITE, now: NOW, period: { start: "2026-10-01", end: "2026-10-20" } });
      expect(out).toMatchObject({ value: null });
      expect("note" in out ? out.note : "").toContain("2 non mesurés");
    }
  });
});

describe("2. à 5. chat, trafic, comptages, concurrents", () => {
  it("chat : même semaine que l'écran, puis exclure et compter", async () => {
    const { lireVueEnsembleSite } = await import("@/lib/seo/chat/outils/lecture/sites");
    const out = await donneesDe<{ positions: Record<string, unknown> }>(lireVueEnsembleSite, { siteId: SITE }, base.contexte({ maintenant: () => NOW }));
    expect(out.positions).toMatchObject({ semaineReleve: "2026-10-19", motsClesNonMesures: 2, motsClesClasses: null, top3: null, top10: null, positionMoyenne: null });
  });

  it("trafic estimé absent pour un mot-clé non mesuré", async () => {
    const { loadOverviewView } = await import("@/lib/seo/rank-queries");
    const view = await loadOverviewView(await rankContext());
    expect(view.rows.map((r) => r.estimatedTraffic)).toEqual([null, null]);
  });

  it("comptages : mots-clés mesurés et exclus, au contexte comme à l'écran Pages", async () => {
    const { loadCompetitorsContext, loadComparison } = await import("@/lib/seo/competitors-data");
    expect(await loadCompetitorsContext(SITE, { device: "mobile" })).toMatchObject({ keywordCount: 0, excludedCount: 2 });
    expect(await loadComparison(SITE, { device: "mobile", weeks: 4 })).toMatchObject({ keywordCount: 0, excludedCount: 2 });
    const { loadEstimatedRankDataset } = await import("@/lib/seo/rank-queries");
    const { buildPagesView } = await import("@/lib/seo/rank-metrics");
    const pages = buildPagesView(await loadEstimatedRankDataset(await rankContext(), { readOnly: true }));
    expect(pages).toMatchObject({ targets: [], excludedTargets: 2 });
  });

  it("concurrent non trouvé sur une page tronquée : « non mesuré », pas « absent »", async () => {
    const { loadOverviewView } = await import("@/lib/seo/rank-queries");
    const view = await loadOverviewView(await rankContext());
    expect(view.rows[0].competitorNotes).toEqual({ "concurrent.com": "Non mesuré au-delà du rang 30" });
  });
});

describe("Concurrents : onglets Découverte et Variations", () => {
  it("donnent le nombre de mots-clés non mesurés", async () => {
    const { loadDiscovery, loadVariations } = await import("@/lib/seo/competitors-data");
    expect(await loadDiscovery(SITE, { device: "mobile", windowDays: 7, showGeneric: false })).toMatchObject({ keywordCount: 0, excludedCount: 2 });
    expect(await loadVariations(SITE, { device: "mobile", windowDays: 7, domain: "exemple.com" })).toMatchObject({ comparedKeywords: 0, excludedCount: 2 });
  });
});

describe("restes d'affichage d'une semaine non mesurée", () => {
  it("état des lieux : « non mesuré (2 exclus) », comptes vides et jamais 0", async () => {
    const { generateStatusReport, renderStatusReportMarkdown } = await import("@/lib/seo/autopilote/etat-des-lieux");
    const data = await generateStatusReport(SITE, NOW);
    expect(data.positions).toMatchObject({ tracked: 2, top3: null, top10: null, top100: null, notMeasured: 2 });
    const text = renderStatusReportMarkdown(data).replace(/\s/g, " ");
    expect(text).toContain("3 et 10 premiers : non mesuré (2 exclus)");
    expect(text).not.toContain("0 dans les 3 premiers");
    expect(text).toMatch(/Dans les 100 premiers \| non mesuré \(2 exclus\)/);
  });

  it("Concurrents, comparaison : éléments occupés inconnus et non « 0 »", async () => {
    const { loadComparison } = await import("@/lib/seo/competitors-data");
    const report = await loadComparison(SITE, { device: "mobile", weeks: 4 });
    expect(report.rows.map((r) => r.occupiedFeatures)).toEqual([null, null]);
  });
});
