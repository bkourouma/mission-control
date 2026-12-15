import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReleveTop10 } from "@/lib/seo/serp-historique/types";
import { comparerTop10, resumerComparaison } from "@/lib/seo/serp-historique/comparaison";

vi.mock("./top10-api", () => ({
  fetchTop10: vi.fn(() => new Promise(() => undefined)),
  requestTop10Releve: vi.fn(),
  saveReglageTop10: vi.fn(),
  top10ErrorMessage: (e: unknown) => String(e),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

import { Top10Panel } from "./top10-panel";
import { Top10ReleveNow } from "./top10-releve-now";
import { Top10Reglage } from "./top10-reglage";
import { Chargement, ComparaisonVue, Erreur, MentionReduit, TableauTop10, Vide, LigneBlocs } from "./top10-views";

const releve = (o: Partial<ReleveTop10> = {}): ReleveTop10 => ({
  date: "2026-11-19T10:00:00.000Z",
  appareil: "desktop",
  codeLieu: 2384,
  positionSite: 2,
  urlSite: null,
  detail: "complet",
  top10: [
    { position: 1, domaine: "rival.ci", url: "https://rival.ci/a", titre: "Titre rival", extrait: "Extrait", rangAbsolu: 1 },
    { position: 2, domaine: "alliance.ci", url: "https://alliance.ci/", titre: "Notre page", extrait: null, rangAbsolu: 2 },
    { position: 3, domaine: "neutre.ci", url: "javascript:alert(1)", titre: "<img src=x onerror=alert(1)>", extrait: "<script>x</script>", rangAbsolu: 3 },
  ],
  blocs: [{ type: "ai_overview", rang: 0, domaines: [] }],
  ...o,
});

describe("tableau", () => {
  const html = renderToStaticMarkup(createElement(TableauTop10, { releve: releve(), domainesSite: ["alliance.ci"], concurrents: ["rival.ci"], titre: "Top 10 test" }));
  it("a une légende masquée et des en-têtes de colonne", () => {
    expect(html).toContain('<caption class="sr-only">Top 10 test</caption>');
    expect(html).toContain('scope="col"');
    expect(html).toContain("Bloc de la page de résultats");
  });
  it("met en évidence notre site et le concurrent avec une pastille de texte", () => {
    expect(html).toContain("Votre site");
    expect(html).toContain("Concurrent");
    expect((html.match(/Votre site/g) ?? []).length).toBe(1);
  });
  it("lien sûr, sinon texte ; rel renforcé", () => {
    expect(html).toContain('href="https://rival.ci/a"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).not.toContain("javascript:");
  });
  it("n'interprète pas le HTML tiers", () => {
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("états", () => {
  it("chargement annoncé", () => {
    const html = renderToStaticMarkup(createElement(Chargement));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });
  it("erreur avec bouton Réessayer", () => {
    const html = renderToStaticMarkup(createElement(Erreur, { message: "Boum", onRetry: () => undefined }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Boum");
    expect(html).toContain("Réessayer");
  });
  it("vide et réduit", () => {
    expect(renderToStaticMarkup(createElement(Vide, { message: "Aucun relevé du top 10 pour ce mot-clé" }))).toContain("Aucun relevé");
    expect(renderToStaticMarkup(createElement(MentionReduit))).toContain("Relevé réduit");
  });
  it("blocs de la page", () => {
    expect(renderToStaticMarkup(createElement(LigneBlocs, { blocs: [{ type: "images", rang: 2, domaines: [] }] }))).toContain("Images (rang 2)");
  });
});

describe("comparaison", () => {
  it("affiche entrées, sorties et blocs avec la phrase de résumé", () => {
    const avant = releve({ blocs: [] });
    const apres = releve({
      top10: [{ position: 1, domaine: "nouveau.ci", url: "https://nouveau.ci/", titre: "Nouveau", extrait: null, rangAbsolu: 1 }],
      blocs: [{ type: "images", rang: 2, domaines: [] }],
    });
    const c = comparerTop10(avant, apres);
    const html = renderToStaticMarkup(createElement(ComparaisonVue, { comparaison: c, phrase: resumerComparaison(c) }));
    expect(html).toContain("Entrées (1)");
    expect(html).toContain("Sorties (3)");
    expect(html).toContain("Blocs nouveaux");
    expect(html).toContain(resumerComparaison(c));
  });
});

describe("composants avec état (rendu initial)", () => {
  it("le panneau montre le chargement, l'appareil et pas encore de réglage", () => {
    const html = renderToStaticMarkup(createElement(Top10Panel, { siteId: "s1", keywordId: "k1", readOnly: false }));
    expect(html).toContain("Chargement du top 10");
    expect(html).toContain("Ordinateur");
    expect(html).toContain("Mobile");
    expect(html).toContain("Relever le top 10 maintenant");
    expect(html).not.toContain("Enregistrement du top 10");
  });
  it("le bouton de relevé est désactivé pour un site archivé", () => {
    const html = renderToStaticMarkup(createElement(Top10ReleveNow, { siteId: "s1", keywordId: "k1", readOnly: true, onLaunched: () => undefined }));
    expect(html).toMatch(/<button[^>]*disabled[^>]*>/);
    expect(html).toContain("archivé");
  });
  it("le réglage : trois choix, un seul coché, archivé = seul « Désactivé » actif", () => {
    const html = renderToStaticMarkup(createElement(Top10Reglage, { siteId: "s1", mode: "tous", readOnly: true }));
    expect(html).toContain("Enregistrement du top 10");
    expect(html).toContain("Tous les relevés");
    expect(html).toContain("Désactivé");
    expect((html.match(/type="radio"/g) ?? []).length).toBe(3);
    expect((html.match(/checked=""/g) ?? []).length).toBe(1);
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
    expect(html).toContain("ne coûte rien de plus");
  });
});
