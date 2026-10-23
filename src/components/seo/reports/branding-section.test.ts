import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BrandingState } from "./api-types";
import { createDemoBrandingApi } from "./branding-demo";
import { BrandingForm, BrandingSection } from "./branding-section";

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;|&#39;/g, "'");
const initial: BrandingState = {
  branding: { name: "Alliance", primaryColor: "#1d4ed8", accentColor: "#f59e0b", hasLogo: true, logoMime: "image/png", updatedAt: null },
  logoSrc: "data:image/png;base64,iVBORw0KGgoAAAAN",
};

describe("BrandingSection", () => {
  it("premier rendu : chargement accessible", () => {
    const h = norm(renderToStaticMarkup(createElement(BrandingSection, { api: createDemoBrandingApi() })));
    expect(h).toContain('role="status"');
    expect(h).toContain("Chargement");
  });
});

describe("BrandingForm", () => {
  const h = norm(renderToStaticMarkup(createElement(BrandingForm, { api: createDemoBrandingApi(), initial })));
  it("libellés, aide et accessibilité", () => {
    for (const t of ["Couleur principale", "Couleur d'accent", "300 Ko", "Téléverser un logo", "Retirer le logo", "Enregistrer", "Aperçu du logo"]) {
      expect(h).toContain(t);
    }
    expect(h).toContain('accept="image/png,image/jpeg,image/svg+xml"');
    expect(h).toContain('type="color"');
    expect(h).toContain("disabled");
    expect(h).toContain("<label");
  });
});

describe("page des paramètres", () => {
  it("contient l'ancre « structure » après IA et avant Dossier", () => {
    const src = readFileSync("src/app/seo/[siteId]/parametres/page.tsx", "utf8");
    expect(src).toContain('id="structure"');
    expect(src.indexOf('{ id: "structure"')).toBeGreaterThan(src.indexOf('{ id: "ia"'));
    expect(src.indexOf('{ id: "structure"')).toBeLessThan(src.indexOf('{ id: "dossier"'));
  });
});
