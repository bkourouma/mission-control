import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoBilan } from "./what-worked-logic";
import { WhatWorked, WhatWorkedView } from "./what-worked";

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/&#x27;/g, "'");

describe("WhatWorked", () => {
  it("premier rendu : titre, phrase de prudence, chargement annoncé", () => {
    const h = norm(renderToStaticMarkup(createElement(WhatWorked, { siteId: "s1" })));
    expect(h).toContain("Ce qui a marché");
    expect(h).toContain("ne prouvent pas à elles seules");
    expect(h).toContain('role="status"');
    expect(h).toContain('aria-busy="true"');
  });
  it("démonstration : synthèse, verdicts en texte, tableaux accessibles", () => {
    const h = norm(renderToStaticMarkup(createElement(WhatWorked, { siteId: "s1", demo: true })));
    for (const t of ["Effet positif probable", "Neutre", "Effet négatif probable", "Trop tôt pour le dire", "Correction du site", "Brouillon WordPress"]) expect(h).toContain(t);
    expect(h).toContain("<caption");
    expect(h).toContain('scope="col"');
    expect(h).toContain("Autres pages du site (série témoin)");
    expect(h).toContain("160 → 214");
  });
  it("vue : synthèse puis liste des actions", () => {
    expect(norm(renderToStaticMarkup(createElement(WhatWorkedView, { bilan: demoBilan() })))).toContain("Synthèse par type d'action");
  });
  it("hiérarchie des titres : sous-titres un niveau sous le titre, quel que soit le niveau de départ", () => {
    const niveaux = (h: string) => [...h.matchAll(/<h([1-6])[ >]/g)].map((m) => Number(m[1]));
    const sous = norm(renderToStaticMarkup(createElement(WhatWorked, { siteId: "s1", demo: true })));
    expect(niveaux(sous)[0]).toBe(2);
    expect(niveaux(sous).slice(1)).toContain(3);
    expect(niveaux(sous)).not.toContain(1);
    const h3 = norm(renderToStaticMarkup(createElement(WhatWorked, { siteId: "s1", demo: true, headingLevel: 3 })));
    const n = niveaux(h3);
    expect(n[0]).toBe(3);
    expect(n.slice(1).every((x) => x >= 4)).toBe(true); // aucun sous-titre au niveau du titre
    expect(n).toContain(5); // titres des actions
  });
});
