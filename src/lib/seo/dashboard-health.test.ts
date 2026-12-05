import { describe, expect, it } from "vitest";
import { HEALTH_FAILED_FALLBACK, buildHealthBlock, type HealthAuditRow } from "@/lib/seo/dashboard-logic";

const audit = (over: Partial<HealthAuditRow> = {}): HealthAuditRow => ({
  finishedAt: new Date("2026-10-12T08:00:00Z"),
  healthScore: 82.5,
  optimizationScore: null,
  errorCount: 4,
  warningCount: 12,
  noticeCount: 30,
  pagesCrawled: 120,
  ...over,
});

describe("buildHealthBlock", () => {
  it("aucun audit : NO_AUDIT", () => {
    expect(buildHealthBlock({ successes: [], running: false, failedMessage: null })).toEqual({ state: "NO_AUDIT" });
  });

  it("un seul audit réussi : score, tranche, compteurs, pas de variation", () => {
    expect(buildHealthBlock({ successes: [audit()], running: false, failedMessage: null })).toEqual({
      state: "OK",
      score: 82.5,
      band: "bon",
      previousScore: null,
      change: null,
      optimizationScore: null,
      errors: 4,
      warnings: 12,
      notices: 30,
      pagesCrawled: 120,
      finishedAt: "2026-10-12T08:00:00.000Z",
      running: false,
      recentFailureMessage: null,
    });
  });

  it("score d'optimisation recopié (58) ; absent reste null ; hors bornes ramené dans 0-100", () => {
    expect(buildHealthBlock({ successes: [audit({ optimizationScore: 58 })], running: false, failedMessage: null })).toMatchObject({ state: "OK", optimizationScore: 58 });
    expect(buildHealthBlock({ successes: [audit({ optimizationScore: null })], running: false, failedMessage: null })).toMatchObject({ state: "OK", optimizationScore: null });
    expect(buildHealthBlock({ successes: [audit({ optimizationScore: 130 })], running: false, failedMessage: null })).toMatchObject({ optimizationScore: 100 });
  });

  it("le score d'optimisation est celui du dernier audit réussi, sans toucher au score de santé", () => {
    const b = buildHealthBlock({ successes: [audit({ healthScore: 90, optimizationScore: 40 }), audit({ healthScore: 70, optimizationScore: 80 })], running: false, failedMessage: null });
    expect(b).toMatchObject({ state: "OK", score: 90, optimizationScore: 40, previousScore: 70 });
  });

  it("deux audits : variation en points arrondie à une décimale (négative possible) ; seuls les deux premiers comptent", () => {
    const up = buildHealthBlock({ successes: [audit({ healthScore: 91 }), audit({ healthScore: 80.35 }), audit({ healthScore: 10 })], running: false, failedMessage: null });
    expect(up).toMatchObject({ state: "OK", score: 91, band: "excellent", previousScore: 80.35, change: 10.7 });
    const down = buildHealthBlock({ successes: [audit({ healthScore: 60 }), audit({ healthScore: 65 })], running: false, failedMessage: null });
    expect(down).toMatchObject({ band: "moyen", change: -5 });
  });

  it("score absent : jamais 0, ni tranche, ni variation", () => {
    const b = buildHealthBlock({ successes: [audit({ healthScore: null, pagesCrawled: 0 }), audit({ healthScore: 70 })], running: false, failedMessage: null });
    expect(b).toMatchObject({ state: "OK", score: null, band: null, change: null, previousScore: 70, pagesCrawled: 0 });
    const prevNull = buildHealthBlock({ successes: [audit({ healthScore: 70 }), audit({ healthScore: null })], running: false, failedMessage: null });
    expect(prevNull).toMatchObject({ score: 70, previousScore: null, change: null });
  });

  it("score hors bornes ou non fini : ramené dans 0-100 ou ignoré", () => {
    expect(buildHealthBlock({ successes: [audit({ healthScore: 140 })], running: false, failedMessage: null })).toMatchObject({ score: 100, band: "excellent" });
    expect(buildHealthBlock({ successes: [audit({ healthScore: Number.NaN })], running: false, failedMessage: null })).toMatchObject({ score: null, band: null });
  });

  it("audit purgé : le score et les compteurs restent affichés (ils ne dépendent pas des détails)", () => {
    expect(buildHealthBlock({ successes: [audit({ healthScore: 55 })], running: false, failedMessage: null })).toMatchObject({ state: "OK", score: 55, errors: 4 });
  });

  it("date en texte ISO acceptée", () => {
    expect(buildHealthBlock({ successes: [audit({ finishedAt: "2026-10-01T00:00:00.000Z" })], running: false, failedMessage: null })).toMatchObject({
      finishedAt: "2026-10-01T00:00:00.000Z",
    });
  });

  it("audit en cours sans audit réussi : RUNNING (en file ou démarré)", () => {
    expect(buildHealthBlock({ successes: [], running: true, queued: true, failedMessage: null })).toEqual({ state: "RUNNING", queued: true });
    expect(buildHealthBlock({ successes: [], running: true, failedMessage: "x" })).toEqual({ state: "RUNNING", queued: false });
  });

  it("audit en cours avec un audit réussi : le score reste, `running` est vrai", () => {
    expect(buildHealthBlock({ successes: [audit()], running: true, failedMessage: null })).toMatchObject({ state: "OK", running: true });
  });

  it("dernier audit en échec sans audit réussi : FAILED avec son message, ou le texte par défaut", () => {
    expect(buildHealthBlock({ successes: [], running: false, failedMessage: "Le site n'a pas répondu." })).toEqual({ state: "FAILED", message: "Le site n'a pas répondu." });
    expect(buildHealthBlock({ successes: [], running: false, failedMessage: "  " })).toEqual({ state: "FAILED", message: HEALTH_FAILED_FALLBACK });
  });

  it("un échec n'efface pas le dernier score réussi", () => {
    expect(buildHealthBlock({ successes: [audit()], running: false, failedMessage: "Échec." })).toMatchObject({ state: "OK" });
  });

  it("ancien succès avec échec plus récent : conserve le score mais signale l'échec récent", () => {
    const b = buildHealthBlock({ successes: [audit()], running: false, failedMessage: "Délai de connexion dépassé" });
    expect(b).toMatchObject({
      state: "OK",
      score: 82.5,
      recentFailureMessage: "Délai de connexion dépassé",
    });
  });
});
