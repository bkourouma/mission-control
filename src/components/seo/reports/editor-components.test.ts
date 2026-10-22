import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BLOCK_TYPES, type SeoReportDto } from "@/lib/seo/reports/types";
import type { ReportsCrudApi, ReportsPreviewApi } from "./api-types";
import { defaultBlock } from "./editor-logic";
import { BlockConfig } from "./block-config";
import { ReportEditor } from "./report-editor";
import { ReportPreviewPanel } from "./report-preview-panel";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const report: SeoReportDto = {
  id: "r1",
  siteId: "s1",
  name: "Rapport test",
  template: "custom",
  blocks: [defaultBlock("metric", "b-aaaa"), { type: "heading", id: "b-bbbb", text: "Un titre", level: 2 }, { type: "text", id: "b-cccc", text: "Du texte" }],
  schedule: "none",
  recipients: [],
  senderAccountId: null,
  autoSend: true,
  periodPreset: "last_month",
  nextDueAt: null,
  createdAt: "2026-09-01T00:00:00.000Z",
  updatedAt: "2026-09-01T00:00:00.000Z",
};
const crud = {} as ReportsCrudApi;
const preview = { getPreview: async () => ({ html: "" }) } as ReportsPreviewApi;
const tag = (h: string, label: string) => new RegExp(`<button[^>]*aria-label="${label}[^"]*"[^>]*>`).exec(h)?.[0] ?? "";

describe("ReportEditor", () => {
  const h = html(createElement(ReportEditor, { report, api: crud }));
  it("liste les blocs avec type et résumé", () => {
    expect(h).toContain("Nombre");
    expect(h).toContain("Clics");
    expect(h).toContain("Un titre");
    expect(h).toContain("Du texte");
  });
  it("boutons accessibles, bornes désactivées", () => {
    expect(h).toContain("Monter le bloc 2, Titre : Un titre");
    expect(h).toContain("Descendre le bloc 2, Titre : Un titre");
    expect(h).toContain("Supprimer le bloc 1, Nombre : Clics");
    expect(h).toContain("Modifier le bloc 1");
    expect(tag(h, "Monter le bloc 1,")).toContain('disabled=""');
    expect(tag(h, "Descendre le bloc 3,")).toContain('disabled=""');
    expect(tag(h, "Monter le bloc 2,")).not.toContain('disabled=""');
    expect(tag(h, "Descendre le bloc 1,")).not.toContain('disabled=""');
  });
  it("ajout des 8 types et bouton Enregistrer désactivé au départ", () => {
    for (const t of ["Nombre", "Tableau", "Courbe", "Barres", "Anneau", "Titre", "Texte", "Image"]) expect(h).toContain(`>${t}</option>`);
    expect(h).toContain("Ajouter un bloc");
    expect(/<button[^>]*disabled=""[^>]*>Enregistrer<\/button>/.test(h)).toBe(true);
    expect(h).toContain("Aucune modification à enregistrer.");
    expect(h).toContain('role="status"');
  });
});

describe("BlockConfig", () => {
  it.each(BLOCK_TYPES)("rend le formulaire du type %s avec des champs étiquetés", (type) => {
    const block = defaultBlock(type, "b-x");
    const out = html(createElement(BlockConfig, { block, blocks: [block], onChange: () => {} }));
    expect(out).toContain("<label");
    expect(out).toContain("for=");
  });
  it("libellés français des blocs de données, d'image et de texte", () => {
    const m = html(createElement(BlockConfig, { block: defaultBlock("table", "t"), blocks: [], onChange: () => {} }));
    for (const s of ["Source de données", "Search Console", "Période du bloc", "Mesures (1 à 4)", "Dimension", "Trier sur", "Nombre de lignes (1 à 50)"]) expect(m).toContain(s);
    const i = html(createElement(BlockConfig, { block: defaultBlock("image", "i"), blocks: [], onChange: () => {} }));
    expect(i).toContain("Logo de la structure");
    expect(i).toContain("Texte alternatif (obligatoire)");
    const t = html(createElement(BlockConfig, { block: defaultBlock("text", "x"), blocks: [], onChange: () => {} }));
    expect(t).toContain("/ 5 000 caractères");
  });
  it("le bloc barres n'offre pas la dimension « Jour »", () => {
    const b = html(createElement(BlockConfig, { block: defaultBlock("bar", "b"), blocks: [], onChange: () => {} }));
    expect(b).not.toContain(">Jour</option>");
    expect(b).toContain(">Requête</option>");
  });
});

describe("ReportPreviewPanel", () => {
  const h = html(createElement(ReportPreviewPanel, { report, api: preview }));
  it("période, bouton et mention du rapport enregistré", () => {
    expect(h).toContain("Mois écoulé");
    expect(h).toContain("28 derniers jours");
    expect(h).toContain("Afficher l&#x27;aperçu");
    expect(h).toContain("rapport enregistré");
    expect(h).not.toContain("<iframe");
  });
});
