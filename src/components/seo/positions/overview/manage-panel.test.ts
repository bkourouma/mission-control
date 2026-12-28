import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ManagePanel } from "./manage-panel";
import { ProposalsPanel } from "./proposals-panel";
import { RetiredPanel } from "./retired-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./releve-section", () => ({ ReleveSection: () => null }));

const budget = { configured: true, capUsd: 50, spentUsd: 10, remainingUsd: 40, paused: false, trackedAllSites: 100 };


describe("plafond de mots-clés reçu du serveur", () => {
  it("le panneau de gestion affiche le plafond réel (3), pas 500", () => {
    const html = renderToStaticMarkup(createElement(ManagePanel, { siteId: "s1", tracked: 2, maxKeywords: 3, trackedPlaces: [], budget, defaultOpen: false }));
    expect(html).toContain("2 / 3 mots-clés suivis");
    expect(html).not.toContain("500");
  });

  it("plafond atteint : les formulaires ouverts citent la valeur réelle", () => {
    const html = renderToStaticMarkup(createElement(ManagePanel, { siteId: "s1", tracked: 3, maxKeywords: 3, trackedPlaces: [], budget, defaultOpen: true }));
    expect(html).toContain("Le plafond de 3 mots-clés est atteint");
    expect(html).not.toContain("500");
  });

  it("propositions et mots-clés retirés : message de plafond avec la valeur réelle", () => {
    const proposals = renderToStaticMarkup(
      createElement(ProposalsPanel, { siteId: "s1", proposals: [], rejected: [{ id: "k1", query: "écarté" }], tracked: 3, maxKeywords: 3, readOnly: false }),
    );
    expect(proposals).toContain("Le plafond de 3 mots-clés est atteint");
    const retired = renderToStaticMarkup(createElement(RetiredPanel, { siteId: "s1", retired: [{ id: "k2", query: "retiré" }], tracked: 3, maxKeywords: 3, readOnly: false }));
    expect(retired).toContain("Le plafond de 3 mots-clés est atteint");
  });
});

describe("coût annoncé avant l'ajout", () => {
  const open = (over: Partial<typeof budget> = {}, tracked = 2) =>
    renderToStaticMarkup(createElement(ManagePanel, { siteId: "s1", tracked, maxKeywords: 500, trackedPlaces: [], budget: { ...budget, ...over }, defaultOpen: true }));

  it("formulaire d'ajout : premier relevé, coût mensuel et reste du plafond, lié au bouton", () => {
    const html = open();
    expect(html).toContain("L&#x27;ajout de 1 mot-clé lance un premier relevé (ordinateur et mobile)");
    expect(html).toContain("sur le plafond du mois.");
    expect(html).toMatch(/<button type="submit"[^>]*aria-describedby="[^"]+"/);
  });

  it("import Search Console : coût au plus, pour la limite par défaut", () => {
    expect(open()).toContain("L&#x27;ajout de 50 mots-clés au plus lance un premier relevé");
  });

  it("plafond du mois atteint : dit avant de valider", () => {
    expect(open({ spentUsd: 50, remainingUsd: 0, paused: true })).toContain("est atteint : aucun relevé ne sera fait avant le mois prochain.");
  });

  it("DataForSEO non configuré : aucun relevé payant annoncé", () => {
    expect(open({ configured: false })).toContain("Le service de relevé de positions n&#x27;est pas encore relié : l&#x27;ajout ne lance aucun relevé payant pour l&#x27;instant.");
  });
});
