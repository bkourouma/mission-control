import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "@/lib/seo/audit/checks-catalog";
import { FIXTURE_ISSUES } from "./fixtures-issues";
import {
  filterIssues,
  hrefFromTemplate,
  newCountText,
  pagesText,
  reportLabelOf,
  resolveExplainer,
  rowReportLabel,
  sortIssues,
  topIssues,
} from "./issues-logic";
import type { IssueRowView } from "./types";

const mk = (over: Partial<IssueRowView>): IssueRowView => ({
  checkId: "x",
  label: "X",
  severity: "NOTICE",
  report: "contenu",
  pages: 1,
  occurrences: 1,
  newCount: null,
  scope: "page",
  isCustom: false,
  ...over,
});

describe("sortIssues", () => {
  it("Erreurs, puis Avertissements, puis Remarques, puis plus de pages d'abord", () => {
    const sorted = sortIssues([
      mk({ checkId: "a", label: "A", severity: "NOTICE", pages: 500 }),
      mk({ checkId: "b", label: "B", severity: "ERROR", pages: 2 }),
      mk({ checkId: "c", label: "C", severity: "WARNING", pages: 10 }),
      mk({ checkId: "d", label: "D", severity: "ERROR", pages: 9 }),
      mk({ checkId: "e", label: "E", severity: "WARNING", pages: 40 }),
    ]);
    expect(sorted.map((r) => r.checkId)).toEqual(["d", "b", "e", "c", "a"]);
  });
  it("à niveau égal, plus de pages d'abord, un contrôle de site (0 page) en dernier", () => {
    const sorted = sortIssues([
      mk({ checkId: "s", label: "Site", severity: "ERROR", pages: 0, scope: "site" }),
      mk({ checkId: "p", label: "Page", severity: "ERROR", pages: 3 }),
    ]);
    expect(sorted.map((r) => r.checkId)).toEqual(["p", "s"]);
  });
  it("égalité : ordre alphabétique stable, entrée non modifiée", () => {
    const input = [mk({ checkId: "z", label: "Zèbre" }), mk({ checkId: "a", label: "Abeille" })];
    expect(sortIssues(input).map((r) => r.label)).toEqual(["Abeille", "Zèbre"]);
    expect(input[0].checkId).toBe("z");
  });
  it("les maquettes sont triées par niveau", () => {
    const rank = { ERROR: 0, WARNING: 1, NOTICE: 2 } as const;
    const ranks = sortIssues(FIXTURE_ISSUES).map((r) => rank[r.severity]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});

describe("topIssues", () => {
  it("limite à 10 par défaut", () => {
    expect(topIssues(FIXTURE_ISSUES)).toHaveLength(10);
  });
  it("limite personnalisée, 0, invalide", () => {
    expect(topIssues(FIXTURE_ISSUES, 3)).toHaveLength(3);
    expect(topIssues(FIXTURE_ISSUES, 0)).toEqual([]);
    expect(topIssues(FIXTURE_ISSUES, -2)).toEqual([]);
    expect(topIssues(FIXTURE_ISSUES, 2.9)).toHaveLength(2);
  });
});

describe("filterIssues", () => {
  it("sans filtre ou « all » : tout", () => {
    expect(filterIssues(FIXTURE_ISSUES)).toHaveLength(FIXTURE_ISSUES.length);
    expect(filterIssues(FIXTURE_ISSUES, { severity: "all", report: "all" })).toHaveLength(FIXTURE_ISSUES.length);
  });
  it("par niveau", () => {
    const r = filterIssues(FIXTURE_ISSUES, { severity: "ERROR" });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => x.severity === "ERROR")).toBe(true);
  });
  it("par rapport", () => {
    const r = filterIssues(FIXTURE_ISSUES, { report: "contenu" });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => x.report === "contenu")).toBe(true);
  });
  it("niveau et rapport combinés, sans résultat possible", () => {
    expect(filterIssues(FIXTURE_ISSUES, { severity: "ERROR", report: "balisage" })).toEqual([]);
  });
  it("un contrôle personnalisé sans rapport n'apparaît que sous « tous »", () => {
    expect(filterIssues(FIXTURE_ISSUES, { report: "contenu" }).some((x) => x.report === null)).toBe(false);
    expect(filterIssues(FIXTURE_ISSUES).some((x) => x.report === null)).toBe(true);
  });
});

describe("textes des lignes", () => {
  it("newCountText : « — » si null, « 0 » sinon, nombre formaté", () => {
    expect(newCountText({ newCount: null })).toBe("—");
    expect(newCountText({ newCount: 0 })).toBe("0");
    expect(newCountText({ newCount: 7 })).toBe("7");
    expect(newCountText({ newCount: 1234 }).replace(/[\u202f\u00a0]/g, " ")).toBe("1 234");
  });
  it("pagesText : pluriel et « Site entier »", () => {
    expect(pagesText({ pages: 1, scope: "page" })).toBe("1 page");
    expect(pagesText({ pages: 12, scope: "page" })).toBe("12 pages");
    expect(pagesText({ pages: 1234, scope: "page" }).replace(/[\u202f\u00a0]/g, " ")).toBe("1 234 pages");
    expect(pagesText({ pages: 0, scope: "site" })).toBe("Site entier");
    expect(pagesText({ pages: 1, scope: "site" })).toBe("Site entier");
  });
  it("rowReportLabel : Personnalisé pour un contrôle personnalisé sans rapport", () => {
    expect(rowReportLabel({ report: null, isCustom: true })).toBe("Personnalisé");
    expect(rowReportLabel({ report: "contenu", isCustom: true })).toBe("Contenu et balises");
    expect(rowReportLabel({ report: "maillage", isCustom: false })).toBe("Maillage interne");
  });
  it("reportLabelOf", () => {
    expect(reportLabelOf("maillage")).toBe("Maillage interne");
    expect(reportLabelOf(null)).toBe("Personnalisé");
  });
  it("hrefFromTemplate encode l'identifiant", () => {
    expect(hrefFromTemplate("/a/{checkId}", "title-missing")).toBe("/a/title-missing");
    expect(hrefFromTemplate("/a/{checkId}", "custom:x y")).toBe("/a/custom%3Ax%20y");
  });
});

describe("resolveExplainer", () => {
  it("contrôle du catalogue", () => {
    const d = resolveExplainer("title-missing");
    expect(d.kind).toBe("catalog");
    if (d.kind === "catalog") {
      expect(d.reportLabel).toBe("Contenu et balises");
      expect(d.severityLabel).toBe("Erreur");
      expect(d.explanation.length).toBeGreaterThan(10);
    }
  });
  it("personnalisé et inconnu, y compris identifiant vide", () => {
    expect(resolveExplainer("custom:abc")).toMatchObject({ kind: "custom", label: "Contrôle personnalisé" });
    expect(resolveExplainer("n-importe-quoi")).toMatchObject({ kind: "unknown", label: "Contrôle inconnu" });
    expect(resolveExplainer("")).toMatchObject({ kind: "unknown" });
  });
});

describe("maquettes", () => {
  it("tous les identifiants existent au catalogue (sauf le contrôle personnalisé)", () => {
    const ids = new Set(AUDIT_CHECKS.map((c) => c.id));
    for (const r of FIXTURE_ISSUES) {
      if (r.checkId.startsWith("custom:")) continue;
      expect(ids.has(r.checkId)).toBe(true);
    }
  });
});
