/**
 * Cohérence entre outils et avec l'ÉCRAN : sur une même base, `lire_vue_ensemble_site`, `lire_search_console` et `lire_recommandations`
 * donnent les mêmes chiffres, égaux à ceux des fonctions de l'écran (lectures seules appelées sur la même base : `getGscOverview`,
 * `resolveMixedSourcePeriod`, `stageTotals`). Une divergence ici = l'IA annoncerait des chiffres contradictoires.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stageTotals } from "@/components/seo/superviseur/logic";
import { resolveMixedSourcePeriod } from "@/lib/seo/data-end";
import { GSC_LAG_DAYS, todayIso } from "@/lib/seo/period";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";
import { lireSearchConsole } from "./search-console";
import { lireVueEnsembleSite } from "./sites";
import { lireRecommandations } from "./superviseur";
import { creerBaseTest, donneesDe, jourIlYa, MAINTENANT, type BaseTest } from "./test-utils";

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let base: BaseTest;
let siteId: string;

const STATUTS: Array<[RecommendationStatus, number]> = [
  ["PROPOSED", 3],
  ["APPROVED", 1],
  ["IN_PROGRESS", 1],
  ["VERIFYING", 1],
  ["READY_TO_MERGE", 2],
  ["MERGED", 2],
  ["DONE", 1],
  ["FAILED", 2],
  ["DISMISSED", 1],
  ["RESOLVED", 1],
];

beforeAll(async () => {
  base = await creerBaseTest("coherence");
  const p = base.prisma;
  const site = await p.site.create({ data: { name: "Coherence", domain: "coherence.test", scopeValue: "coherence.test", gscProperty: "sc-domain:coherence.test" } });
  siteId = site.id;
  // Search Console : 70 jours, dernier jour importé = fin théorique - 1 (retard normal de Google).
  for (let i = 3; i < 75; i++) {
    const clicks = 5 + (i % 7);
    await p.gscDay.create({ data: { siteId, date: jourIlYa(i), device: "ALL", clicks, impressions: 100 + i, ctr: clicks / (100 + i), position: 6 + (i % 5) } });
  }
  let n = 0;
  for (const [status, nombre] of STATUTS) {
    for (let k = 0; k < nombre; k++) {
      n += 1;
      await p.seoRecommendation.create({ data: { siteId, source: "AUDIT", fingerprint: `coh-${n}`, title: `Reco ${n}`, status, kind: "CODE" } });
    }
  }
}, 120_000);

afterAll(async () => {
  await base?.fermer();
});

describe("cohérence : Search Console", () => {
  it("la vue d'ensemble, lire_search_console et l'écran donnent les mêmes clics, impressions et dates", async () => {
    const ctx = base.contexte();
    const vue = await donneesDe<Obj>(lireVueEnsembleSite, { siteId }, ctx);
    const gsc = await donneesDe<Obj>(lireSearchConsole, { siteId, jours: null, dimension: "resume", limite: null }, ctx);

    // Mêmes chiffres et mêmes dates entre les deux outils.
    expect(vue.searchConsole.clics).toBe(gsc.totaux.clics);
    expect(vue.searchConsole.impressions).toBe(gsc.totaux.impressions);
    expect(vue.searchConsole.clicsPrecedents).toBe(gsc.totauxPrecedents.clics);
    expect(vue.searchConsole.impressionsPrecedentes).toBe(gsc.totauxPrecedents.impressions);
    expect(vue.searchConsole.periode).toMatchObject({ du: gsc.periode.du, au: gsc.periode.au });
    expect(vue.searchConsole.periodePrecedente).toMatchObject({ du: gsc.periodePrecedente.du, au: gsc.periodePrecedente.au });

    // Égaux à l'écran (mêmes fonctions de période et de lecture, appelées sur la même base).
    const bornes = await base.prisma.gscDay.aggregate({ where: { siteId, device: "ALL" }, _min: { date: true }, _max: { date: true } });
    const { period } = resolveMixedSourcePeriod({
      key: "28d",
      compare: true,
      today: todayIso(MAINTENANT, "America/Los_Angeles"),
      lagDays: GSC_LAG_DAYS,
      earliest: bornes._min.date ?? undefined,
      latest: bornes._max.date,
    });
    expect(gsc.periode.du).toBe(period.current.from);
    expect(gsc.periode.au).toBe(period.current.to);
    expect(gsc.periodePrecedente.du).toBe(period.previous!.from);
    expect(gsc.periodePrecedente.au).toBe(period.previous!.to);
    // Import dynamique : `gsc-queries` charge `@/lib/db`, qui doit viser la base de test (DATABASE_URL posé par `creerBaseTest`).
    const { getGscOverview } = await import("@/lib/seo/gsc-queries");
    const ecran = await getGscOverview(siteId, period);
    expect(gsc.totaux.clics).toBe(ecran.totals.clicks.current);
    expect(gsc.totaux.impressions).toBe(ecran.totals.impressions.current);
    expect(gsc.totauxPrecedents.clics).toBe(ecran.totals.clicks.previous);
    expect(gsc.totauxPrecedents.impressions).toBe(ecran.totals.impressions.previous);
    expect(gsc.totaux.clics).toBeGreaterThan(0);
  });
});

describe("cohérence : recommandations", () => {
  it("la vue d'ensemble, lire_recommandations et l'écran comptent les mêmes étapes", async () => {
    const ctx = base.contexte();
    const vue = await donneesDe<Obj>(lireVueEnsembleSite, { siteId }, ctx);
    const liste = await donneesDe<Obj>(lireRecommandations, { siteId, statut: null, etape: null, genre: null, source: null, jours: null, limite: null }, ctx);

    const parStatut = Object.fromEntries(STATUTS) as Partial<Record<RecommendationStatus, number>>;
    const attendu = stageTotals(parStatut); // fonction de l'écran
    const etapes = ["decide", "running", "ready", "done", "closed"] as const;
    for (const id of etapes) {
      expect(vue.recommandationsOuvertes.parEtape[id].nombre, `vue d'ensemble, étape ${id}`).toBe(attendu[id]);
      expect(liste.comptes.parEtape.find((e: Obj) => e.id === id)?.nombre ?? liste.comptes.parEtape[id]?.nombre, `liste, étape ${id}`).toBe(attendu[id]);
    }
    const ouvertes = attendu.decide + attendu.running + attendu.ready;
    expect(vue.recommandationsOuvertes.total).toBe(ouvertes);
    expect(liste.comptes.ouvertes).toBe(ouvertes);
    expect(ouvertes).toBe(3 + 3 + 2);
  });
});
