import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ManagePanel } from "./manage-panel";
import { ProposalsPanel } from "./proposals-panel";
import { RetiredPanel } from "./retired-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("./releve-section", () => ({ ReleveSection: () => null }));


describe("plafond de mots-clés reçu du serveur", () => {
  it("le panneau de gestion affiche le plafond réel (3), pas 500", () => {
    const html = renderToStaticMarkup(createElement(ManagePanel, { siteId: "s1", tracked: 2, maxKeywords: 3, knownQueries: [], defaultOpen: false }));
    expect(html).toContain("2 / 3 mots-clés suivis");
    expect(html).not.toContain("500");
  });

  it("plafond atteint : les formulaires ouverts citent la valeur réelle", () => {
    const html = renderToStaticMarkup(createElement(ManagePanel, { siteId: "s1", tracked: 3, maxKeywords: 3, knownQueries: [], defaultOpen: true }));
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
