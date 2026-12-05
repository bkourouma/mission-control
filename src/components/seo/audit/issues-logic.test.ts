import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "@/lib/seo/audit/checks-catalog";
import { OPTIMIZATION_WEIGHTS } from "@/lib/seo/audit/optimization-score";
import { FIXTURE_ISSUES } from "./fixtures-issues";
import {
  filterIssues,
  formatNumericDate,
  formatWindowDate,
  hrefFromTemplate,
  impactValueText,
  impactWindowText,
  newCountText,
  pagesText,
  reportLabelOf,
  resolveExplainer,
  rowReportLabel,
  sortIssues,
  sortIssuesBy,
  sortIssuesByImpact,
  sortRuleText,
  IMPACT_SORT_RULE_TEXT,
  staleGscText,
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

describe("sortIssuesByImpact", () => {
  const ids = (rows: IssueRowView[]) => rows.map((r) => r.checkId);

  it("impressions décroissantes, absentes en dernier, puis clics, puis tri par défaut", () => {
    const rows = [
      mk({ checkId: "sans", label: "A", impressions: null, clicks: null }),
      mk({ checkId: "petit", label: "B", impressions: 10, clicks: 1 }),
      mk({ checkId: "gros-peu-clics", label: "C", impressions: 500, clicks: 2 }),
      mk({ checkId: "gros-clics", label: "D", impressions: 500, clicks: 9 }),
      mk({ checkId: "zero", label: "E", impressions: 0, clicks: 0 }),
      mk({ checkId: "ancien", label: "F" }),
    ];
    expect(ids(sortIssuesByImpact(rows))).toEqual(["gros-clics", "gros-peu-clics", "petit", "zero", "sans", "ancien"]);
  });
  it("à impact égal : niveau (Erreur d'abord), pages, libellé", () => {
    const rows = [
      mk({ checkId: "note", label: "A", severity: "NOTICE", impressions: 5, clicks: 1 }),
      mk({ checkId: "peu", label: "B", severity: "ERROR", pages: 2, impressions: 5, clicks: 1 }),
      mk({ checkId: "beaucoup", label: "C", severity: "ERROR", pages: 9, impressions: 5, clicks: 1 }),
    ];
    expect(ids(sortIssuesByImpact(rows))).toEqual(["beaucoup", "peu", "note"]);
  });
  it("ne modifie pas l'entrée, accepte une liste vide", () => {
    const rows = [mk({ checkId: "a", impressions: 1 }), mk({ checkId: "b", impressions: 2 })];
    const copy = [...rows];
    sortIssuesByImpact(rows);
    expect(rows).toEqual(copy);
    expect(sortIssuesByImpact([])).toEqual([]);
  });
  it("sans aucun champ d'impact (audit ancien) : identique au tri par défaut", () => {
    expect(ids(sortIssuesByImpact(FIXTURE_ISSUES))).toEqual(ids(sortIssues(FIXTURE_ISSUES)));
  });
  it("impact pondéré : une Erreur à 9 429 impressions passe devant une Remarque à 30 172", () => {
    const rows = [
      mk({ checkId: "remarque", severity: "NOTICE", pages: 37, impressions: 30172, clicks: 10 }),
      mk({ checkId: "erreur", severity: "ERROR", pages: 5, impressions: 9429, clicks: 1 }),
      mk({ checkId: "avert", severity: "WARNING", pages: 5, impressions: 20000, clicks: 1 }),
    ];
    expect(ids(sortIssuesByImpact(rows))).toEqual(["erreur", "avert", "remarque"]);
    // les vrais chiffres restent ceux de la ligne
    expect(sortIssuesByImpact(rows)[2].impressions).toBe(30172);
  });
  it("impact pondéré égal : gravité, puis pages décroissantes", () => {
    const rows = [
      mk({ checkId: "avert", severity: "WARNING", pages: 50, impressions: 100 }),
      mk({ checkId: "erreur-peu", severity: "ERROR", pages: 2, impressions: 30 }),
      mk({ checkId: "erreur-beaucoup", severity: "ERROR", pages: 8, impressions: 30 }),
    ];
    expect(ids(sortIssuesByImpact(rows))).toEqual(["erreur-beaucoup", "erreur-peu", "avert"]);
  });
  it("repli : sans impressions, clics pondérés ; sans rien, en dernier", () => {
    const rows = [
      mk({ checkId: "rien", severity: "ERROR", impressions: null, clicks: null }),
      mk({ checkId: "note", severity: "NOTICE", impressions: null, clicks: 100 }),
      mk({ checkId: "erreur", severity: "ERROR", impressions: null, clicks: 10 }),
    ];
    expect(ids(sortIssuesByImpact(rows))).toEqual(["erreur", "note", "rien"]);
  });
  it("sortRuleText : règle affichée seulement pour le tri Impact", () => {
    expect(sortRuleText("impact")).toBe(IMPACT_SORT_RULE_TEXT);
    expect(IMPACT_SORT_RULE_TEXT).toContain("30 %");
    expect(IMPACT_SORT_RULE_TEXT).toContain("5 %");
    // Les pourcentages viennent des poids du score d'optimisation, pas d'un texte écrit en dur.
    expect(IMPACT_SORT_RULE_TEXT).toContain(`avertissement pour ${Math.round(OPTIMIZATION_WEIGHTS.WARNING * 100)} %`);
    expect(IMPACT_SORT_RULE_TEXT).toContain(`remarque pour ${Math.round(OPTIMIZATION_WEIGHTS.NOTICE * 100)} %`);
    expect(sortRuleText("severity")).toBeNull();
  });
  it("sortIssuesBy : gravité ou impact", () => {
    const rows = [mk({ checkId: "e", severity: "ERROR", impressions: 1 }), mk({ checkId: "n", severity: "NOTICE", impressions: 99 })];
    expect(ids(sortIssuesBy(rows, "severity"))).toEqual(["e", "n"]);
    expect(ids(sortIssuesBy(rows, "impact"))).toEqual(["n", "e"]); // 99 × 0,05 = 4,95 > 1
  });
});

describe("textes d'impact", () => {
  it("impactValueText : nombre formaté ou tiret", () => {
    expect(impactValueText(1234).replace(/[  ]/g, " ")).toBe("1 234");
    expect(impactValueText(0)).toBe("0");
    expect(impactValueText(null)).toBe("—");
    expect(impactValueText(undefined)).toBe("—");
  });
  it("formatWindowDate", () => {
    expect(formatWindowDate("2026-11-05")).toBe("5 novembre 2026");
    expect(formatWindowDate("nimporte")).toBeNull();
    expect(formatWindowDate(null)).toBeNull();
  });
  it("impactWindowText : phrase de la fenêtre, rien sans données Search Console", () => {
    expect(impactWindowText({ hasGscData: true, windowStart: "2026-11-05", windowEnd: "2026-12-02" })).toBe(
      "Impressions et clics Google des pages concernées, du 5 novembre 2026 au 2 décembre 2026 (Search Console).",
    );
    expect(impactWindowText({ hasGscData: true, windowStart: null, windowEnd: null })).toContain("28 derniers jours");
    expect(impactWindowText({ hasGscData: false, windowStart: null, windowEnd: null })).toBeNull();
    expect(impactWindowText(undefined)).toBeNull();
  });
});

describe("données Search Console périmées", () => {
  it("formatNumericDate : JJ/MM/AAAA, null si invalide", () => {
    expect(formatNumericDate("2026-11-05")).toBe("05/11/2026");
    expect(formatNumericDate("2026-11-05T10:00:00Z")).toBe("05/11/2026");
    expect(formatNumericDate("2026-13-45")).toBeNull();
    expect(formatNumericDate("n'importe quoi")).toBeNull();
    expect(formatNumericDate(null)).toBeNull();
  });
  it("staleGscText : phrase avec la date, rien sans valeur", () => {
    expect(staleGscText("2026-09-30")).toBe("Données Search Console trop anciennes (dernier jour : 30/09/2026)");
    expect(staleGscText(null)).toBeNull();
    expect(staleGscText(undefined)).toBeNull();
    expect(staleGscText("")).toBeNull();
  });
});
