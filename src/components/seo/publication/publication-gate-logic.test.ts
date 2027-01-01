import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BlockerItem, PublicationBlockersReport } from "@/lib/seo/publication/types";
import { PublicationGateBanner } from "./publication-gate-banner";
import {
  blockerSourceLabel,
  buildPublicationGateView,
  extractPublicationGateReport,
  RESOLVED_BY_PR_LABEL,
} from "./publication-gate-logic";

const html = (report: PublicationBlockersReport | null | undefined, compact = false) =>
  renderToStaticMarkup(createElement(PublicationGateBanner, { report, compact }))
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/&#x27;/g, "'");

const item = (over: Partial<BlockerItem> = {}): BlockerItem => ({
  source: "audit_issue",
  severity: "error",
  code: "canonical-to-noindex",
  message: "Canoniques vers une page en noindex",
  pageUrl: "https://exemple.test/tarifs",
  ...over,
});

describe("publication-gate-logic", () => {
  it("traduit chaque source de constat en français", () => {
    expect(blockerSourceLabel("audit_issue")).toBe("Audit technique");
    expect(blockerSourceLabel("structured_issue")).toBe("Données structurées");
    expect(blockerSourceLabel("seo_alert")).toBe("Alerte critique ouverte");
    expect(blockerSourceLabel("preflight")).toBe("Contrôle avant mise en ligne");
  });

  it("renvoie tone=none pour null ou rapport vide", () => {
    expect(buildPublicationGateView(null).tone).toBe("none");
    expect(
      buildPublicationGateView({ blocked: false, blockers: [], warnings: [], resolvedByPr: [] }).tone,
    ).toBe("none");
    expect(html({ blocked: false, blockers: [], warnings: [], resolvedByPr: [] })).toBe("");
  });

  it("bloque (rouge, role=alert) dès qu'un problème bloquant est ouvert", () => {
    const report: PublicationBlockersReport = {
      blocked: true,
      blockers: [
        item({ source: "audit_issue", message: "Titres absents" }),
        item({ source: "structured_issue", code: "required-missing", message: "Propriété offers absente" }),
        item({ source: "seo_alert", code: "page_error", message: "Page en erreur 500" }),
        item({ source: "preflight", code: "noindex_header", message: "En-tête X-Robots-Tag: noindex" }),
      ],
      warnings: [item({ source: "audit_issue", severity: "warning", code: "description-missing", message: "Meta description absente" })],
      resolvedByPr: [],
    };
    const view = buildPublicationGateView(report);
    expect(view.tone).toBe("blocked");
    expect(view.role).toBe("alert");
    expect(view.title).toContain("4 problèmes techniques ouverts");

    const rendered = html(report);
    expect(rendered).toContain('role="alert"');
    expect(rendered).toContain('data-publication-gate="blocked"');
    expect(rendered).toContain("border-urgent");
    expect(rendered).toContain("Audit technique :");
    expect(rendered).toContain("Données structurées :");
    expect(rendered).toContain("Alerte critique ouverte :");
    expect(rendered).toContain("Contrôle avant mise en ligne :");
    expect(rendered).toContain("Titres absents");
    expect(rendered).toContain("Propriété offers absente");
    expect(rendered).toContain("Page en erreur 500");
    expect(rendered).toContain("En-tête X-Robots-Tag: noindex");
    expect(rendered).toContain("1 avertissement complémentaire");

    // Mode compact : affiche 3 constats + mention du surplus
    const compact = html(report, true);
    expect(compact).toContain("et 1 autre constat");
  });

  it("affiche un bandeau ambre informatif s'il y a des avertissements sans blocage", () => {
    const report: PublicationBlockersReport = {
      blocked: false,
      blockers: [],
      warnings: [
        item({ source: "audit_issue", severity: "warning", code: "description-missing", message: "Meta description absente" }),
      ],
      resolvedByPr: [],
    };
    const view = buildPublicationGateView(report);
    expect(view.tone).toBe("warning");
    expect(view.role).toBe("status");
    expect(view.title).toBe("1 avertissement technique à vérifier");

    const rendered = html(report);
    expect(rendered).toContain('role="status"');
    expect(rendered).toContain('data-publication-gate="warning"');
    expect(rendered).toContain("border-high");
    expect(rendered).not.toContain('role="alert"');
    expect(rendered).toContain("Meta description absente");
  });

  it("affiche la mention rassurante quand la PR corrige un problème prod validé sur la prévisualisation", () => {
    const report: PublicationBlockersReport = {
      blocked: false,
      blockers: [],
      warnings: [],
      resolvedByPr: [
        item({
          source: "audit_issue",
          code: "canonical-to-noindex",
          message: "Canoniques vers une page en noindex",
          ignoredByFix: true,
        }),
      ],
    };
    const view = buildPublicationGateView(report);
    expect(view.tone).toBe("resolved");
    expect(view.role).toBe("status");
    expect(view.title).toBe(RESOLVED_BY_PR_LABEL);

    const rendered = html(report);
    expect(rendered).toContain('role="status"');
    expect(rendered).toContain('data-publication-gate="resolved"');
    expect(rendered).toContain("border-ok");
    expect(rendered).toContain("Corrigé par cette PR — validé sur la prévisualisation");
    expect(rendered).toContain("Canoniques vers une page en noindex");
  });

  it("affiche aussi la mention rassurante en complément d'un avertissement ou d'un autre blocage", () => {
    const report: PublicationBlockersReport = {
      blocked: false,
      blockers: [],
      warnings: [item({ severity: "warning", code: "title-too-long", message: "Titre trop long" })],
      resolvedByPr: [item({ code: "canonical-to-noindex", ignoredByFix: true })],
    };
    const rendered = html(report);
    expect(rendered).toContain('data-publication-gate="warning"');
    expect(rendered).toContain(RESOLVED_BY_PR_LABEL);
  });

  it("extractPublicationGateReport ignore les recommandations WordPress et accepte les PR de code", () => {
    const gate: PublicationBlockersReport = {
      blocked: true,
      blockers: [item()],
      warnings: [],
      resolvedByPr: [],
    };
    expect(extractPublicationGateReport({ kind: "WORDPRESS_DRAFT", publicationGate: gate })).toBeNull();
    expect(extractPublicationGateReport({ kind: "CODE", publicationGate: gate })).toEqual(gate);
    expect(
      extractPublicationGateReport({
        kind: "CODE",
        publicationBlockers: [item()],
        publicationWarnings: [],
      }),
    ).toEqual({ blocked: true, blockers: [item()], warnings: [], resolvedByPr: [] });
    expect(extractPublicationGateReport({ kind: "CODE" })).toBeNull();
  });
});
