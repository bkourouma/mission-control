import { describe, expect, it } from "vitest";
import { FIXTURE_CHECKS, FIXTURE_CHECK_A, FIXTURE_PROBLEMS } from "./fixtures-problems";
import {
  activeFilterText,
  effectiveSort,
  noIssueText,
  parseProblemsSearch,
  problemsHref,
  resolveDetail,
  totalsToCounts,
  visibleIssues,
} from "./problems-logic";

describe("parseProblemsSearch", () => {
  it("lit rapport, niveau et contrôle valides", () => {
    expect(parseProblemsSearch({ rapport: "https", niveau: "ERROR", controle: "title-missing" })).toEqual({
      report: "https",
      severity: "ERROR",
      checkId: "title-missing",
      sort: null,
    });
  });
  it("accepte un niveau en minuscules et un contrôle personnalisé", () => {
    const s = parseProblemsSearch({ niveau: "warning", controle: "custom:abc123" });
    expect(s.severity).toBe("WARNING");
    expect(s.checkId).toBe("custom:abc123");
  });
  it("ignore les valeurs invalides", () => {
    expect(parseProblemsSearch({ rapport: "inconnu", niveau: "GRAVE", controle: "a b/../c" })).toEqual({ report: null, severity: null, checkId: null, sort: null });
    expect(parseProblemsSearch({ controle: "x".repeat(200) }).checkId).toBeNull();
    expect(parseProblemsSearch({})).toEqual({ report: null, severity: null, checkId: null, sort: null });
  });
  it("lit le tri : impact, gravite ; toute autre valeur est ignorée", () => {
    expect(parseProblemsSearch({ tri: "impact" }).sort).toBe("impact");
    expect(parseProblemsSearch({ tri: "GRAVITE" }).sort).toBe("severity");
    expect(parseProblemsSearch({ tri: "n-importe-quoi" }).sort).toBeNull();
  });
  it("prend la première valeur d'un paramètre répété et ignore le vide", () => {
    expect(parseProblemsSearch({ niveau: ["NOTICE", "ERROR"], rapport: "  " })).toEqual({ report: null, severity: "NOTICE", checkId: null, sort: null });
  });
});

describe("problemsHref", () => {
  it("adresse nue sans paramètre", () => {
    expect(problemsHref("s1")).toBe("/seo/s1/audit/problemes");
  });
  it("encode les paramètres", () => {
    expect(problemsHref("s1", { report: "https", severity: "ERROR", checkId: "custom:a" })).toBe("/seo/s1/audit/problemes?rapport=https&niveau=ERROR&controle=custom%3Aa");
  });
});

describe("problemsHref : tri", () => {
  it("écrit tri=impact / tri=gravite, rien sans tri", () => {
    expect(problemsHref("s1", { sort: "severity" })).toBe("/seo/s1/audit/problemes?tri=gravite");
    expect(problemsHref("s1", { sort: "impact", severity: "ERROR" })).toBe("/seo/s1/audit/problemes?niveau=ERROR&tri=impact");
    expect(problemsHref("s1", { sort: null })).toBe("/seo/s1/audit/problemes");
  });
});

describe("effectiveSort", () => {
  const withGsc = { impact: { hasGscData: true, windowStart: "2026-11-05", windowEnd: "2026-12-02" }, sort: "impact" as const };
  const withoutGsc = { impact: { hasGscData: false, windowStart: null, windowEnd: null }, sort: "severity" as const };
  it("impact par défaut avec données Search Console, choix de l'adresse respecté", () => {
    expect(effectiveSort(withGsc, { sort: null })).toBe("impact");
    expect(effectiveSort(withGsc, { sort: "severity" })).toBe("severity");
  });
  it("sans données : toujours la gravité, même si l'adresse demande l'impact", () => {
    expect(effectiveSort(withoutGsc, { sort: "impact" })).toBe("severity");
    expect(effectiveSort(withoutGsc, { sort: null })).toBe("severity");
  });
  it("données absentes (ancienne forme) : gravité", () => {
    expect(effectiveSort({} as never, { sort: "impact" })).toBe("severity");
  });
});

describe("filtres et compteurs", () => {
  it("visibleIssues filtre par niveau et par rapport", () => {
    const all = FIXTURE_PROBLEMS.issues;
    expect(visibleIssues(all, { report: null, severity: null })).toHaveLength(all.length);
    const errors = visibleIssues(all, { report: null, severity: "ERROR" });
    expect(errors.every((i) => i.severity === "ERROR")).toBe(true);
    expect(visibleIssues(all, { report: FIXTURE_CHECK_A.report, severity: null }).every((i) => i.report === FIXTURE_CHECK_A.report)).toBe(true);
  });
  it("activeFilterText", () => {
    expect(activeFilterText({ report: null, severity: null })).toBeNull();
    expect(activeFilterText({ report: "https", severity: "ERROR" })).toBe("Niveau : Erreur · Rapport : HTTPS");
  });
  it("totalsToCounts : occurrences, sans variation", () => {
    const c = totalsToCounts({ checks: 3, occurrences: 30, error: 10, warning: 15, notice: 5 });
    expect(c.ERROR).toEqual({ value: 10, previous: null });
    expect(c.WARNING.value).toBe(15);
    expect(c.NOTICE.previous).toBeNull();
  });
  it("totalsToCounts : avec l'audit précédent, la variation est calculable", () => {
    const c = totalsToCounts({ checks: 3, occurrences: 30, error: 10, warning: 15, notice: 5 }, { error: 12, warning: 15, notice: 1 });
    expect(c.ERROR).toEqual({ value: 10, previous: 12 });
    expect(c.WARNING.previous).toBe(15);
    expect(c.NOTICE.previous).toBe(1);
  });
});

describe("resolveDetail", () => {
  it("contrôle du catalogue avec problème", () => {
    const d = resolveDetail(FIXTURE_CHECK_A.id, FIXTURE_PROBLEMS.issues, FIXTURE_CHECKS);
    expect(d.kind).toBe("catalog");
    expect(d.issue?.checkId).toBe(FIXTURE_CHECK_A.id);
  });
  it("contrôle du catalogue sans problème", () => {
    const d = resolveDetail(FIXTURE_CHECK_A.id, [], FIXTURE_CHECKS);
    expect(d.kind).toBe("catalog");
    expect(d.issue).toBeNull();
  });
  it("contrôle personnalisé et inconnu", () => {
    expect(resolveDetail("custom:c1", FIXTURE_PROBLEMS.issues, FIXTURE_CHECKS).kind).toBe("custom");
    expect(resolveDetail("n-existe-pas", [], FIXTURE_CHECKS).kind).toBe("unknown");
  });
  it("noIssueText selon l'état du contrôle", () => {
    expect(noIssueText({ ...FIXTURE_CHECK_A, enabled: false })).toContain("désactivé");
    expect(noIssueText({ ...FIXTURE_CHECK_A, informational: true })).toContain("informatif");
    expect(noIssueText(FIXTURE_CHECK_A)).toContain("Aucun problème détecté");
  });
});
