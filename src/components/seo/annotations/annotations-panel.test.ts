import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CORRELATION_NOTICE, type ChartAnnotationDto } from "@/lib/seo/annotations/types";
import { annotationsToChartMarkers, AnnotationsPanel } from "./index";
import { validateAnnotationForm } from "./annotation-form-dialog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const base: ChartAnnotationDto = { id: "m1", date: "2026-03-13", type: "google_update", label: "Core update de mars", url: "https://exemple.com/annonce", scope: "all", source: "manual", editable: true };
const auto: ChartAnnotationDto = { id: "auto:deploiement:d1", date: "2026-03-14", type: "deploy", label: "Déploiement vérifié (abc1234)", url: null, scope: "site", source: "automatic", editable: false };

describe("AnnotationsPanel", () => {
  it("panneau vide : état vide clair, mention Google, bouton d'ajout", () => {
    const html = renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [] }));
    expect(html).toContain("Aucune annotation sur cette période");
    expect(html).toContain("se saisissent à la main");
    expect(html).toContain("Ajouter une annotation");
  });
  it("mention de corrélation présente, liste vide ou remplie", () => {
    expect(renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [] }))).toContain(CORRELATION_NOTICE);
    expect(renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [base, auto] }))).toContain(CORRELATION_NOTICE);
  });
  it("ne laisse plus entendre que les repères expliquent les variations", () => {
    const empty = renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [] }));
    const filled = renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [base, auto] }));
    for (const html of [empty, filled]) {
      expect(html).not.toContain("qui peuvent expliquer");
      expect(html).not.toContain("faire bouger");
    }
  });
  it("panneau rempli : annotation modifiable avec ses boutons, événement automatique sans bouton", () => {
    const html = renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [base, auto] }));
    expect(html).toContain("Core update de mars");
    expect(html).toContain("Mise à jour Google");
    expect(html).toContain("Tous les sites");
    expect(html).toContain("Modifier l&#x27;annotation « Core update de mars »");
    expect(html).toContain("Supprimer l&#x27;annotation « Core update de mars »");
    expect(html).toContain("ajouté automatiquement");
    expect(html).not.toContain("Modifier l&#x27;annotation « Déploiement");
    expect(html).toContain('rel="noopener noreferrer"');
  });
  it("site archivé : lecture seule", () => {
    const html = renderToStaticMarkup(createElement(AnnotationsPanel, { siteId: "s1", annotations: [base], readOnly: true }));
    expect(html).not.toContain("Ajouter une annotation");
    expect(html).not.toContain("Modifier l&#x27;annotation");
  });
});

describe("annotationsToChartMarkers (export du composant)", () => {
  it("rend les repères préfixés", () => {
    expect(annotationsToChartMarkers([base])).toEqual([{ date: "2026-03-13", label: "Mise à jour Google : Core update de mars" }]);
  });
});

describe("validateAnnotationForm", () => {
  it("signale les saisies invalides", () => {
    expect(validateAnnotationForm({ date: "", label: "x", url: "" })).toBe("Indiquez une date valide.");
    expect(validateAnnotationForm({ date: "2026-03-13", label: "  ", url: "" })).toBe("Le libellé est obligatoire.");
    expect(validateAnnotationForm({ date: "2026-03-13", label: "a".repeat(81), url: "" })).toContain("80");
    expect(validateAnnotationForm({ date: "2026-03-13", label: "ok", url: "ftp://x" })).toContain("http");
    expect(validateAnnotationForm({ date: "2026-03-13", label: "ok", url: "https://x.fr" })).toBeNull();
  });
});
