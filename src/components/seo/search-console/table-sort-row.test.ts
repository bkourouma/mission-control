import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TableSortRow, readSortChoices, type HeaderCell } from "./table-sort-row";

function th(label: string, sort: string | null, { button = true, width = 80 } = {}): HeaderCell {
  return { textContent: label, offsetWidth: width, getAttribute: () => sort, querySelector: () => (button ? {} : null) };
}

describe("rangée « Trier par »", () => {
  it("reprend les colonnes triables avec leur rang et le sens en cours", () => {
    const choices = readSortChoices([th("Page", "none"), th("Requêtes", null, { button: false }), th("Clics", "descending"), th("CTR", "ascending")]);
    expect(choices).toEqual([
      { index: 0, label: "Page", direction: null },
      { index: 2, label: "Clics", direction: "desc" },
      { index: 3, label: "CTR", direction: "asc" },
    ]);
  });

  it("ignore les colonnes masquées (téléphone)", () => {
    expect(readSortChoices([th("Position", "none", { width: 0 })])).toEqual([]);
  });

  it("n'ajoute rien tant que le tableau n'est pas mesuré", () => {
    const h = renderToStaticMarkup(createElement(TableSortRow, null, "tableau"));
    expect(h).not.toContain("Trier par");
    expect(h).toContain("tableau");
  });
});
