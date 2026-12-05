import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseUrlLines, RegenerateKeyConfirm } from "./indexnow-panel";

describe("parseUrlLines", () => {
  it("une adresse par ligne, lignes vides et espaces ignorés", () => {
    expect(parseUrlLines(" https://a.com/x \r\n\n  \nhttps://a.com/y")).toEqual(["https://a.com/x", "https://a.com/y"]);
    expect(parseUrlLines("")).toEqual([]);
  });
});

describe("RegenerateKeyConfirm", () => {
  it("prévient que l'ancien fichier de clé ne sera plus valable et propose de confirmer ou d'annuler", () => {
    const h = renderToStaticMarkup(createElement(RegenerateKeyConfirm, { busy: false, onConfirm: () => {}, onCancel: () => {} })).replace(/&#x27;/g, "'");
    expect(h).toContain("Régénérer la clé ?");
    expect(h).toContain("L'ancien fichier de clé publié sur votre site ne sera plus valable : il faudra publier le nouveau.");
    expect(h).toContain("Oui, régénérer");
    expect(h).toContain("Annuler");
  });
});
