import { describe, expect, it } from "vitest";
import type { AuditHistoryEntry, AuditRef } from "@/lib/seo/audit/compare";
import type { IssueSummary, ReportCounts } from "@/lib/seo/audit/score-issues";
import { FIXTURE_ISSUES } from "../fixtures-issues";
import { buildSyntheseView, previousAudit } from "./synthese-build";
import { averageScoreText, formatSyntheseDate, generatedAtText, goodShareText, pagesVariationText, responseTimeView, scoreNote, speedRows, summaryTopIssues } from "./synthese-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("dates", () => {
  it("date longue en français, UTC", () => {
    expect(formatSyntheseDate("2026-10-21T23:30:00Z")).toBe("21 octobre 2026");
    expect(formatSyntheseDate("n'importe quoi")).toBe("—");
  });
  it("« Généré le … à HH:MM »", () => {
    expect(norm(generatedAtText("2026-10-21T10:05:00Z"))).toBe("Généré le 21 octobre 2026 à 10:05");
    expect(generatedAtText("x")).toBe("Généré le —");
  });
});

describe("textes", () => {
  it("variation du nombre de pages", () => {
    expect(pagesVariationText(120, null)).toBe("Pas d'audit précédent pour comparer.");
    expect(pagesVariationText(120, 120)).toBe("Stable par rapport à l'audit précédent.");
    expect(norm(pagesVariationText(1500, 1000))).toBe("+500 pages par rapport à l'audit précédent.");
    expect(pagesVariationText(9, 10)).toBe("−1 page par rapport à l'audit précédent.");
  });
  it("score absent : jamais 0, la raison est dite", () => {
    expect(scoreNote(null)).toContain("Aucune page n'a été explorée");
    expect(scoreNote(null)).not.toContain("0 sur 100");
    expect(scoreNote(72.4)).toBe("Score de santé : 72,4 sur 100.");
  });
  it("part de bonnes pages et note moyenne", () => {
    expect(norm(goodShareText(0.834))).toBe("83 %");
    expect(goodShareText(null)).toBe("—");
    expect(norm(averageScoreText(87))).toBe("87 / 100");
    expect(averageScoreText(null)).toBe("—");
  });
});

describe("summaryTopIssues", () => {
  it("10 au plus, Erreurs d'abord puis plus de pages, sans modifier l'entrée", () => {
    const copy = [...FIXTURE_ISSUES];
    const top = summaryTopIssues(FIXTURE_ISSUES, 10);
    expect(top).toHaveLength(10);
    expect(FIXTURE_ISSUES).toEqual(copy);
    const ranks = top.map((r) => ({ ERROR: 0, WARNING: 1, NOTICE: 2 })[r.severity]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(summaryTopIssues([], 10)).toEqual([]);
  });
});

describe("responseTimeView", () => {
  it("4 tranches dans l'ordre, total cumulé", () => {
    const v = responseTimeView([{ count: 10 }, { count: 5 }, { count: 3 }, { count: 2 }]);
    expect(v.buckets.map((b) => b.count)).toEqual([10, 5, 3, 2]);
    expect(v.total).toBe(20);
    expect(v.buckets[3].tone).toBe("bad");
  });
  it("données manquantes ou négatives : zéro", () => {
    const v = responseTimeView([{ count: -4 }]);
    expect(v.buckets.map((b) => b.count)).toEqual([0, 0, 0, 0]);
    expect(v.total).toBe(0);
  });
});

describe("speedRows", () => {
  const stats = { measuredPages: 12, goodShare: 0.75, averageLabScore: 81.5 };
  it("un appareil mesuré par ligne, libellés français", () => {
    expect(speedRows({ MOBILE: stats, DESKTOP: { ...stats, measuredPages: 0 } })).toEqual([{ device: "Mobile", measuredPages: 12, goodShare: 0.75, averageLabScore: 81.5 }]);
    expect(speedRows({ MOBILE: stats, DESKTOP: stats }).map((r) => r.device)).toEqual(["Mobile", "Ordinateur"]);
  });
  it("rien de mesuré ou lecture absente : section vide", () => {
    expect(speedRows(null)).toEqual([]);
    expect(speedRows(undefined)).toEqual([]);
    expect(speedRows({ MOBILE: { ...stats, measuredPages: 0 } })).toEqual([]);
  });
});

describe("buildSyntheseView", () => {
  const ref = (over: Partial<AuditRef> = {}): AuditRef => ({
    id: "a2",
    startedAt: new Date("2026-10-20T01:00:00Z"),
    finishedAt: new Date("2026-10-20T01:30:00Z"),
    healthScore: 80,
    optimizationScore: 62.5,
    errorCount: 3,
    warningCount: 5,
    noticeCount: 7,
    pagesCrawled: 300,
    ...over,
  });
  const hist = (id: string, over: Partial<AuditHistoryEntry> = {}): AuditHistoryEntry => ({
    id,
    startedAt: new Date(),
    finishedAt: new Date(),
    trigger: "SCHEDULED",
    pagesCrawled: 250,
    errorCount: 4,
    warningCount: 5,
    noticeCount: 9,
    healthScore: 70,
    optimizationScore: 55,
    detailsPurged: false,
    ...over,
  });
  const issue: IssueSummary = { checkId: "title-missing", label: "Titre manquant", report: "contenu", severity: "ERROR", scope: "page", count: 2, pageCount: 2, newCount: 0, isCustom: false, name: null, impressions: null, clicks: null, sampleIssueId: null };
  const report: ReportCounts = { report: "contenu", label: "Contenu et balises", error: 2, warning: 0, notice: 0, total: 2, checks: 1 };
  const base = {
    site: { name: "Exemple", domain: "exemple.com" },
    audit: ref(),
    issues: [issue],
    reports: [report],
    responseTime: [{ count: 1 }, { count: 2 }, { count: 3 }, { count: 4 }],
    history: [hist("a2"), hist("a1")],
    speedDevices: null,
    linksTruncated: true,
    partialAudit: null,
    now: new Date("2026-10-21T08:00:00Z"),
  };

  it("score d'optimisation : repris de l'audit et de l'audit précédent", () => {
    const v = buildSyntheseView(base);
    expect(v.optimizationScore).toBe(62.5);
    expect(v.previousOptimizationScore).toBe(55);
  });
  it("audit antérieur au score d'optimisation : null des deux côtés, sans erreur", () => {
    const v = buildSyntheseView({ ...base, audit: ref({ optimizationScore: null }), history: [hist("a2"), hist("a1", { optimizationScore: null })] });
    expect(v.optimizationScore).toBeNull();
    expect(v.previousOptimizationScore).toBeNull();
    expect(v.score).toBe(80);
  });
  it("audit précédent trouvé dans l'historique : variations calculées", () => {
    const v = buildSyntheseView(base);
    expect(v.previousScore).toBe(70);
    expect(v.previousPagesCrawled).toBe(250);
    expect(v.counts.ERROR).toEqual({ value: 3, previous: 4 });
    expect(v.counts.NOTICE).toEqual({ value: 7, previous: 9 });
    expect(v.auditDate).toBe("2026-10-20T01:30:00.000Z");
    expect(v.generatedAt).toBe("2026-10-21T08:00:00.000Z");
    expect(v.topIssues.map((i) => i.checkId)).toEqual(["title-missing"]);
    expect(v.reports[0].label).toBe("Contenu et balises");
    expect(v.responseTime.total).toBe(10);
    expect(v.speed).toEqual([]);
    expect(v.linksTruncated).toBe(true);
  });
  it("premier audit : pas de variation (null, jamais 0)", () => {
    const v = buildSyntheseView({ ...base, history: [hist("a2")] });
    expect(v.previousScore).toBeNull();
    expect(v.previousPagesCrawled).toBeNull();
    expect(v.counts.WARNING.previous).toBeNull();
  });
  it("score nul conservé nul ; la vue est sérialisable (JSON identique)", () => {
    const v = buildSyntheseView({ ...base, audit: ref({ healthScore: null, finishedAt: null }) });
    expect(v.score).toBeNull();
    expect(v.auditDate).toBe("2026-10-20T01:00:00.000Z");
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
  });
  it("previousAudit : audit absent de l'historique ou le plus ancien", () => {
    expect(previousAudit([hist("a2"), hist("a1")], "a1")).toBeNull();
    expect(previousAudit([hist("a2"), hist("a1")], "zzz")).toBeNull();
    expect(previousAudit([hist("a3"), hist("a2"), hist("a1")], "a2")?.id).toBe("a1");
  });
});
