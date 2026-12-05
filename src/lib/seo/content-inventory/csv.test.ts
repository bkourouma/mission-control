import { describe, expect, it } from "vitest";
import { inventoryCsv, inventoryCsvFilename } from "./csv";
import type { InventoryRow } from "./types";

const full: InventoryRow = {
  key: "e.com/a", url: "https://e.com/a", path: "/a",
  audit: { url: "https://e.com/a", title: "=HYPERLINK(\"x\")", wordCount: 800, depth: 2, inlinks: 4, statusCode: 200, indexable: true },
  gsc: { clicks28: 3, impressions28: 40, position28: 7.26, clicks90: 12, impressions90: 150, position90: 8.04, previousClicks90: 16, trend: -0.25, declining: true },
  ga4: { sessions90: 30, conversions90: 2 },
  signals: { strikingQueries: [], cannibalQueries: [], preferredFor: [] },
  status: "a-rafraichir", reasons: ["Clics en baisse de 25 %; à revoir.", "Autre."],
};
const bare: InventoryRow = { ...full, key: "e.com/b", url: "https://e.com/b", audit: null, gsc: null, ga4: null, status: "non-evalue", reasons: [] };

describe("inventoryCsv", () => {
  const lines = inventoryCsv([full, bare]).split("\r\n");
  it("en-têtes français", () => {
    expect(lines[0]).toBe(
      "Adresse;Statut;Raison;Titre;Mots;Profondeur;Liens entrants;Code HTTP;Indexable;Clics 28 j;Impressions 28 j;Position 28 j;Clics 90 j;Impressions 90 j;Position 90 j;Tendance des clics (%);Sessions organiques 90 j;Conversions 90 j",
    );
  });
  it("valeurs, virgule décimale, échappement et neutralisation des formules", () => {
    expect(lines[1]).toBe(
      "https://e.com/a;À rafraîchir;\"Clics en baisse de 25 %; à revoir. Autre.\";\"'=HYPERLINK(\"\"x\"\")\";800;2;4;200;Oui;3;40;7,3;12;150;8;-25;30;2",
    );
  });
  it("cellules vides quand une source manque", () => {
    expect(lines[2]).toBe("https://e.com/b;Non évalué;;;;;;;;;;;;;;;;");
    expect(lines.at(-1)).toBe("");
  });
});

describe("inventoryCsvFilename", () => {
  it("nom sûr daté", () => {
    expect(inventoryCsvFilename("Café-Exemple.com", new Date("2026-12-05T10:00:00Z"))).toBe("contenus-cafe-exemple-com-2026-12-05.csv");
    expect(inventoryCsvFilename("", new Date("2026-12-05T10:00:00Z"))).toBe("contenus-site-2026-12-05.csv");
  });
});
