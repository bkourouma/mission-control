import { describe, expect, it } from "vitest";
import type { AuditHistoryEntry, AuditRef, ScorePoint } from "@/lib/seo/audit/compare";
import type { IssueSummary, ReportCounts } from "@/lib/seo/audit/score-issues";
import { auditRefToChoice, historyEntryToChoice, issueToRowView, reportCountsToView, scorePointToView, sumBySeverity } from "./mappers";
import type { IssueRowView } from "./types";

const issue = (over: Partial<IssueSummary> = {}): IssueSummary => ({
  checkId: "title-missing",
  label: "Titres absents",
  report: "contenu",
  severity: "ERROR",
  scope: "page",
  count: 5,
  pageCount: 3,
  newCount: 2,
  impressions: null,
  clicks: null,
  sampleIssueId: 7,
  isCustom: false,
  name: null,
  ...over,
});

describe("issueToRowView", () => {
  it("contrôle du catalogue : champs recopiés, occurrences et pages distinctes", () => {
    expect(issueToRowView(issue())).toEqual({
      checkId: "title-missing",
      label: "Titres absents",
      severity: "ERROR",
      report: "contenu",
      pages: 3,
      occurrences: 5,
      newCount: 2,
      scope: "page",
      isCustom: false,
      impressions: null,
      clicks: null,
      sampleIssueId: 7,
    });
  });
  it("impact Search Console et occurrence représentative recopiés", () => {
    expect(issueToRowView(issue({ impressions: 1200, clicks: 34, sampleIssueId: 9 }))).toMatchObject({ impressions: 1200, clicks: 34, sampleIssueId: 9 });
  });
  it("contrôle personnalisé : le nom remplace le libellé, newCount null conservé", () => {
    const r = issueToRowView(issue({ checkId: "custom:abc", label: "Contrôle personnalisé", name: "Mentions légales", isCustom: true, report: null, newCount: null }));
    expect(r.label).toBe("Mentions légales");
    expect(r.report).toBeNull();
    expect(r.newCount).toBeNull();
    expect(r.isCustom).toBe(true);
  });
  it("contrôle personnalisé sans nom : garde le libellé", () => {
    expect(issueToRowView(issue({ isCustom: true, name: null, label: "Libellé" })).label).toBe("Libellé");
  });
  it("contrôle de site : portée conservée, 0 page", () => {
    const r = issueToRowView(issue({ scope: "site", pageCount: 0, count: 1 }));
    expect(r.scope).toBe("site");
    expect(r.pages).toBe(0);
    expect(r.occurrences).toBe(1);
  });
});

describe("reportCountsToView", () => {
  it("libellé et description du catalogue, compteurs renommés", () => {
    const counts: ReportCounts = { report: "contenu", label: "Autre libellé", error: 4, warning: 3, notice: 2, total: 9, checks: 12 };
    const v = reportCountsToView(counts);
    expect(v.id).toBe("contenu");
    expect(v.label).toBe("Contenu et balises");
    expect(v.description.length).toBeGreaterThan(5);
    expect([v.errors, v.warnings, v.notices, v.checksCount]).toEqual([4, 3, 2, 12]);
  });
});

describe("historyEntryToChoice", () => {
  const entry = (over: Partial<AuditHistoryEntry> = {}): AuditHistoryEntry => ({
    id: "a1",
    startedAt: new Date("2026-03-01T10:00:00.000Z"),
    finishedAt: new Date("2026-03-01T10:05:00.000Z"),
    trigger: "MANUAL",
    pagesCrawled: 120,
    errorCount: 1,
    warningCount: 2,
    noticeCount: 3,
    healthScore: 71.5,
    optimizationScore: 64.2,
    detailsPurged: false,
    ...over,
  });
  it("dates en ISO (fin d'abord), déclencheur valide, score", () => {
    const c = historyEntryToChoice(entry());
    expect(c.date).toBe("2026-03-01T10:05:00.000Z");
    expect(c.trigger).toBe("MANUAL");
    expect(c.status).toBe("SUCCESS");
    expect(c.score).toBe(71.5);
    expect(c.optimizationScore).toBe(64.2);
    expect(c.pagesCrawled).toBe(120);
  });
  it("sans fin : début ; sans rien : époque", () => {
    expect(historyEntryToChoice(entry({ finishedAt: null })).date).toBe("2026-03-01T10:00:00.000Z");
    expect(historyEntryToChoice(entry({ finishedAt: null, startedAt: null })).date).toBe(new Date(0).toISOString());
  });
  it("déclencheur invalide → null ; planifié conservé ; score nul conservé", () => {
    expect(historyEntryToChoice(entry({ trigger: "AUTRE" })).trigger).toBeNull();
    expect(historyEntryToChoice(entry({ trigger: "SCHEDULED" })).trigger).toBe("SCHEDULED");
    expect(historyEntryToChoice(entry({ healthScore: null })).score).toBeNull();
  });
});

describe("auditRefToChoice", () => {
  it("origine inconnue, jamais purgé, dates ISO", () => {
    const ref: AuditRef = {
      id: "r1",
      startedAt: new Date("2026-04-02T08:00:00.000Z"),
      finishedAt: null,
      healthScore: null,
      optimizationScore: null,
      errorCount: 4,
      warningCount: 5,
      noticeCount: 6,
      pagesCrawled: 50,
    };
    const c = auditRefToChoice(ref);
    expect(c).toMatchObject({ id: "r1", date: "2026-04-02T08:00:00.000Z", trigger: null, score: null, detailsPurged: false, pagesCrawled: 50 });
    expect([c.errors, c.warnings, c.notices]).toEqual([4, 5, 6]);
  });
});

describe("scorePointToView", () => {
  it("renomme les champs", () => {
    const p: ScorePoint = { auditId: "x", date: "2026-05-01T00:00:00.000Z", healthScore: 80, optimizationScore: 61.3, errorCount: 1, warningCount: 2, noticeCount: 3 };
    expect(scorePointToView(p)).toEqual({ auditId: "x", date: "2026-05-01T00:00:00.000Z", score: 80, optimizationScore: 61.3, errors: 1, warnings: 2, notices: 3 });
  });
});

describe("sumBySeverity", () => {
  const row = (severity: IssueRowView["severity"], occurrences: number): IssueRowView => ({
    checkId: `${severity}${occurrences}`,
    label: "x",
    severity,
    report: null,
    pages: 1,
    occurrences,
    newCount: null,
    scope: "page",
    isCustom: false,
  });
  it("additionne les occurrences par niveau", () => {
    expect(sumBySeverity([row("ERROR", 3), row("ERROR", 4), row("WARNING", 5), row("NOTICE", 1)])).toEqual({ ERROR: 7, WARNING: 5, NOTICE: 1 });
  });
  it("liste vide : zéros", () => {
    expect(sumBySeverity([])).toEqual({ ERROR: 0, WARNING: 0, NOTICE: 0 });
  });
});
