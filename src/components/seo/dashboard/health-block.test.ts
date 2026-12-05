import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { overviewLinks } from "@/lib/seo/dashboard-overview";
import type { HealthBlock as HealthBlockData, ProjectCard as ProjectCardData } from "@/lib/seo/dashboard-types";
import { HealthBlock, bandLabelWithWarnings, healthCountsLine, healthNotes, optimizationLabel } from "./health-block";
import { OverviewHealth } from "./overview-health";
import { ProjectCard } from "./project-card";

const HREF = "/seo/s1/audit";
type Ok = Extract<HealthBlockData, { state: "OK" }>;
const ok = (over: Partial<Ok> = {}): Ok => ({
  state: "OK",
  score: 82,
  band: "bon",
  previousScore: 76,
  change: 6,
  optimizationScore: null,
  errors: 4,
  warnings: 12,
  notices: 1,
  pagesCrawled: 120,
  finishedAt: "2026-10-12T08:00:00.000Z",
  running: false,
  ...over,
});
const rendre = (block: HealthBlockData) => renderToStaticMarkup(createElement(HealthBlock, { block, href: HREF }));

describe("HealthBlock", () => {
  it("OK : score, tranche, variation en points, compteurs, pages et date", () => {
    const html = rendre(ok());
    expect(html).toContain("82");
    expect(html).toContain("Bon");
    expect(html).toContain("+6 pts");
    expect(html).toContain("vs audit précédent");
    expect(html).toContain("4 erreurs · 12 avertissements · 1 remarque");
    expect(html).toContain("120 pages explorées");
    expect(html).toContain("audit du 12 oct.");
  });
  it("accords au singulier", () => {
    expect(healthCountsLine(ok({ errors: 1, warnings: 0, notices: 2 }))).toBe("1 erreur · 0 avertissement · 2 remarques");
    expect(healthNotes(ok({ pagesCrawled: 1 }))).toBe("1 page explorée · audit du 12 oct.");
  });
  it("OK sans score : un tiret et l'explication, jamais 0, aucune tranche", () => {
    const html = rendre(ok({ score: null, band: null, change: null, previousScore: null, pagesCrawled: 0 }));
    expect(html).toContain("—");
    expect(html).toContain("Aucune page n&#x27;a pu être explorée");
    expect(html).not.toContain("/ 100");
    for (const label of ["Faible", "Moyen", "Bon", "Excellent"]) expect(html).not.toContain(label);
  });
  it("OK sans variation : pas de pastille de variation", () => {
    expect(rendre(ok({ change: null, previousScore: null }))).not.toContain("vs audit précédent");
  });
  it("OK avec un nouvel audit en cours : le score reste et la mention s'ajoute", () => {
    const html = rendre(ok({ running: true }));
    expect(html).toContain("82");
    expect(html).toContain("Un nouvel audit est en cours…");
  });
  it("OK avec échec récent après le dernier succès : conserve le score et affiche l'avertissement", () => {
    const html = rendre(ok({ recentFailureMessage: "Délai de connexion dépassé" }));
    expect(html).toContain("82");
    expect(html).toContain("Bon");
    expect(html).toContain("Dernière tentative en échec : Délai de connexion dépassé");
  });
  it("OK avec échec ancien suivi d'un succès : affiche le score sans avertissement d'échec", () => {
    const html = rendre(ok({ recentFailureMessage: null }));
    expect(html).toContain("82");
    expect(html).not.toContain("Dernière tentative en échec");
  });
  it("NO_AUDIT : invitation et lien vers l'onglet Audit", () => {
    const html = rendre({ state: "NO_AUDIT" });
    expect(html).toContain("Aucun audit pour l&#x27;instant. Lancez-en un depuis l&#x27;onglet Audit.");
    expect(html).toContain(`href="${HREF}"`);
  });
  it("RUNNING : « Audit en cours… »", () => {
    const html = rendre({ state: "RUNNING", queued: false });
    expect(html).toContain("Audit en cours…");
    expect(html).toContain(`href="${HREF}"`);
    expect(rendre({ state: "RUNNING", queued: true })).toContain("file d&#x27;attente");
  });
  it("FAILED : message sobre, lien, aucun bouton", () => {
    const html = rendre({ state: "FAILED", message: "Le site n'a pas répondu." });
    expect(html).toContain("Dernier audit en échec");
    expect(html).toContain("Le site n&#x27;a pas répondu.");
    expect(html).toContain(`href="${HREF}"`);
    expect(html).not.toContain("<button");
  });
  it("sans `href`, aucun lien", () => {
    expect(renderToStaticMarkup(createElement(HealthBlock, { block: { state: "NO_AUDIT" } }))).not.toContain("<a");
  });
  it("aucun état n'affiche « Bientôt »", () => {
    const states: HealthBlockData[] = [{ state: "NO_AUDIT" }, { state: "RUNNING", queued: true }, { state: "FAILED", message: "x" }, ok()];
    for (const block of states) expect(rendre(block)).not.toContain("Bientôt");
  });
});

const card = (health: HealthBlockData): ProjectCardData => ({
  id: "s1",
  name: "Site",
  domain: "site.com",
  folderId: null,
  archived: false,
  hasGsc: false,
  hasUmami: false,
  health,
  traffic: { state: "NO_PROPERTY" },
  visibility: { state: "NO_KEYWORDS" },
  speed: { state: "NO_DATA" },
  openAlerts: 0,
});

describe("ProjectCard : bloc Santé du site", () => {
  it("le libellé est un lien vers l'onglet Audit et le bloc affiche le score", () => {
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: card(ok()) }));
    expect(html).toMatch(/<a[^>]*href="\/seo\/s1\/audit"[^>]*>Santé du site<\/a>/);
    expect(html).toContain("4 erreurs");
  });
  it("aucun « Bientôt » dans la carte, ni pour la santé ni pour la vitesse", () => {
    for (const health of [{ state: "NO_AUDIT" }, ok()] as HealthBlockData[]) {
      const html = renderToStaticMarkup(createElement(ProjectCard, { card: card(health) }));
      expect(html).not.toContain("Bientôt");
      expect(html).not.toContain("Audit à venir");
    }
  });
});

describe("bandLabelWithWarnings", () => {
  it("avertissements présents : le nombre à traiter suit le libellé de tranche", () => {
    expect(bandLabelWithWarnings("Excellent", 237)).toBe("Excellent · 237 avertissements à traiter");
  });
  it("un seul avertissement : singulier", () => {
    expect(bandLabelWithWarnings("Bon", 1)).toBe("Bon · 1 avertissement à traiter");
  });
  it("zéro avertissement : libellé inchangé", () => {
    expect(bandLabelWithWarnings("Excellent", 0)).toBe("Excellent");
  });
});

describe("optimizationLabel", () => {
  it("score absent (audit antérieur) : rien à afficher", () => {
    expect(optimizationLabel(null)).toBeNull();
  });
  it("score présent : « Optimisation : 58 / 100 »", () => {
    expect(optimizationLabel(58)).toBe("Optimisation : 58 / 100");
  });
});

describe("HealthBlock : score d'optimisation et avertissements", () => {
  it("optimizationScore null : aucun texte d'optimisation", () => {
    expect(rendre(ok({ optimizationScore: null }))).not.toContain("Optimisation");
  });
  it("optimizationScore 58 : « Optimisation : 58 / 100 » à côté du score de santé", () => {
    const html = rendre(ok({ score: 82, optimizationScore: 58 }));
    expect(html).toContain("Optimisation : 58 / 100");
    expect(html).toContain("82");
  });
  it("237 avertissements : le libellé de tranche indique le nombre à traiter, le score ne change pas", () => {
    const html = rendre(ok({ score: 100, band: "excellent", warnings: 237 }));
    expect(html).toContain("Excellent · 237 avertissements à traiter");
    expect(html).toContain(">100<");
  });
  it("0 avertissement : le libellé reste « Excellent »", () => {
    const html = rendre(ok({ score: 100, band: "excellent", warnings: 0 }));
    expect(html).toContain("Excellent");
    expect(html).not.toContain("à traiter");
  });
  it("vue d'ensemble : même libellé avec avertissements et score d'optimisation", () => {
    const html = renderToStaticMarkup(createElement(OverviewHealth, { block: ok({ score: 100, band: "excellent", warnings: 237, optimizationScore: 58 }), links: overviewLinks("s1") }));
    expect(html).toContain("Excellent · 237 avertissements à traiter");
    expect(html).toContain("Optimisation : 58 / 100");
  });
  it("vue d'ensemble sans score d'optimisation : aucun texte d'optimisation", () => {
    const html = renderToStaticMarkup(createElement(OverviewHealth, { block: ok({ optimizationScore: null }), links: overviewLinks("s1") }));
    expect(html).not.toContain("Optimisation");
  });
});

describe("OverviewHealth", () => {
  const links = overviewLinks("s1");
  const rendrePanneau = (block: HealthBlockData | null) => renderToStaticMarkup(createElement(OverviewHealth, { block, links }));

  it("titre, lien « Voir l'audit » et quatre indicateurs", () => {
    const html = rendrePanneau(ok());
    expect(html).toContain("Santé du site");
    expect(html).toMatch(/<a[^>]*href="\/seo\/s1\/audit"[^>]*>Voir l&#x27;audit<\/a>/);
    for (const label of ["Score de santé", "Erreurs", "Avertissements", "Remarques"]) expect(html).toContain(label);
    expect(html).toContain("Bon");
    expect(html).not.toContain("Bientôt");
  });
  it("score absent : tiret et explication", () => {
    const html = rendrePanneau(ok({ score: null, band: null, change: null }));
    expect(html).toContain("—");
    expect(html).toContain("Aucune page n&#x27;a pu être explorée");
  });
  it("sans audit réussi : bloc compact ; lecture impossible : message", () => {
    expect(rendrePanneau({ state: "NO_AUDIT" })).toContain("Aucun audit pour l&#x27;instant");
    expect(rendrePanneau({ state: "RUNNING", queued: false })).toContain("Audit en cours…");
    expect(rendrePanneau(null)).toContain("n&#x27;a pas pu être lu");
  });
});
