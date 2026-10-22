import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { auditExportHref, PrintSummaryLink, ProblemsCsvLink } from "./export-links";

describe("auditExportHref", () => {
  it("ajoute ?audit= seulement si un audit est donné, encodé", () => {
    expect(auditExportHref("/x")).toBe("/x");
    expect(auditExportHref("/x", null)).toBe("/x");
    expect(auditExportHref("/x", "")).toBe("/x");
    expect(auditExportHref("/x", "a1")).toBe("/x?audit=a1");
    expect(auditExportHref("/x", "a&b=1")).toBe("/x?audit=a%26b%3D1");
  });
});

describe("ProblemsCsvLink", () => {
  it("lien de téléchargement vers l'export des problèmes", () => {
    const html = renderToStaticMarkup(createElement(ProblemsCsvLink, { siteId: "s1" }));
    expect(html).toContain('href="/api/seo/s1/audit/export/problemes"');
    expect(html).toContain("download");
    expect(html).toContain("Exporter les problèmes (CSV)");
    expect(html).toContain("<svg");
    expect(html).toContain("pointer-coarse:h-10");
  });
  it("avec un audit précis", () => {
    const html = renderToStaticMarkup(createElement(ProblemsCsvLink, { siteId: "s1", auditId: "a9" }));
    expect(html).toContain('href="/api/seo/s1/audit/export/problemes?audit=a9"');
  });
});

describe("PrintSummaryLink", () => {
  it("lien vers la synthèse, nouvel onglet sécurisé", () => {
    const html = renderToStaticMarkup(createElement(PrintSummaryLink, { siteId: "s1" }));
    expect(html).toContain('href="/seo/s1/audit/synthese"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Synthèse imprimable (PDF)");
  });
  it("avec un audit précis", () => {
    const html = renderToStaticMarkup(createElement(PrintSummaryLink, { siteId: "s1", auditId: "a9" }));
    expect(html).toContain('href="/seo/s1/audit/synthese?audit=a9"');
  });
});
