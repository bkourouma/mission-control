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

  it("audit ancien : affiche sa date et son âge, et dit qu'il ne bloque plus ; récent : date seule", () => {
    const warning = item({ severity: "warning", message: "Titres absents : relevé le 16/12/2026" });
    const base: PublicationBlockersReport = { blocked: false, blockers: [], warnings: [warning], resolvedByPr: [] };
    const date = "2026-12-16T12:00:00.000Z";
    for (const compact of [false, true]) {
      const stale = html({ ...base, audit: { date, ageDays: 15, stale: true } }, compact);
      expect(stale).toContain("Dernier audit du site : 16/12/2026 (il y a 15 jours). Il est trop ancien pour bloquer la fusion");
      expect(stale).toContain("relevé le 16/12/2026");
    }
    const fresh = html({ ...base, audit: { date, ageDays: 0, stale: false } });
    expect(fresh).toContain("Dernier audit du site : 16/12/2026 (aujourd'hui).");
    expect(fresh).not.toContain("trop ancien");
    // Aucun constat tiré de l'audit, ou aucun audit : pas de mention.
    const other = item({ source: "seo_alert", code: "page_error" });
    expect(html({ ...base, warnings: [other], audit: { date, ageDays: 15, stale: true } })).not.toContain("Dernier audit");
    expect(html(base)).not.toContain("Dernier audit");
  });

  it("contrôle non abouti : « à recontrôler » en ambre, jamais « bloquée » ni page cassée", () => {
    const rendered = html({
      blocked: true,
      inconclusive: true,
      blockers: [item({ source: "preflight", code: "http_status", message: "Le site n'a pas répondu", inconclusive: true })],
      warnings: [item({ severity: "warning" })],
      resolvedByPr: [],
    });
    expect(rendered).toContain('data-publication-gate="recheck"');
    expect(rendered).toContain('role="status"');
    expect(rendered).toContain("page à recontrôler");
    expect(rendered).toContain("Le site n'a pas répondu");
    expect(rendered).toContain("1 avertissement complémentaire");
    expect(rendered).not.toContain("Fusion bloquée");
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
    expect(rendered).toContain("Correction prévue par cette PR — site d'essai sans nouvelle erreur");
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

  it("bandeau : annoncé une seule fois (détail, pas les lignes de liste), dit quoi faire, n'affirme pas que la correction est validée", () => {
    const blocked: PublicationBlockersReport = { blocked: true, blockers: [item()], warnings: [], resolvedByPr: [] };
    expect(html(blocked)).toContain('role="alert"');
    expect(html(blocked, true)).not.toContain("role=");
    for (const compact of [false, true]) expect(html(blocked, compact)).toMatch(/Pour débloquer : .*relancez un audit/);

    const advice = (over: Partial<PublicationBlockersReport>) => buildPublicationGateView({ ...blocked, ...over }).advice;
    expect(advice({ override: { reason: "preview_missing", previewChecked: false, errors: [] } })).toMatch(/site d'essai.*chat/);
    expect(advice({ override: { reason: "unrelated_errors", previewChecked: true, errors: [item()] } })).toMatch(/en ligne.*chat/);
    expect(advice({ blockers: [item({ source: "preflight", code: "build_failed" })] })).toMatch(/Corrigez la PR/);
    expect(advice({ inconclusive: true })).toMatch(/Réessayez quand le site répond/);
    expect(advice({ blocked: false, blockers: [], warnings: [item()] })).toBeNull();

    const resolved = html({ blocked: false, blockers: [], warnings: [], resolvedByPr: [item()] });
    expect(resolved).not.toMatch(/validé|sont corrigés|est corrigé/);
    expect(resolved).toContain("le prochain audit le confirmera");
  });

  it("contrôle impossible : affiché en ambre, sans accuser la page", () => {
    const rendered = html({ blocked: true, unavailable: true, blockers: [], warnings: [], resolvedByPr: [] }, true);
    expect(rendered).toContain('data-publication-gate="recheck"');
    expect(rendered).toContain("Contrôle impossible pour l'instant");
    expect(rendered).toContain("Réessayez dans une minute");
  });
});
