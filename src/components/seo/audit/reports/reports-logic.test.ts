import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "@/lib/seo/audit/checks-catalog";
import { FIXTURE_CHECK_STATES, FIXTURE_MAILLAGE_ISSUES } from "./fixtures-reports";
import {
  LINKS_TRUNCATED_TEXT,
  buildReportChecks,
  buildReportSummaries,
  checkProblemsHref,
  countChecksByState,
  depthGroupsToView,
  parseReportParam,
  reportsHref,
  responseTimeToView,
  schemaBarWidth,
  schemaTypesToView,
  showLinksCaution,
  statusGroupsToView,
} from "./reports-logic";

describe("parseReportParam", () => {
  it("accepte les huit identifiants", () => {
    for (const id of ["exploration", "robots", "https", "international", "performance", "maillage", "contenu", "balisage"]) {
      expect(parseReportParam({ rapport: id })).toBe(id);
    }
  });
  it("absent, invalide ou vide : aucun rapport (grille)", () => {
    expect(parseReportParam({})).toBeNull();
    expect(parseReportParam({ rapport: "n-importe-quoi" })).toBeNull();
    expect(parseReportParam({ rapport: "" })).toBeNull();
    expect(parseReportParam({ rapport: undefined })).toBeNull();
  });
  it("valeur répétée : la première", () => {
    expect(parseReportParam({ rapport: ["https", "robots"] })).toBe("https");
    expect(parseReportParam({ rapport: ["x", "https"] })).toBeNull();
  });
});

describe("adresses", () => {
  it("grille, rapport et contrôle", () => {
    expect(reportsHref("s1", null)).toBe("/seo/s1/audit/rapports");
    expect(reportsHref("s1", "robots")).toBe("/seo/s1/audit/rapports?rapport=robots");
    expect(checkProblemsHref("s1", "page-orphan")).toBe("/seo/s1/audit/problemes?controle=page-orphan");
    expect(checkProblemsHref("s1", "custom:abc")).toBe("/seo/s1/audit/problemes?controle=custom%3Aabc");
  });
});

describe("buildReportChecks", () => {
  const checks = buildReportChecks("maillage", FIXTURE_MAILLAGE_ISSUES, FIXTURE_CHECK_STATES);

  it("liste tous les contrôles non informatifs du catalogue du rapport", () => {
    const attendus = AUDIT_CHECKS.filter((c) => c.report === "maillage" && !c.informational).map((c) => c.id);
    expect(checks.map((c) => c.checkId).sort()).toEqual([...attendus].sort());
  });
  it("problèmes d'abord (Erreur, Avertissement, Remarque), puis sains, puis désactivés", () => {
    expect(checks.slice(0, 3).map((c) => c.checkId)).toEqual(["internal-link-broken", "page-orphan", "page-one-inlink"]);
    const etats = checks.map((c) => c.state);
    expect(etats.lastIndexOf("problem")).toBeLessThan(etats.indexOf("ok"));
    expect(etats.lastIndexOf("ok")).toBeLessThan(etats.indexOf("disabled"));
  });
  it("état et chiffres d'un contrôle en problème, sain et désactivé", () => {
    const orphan = checks.find((c) => c.checkId === "page-orphan")!;
    expect(orphan).toMatchObject({ state: "problem", severity: "WARNING", pages: 12, newCount: 3, usesLinks: true });
    const sain = checks.find((c) => c.checkId === "anchor-empty")!;
    expect(sain).toMatchObject({ state: "ok", severity: null, pages: 0 });
    expect(checks.find((c) => c.checkId === "page-one-outlink")!.state).toBe("disabled");
    expect(countChecksByState(checks)).toEqual({ problem: 3, ok: checks.length - 4, disabled: 1 });
  });
  it("ne liste jamais les contrôles informatifs, même avec une ligne parasite", () => {
    const parasite = [{ ...FIXTURE_MAILLAGE_ISSUES[0], checkId: "response-fast", report: "performance" as const }];
    const perf = buildReportChecks("performance", parasite, []);
    expect(perf.some((c) => c.checkId === "response-fast" || c.checkId === "response-correct")).toBe(false);
    expect(perf.some((c) => c.checkId === "response-slow")).toBe(true);
  });
  it("un contrôle désactivé qui a encore des problèmes dans l'audit reste en problème", () => {
    const r = buildReportChecks("maillage", FIXTURE_MAILLAGE_ISSUES, [{ id: "page-orphan", enabled: false }]);
    expect(r.find((c) => c.checkId === "page-orphan")!.state).toBe("problem");
  });
  it("contrôle personnalisé rattaché au rapport : ajouté en problème ; ceux des autres rapports sont ignorés", () => {
    const custom = { ...FIXTURE_MAILLAGE_ISSUES[0], checkId: "custom:c1", label: "Mon contrôle", isCustom: true, report: "maillage" as const };
    const autre = { ...custom, checkId: "custom:c2", report: "https" as const };
    const r = buildReportChecks("maillage", [custom, autre], []);
    expect(r.find((c) => c.checkId === "custom:c1")).toMatchObject({ state: "problem", isCustom: true, label: "Mon contrôle" });
    expect(r.some((c) => c.checkId === "custom:c2")).toBe(false);
  });
  it("contrôle de site : portée conservée", () => {
    const site = buildReportChecks("international", [], []).find((c) => c.checkId === "hreflang-missing-multilingual")!;
    expect(site.scope).toBe("site");
  });
});

describe("buildReportSummaries", () => {
  it("huit cartes dans l'ordre du catalogue, compteurs et contrôles actifs", () => {
    const s = buildReportSummaries([{ report: "robots", error: 1, warning: 2, notice: 3 }], [{ id: "robots-txt-missing", enabled: false }]);
    expect(s).toHaveLength(8);
    expect(s.map((r) => r.id)[0]).toBe("exploration");
    const robots = s.find((r) => r.id === "robots")!;
    expect([robots.errors, robots.warnings, robots.notices]).toEqual([1, 2, 3]);
    const total = AUDIT_CHECKS.filter((c) => c.report === "robots" && !c.informational).length;
    const desactive = AUDIT_CHECKS.some((c) => c.id === "robots-txt-missing");
    expect(robots.checksCount).toBe(desactive ? total - 1 : total);
    expect(s.find((r) => r.id === "https")).toMatchObject({ errors: 0, warnings: 0, notices: 0 });
  });
  it("les contrôles informatifs ne comptent pas parmi les contrôles actifs", () => {
    const perf = buildReportSummaries([], []).find((r) => r.id === "performance")!;
    expect(perf.checksCount).toBe(AUDIT_CHECKS.filter((c) => c.report === "performance" && !c.informational).length);
  });
});

describe("showLinksCaution", () => {
  const maillage = buildReportChecks("maillage", [], []);
  const robots = buildReportChecks("robots", [], []);
  it("jamais si les liens ne sont pas plafonnés", () => {
    expect(showLinksCaution("maillage", maillage, false)).toBe(false);
  });
  it("toujours dans Maillage interne, et là où un contrôle de liens apparaît", () => {
    expect(showLinksCaution("maillage", [], true)).toBe(true);
    expect(showLinksCaution("exploration", buildReportChecks("exploration", [], []), true)).toBe(true); // page-too-deep lit les liens
    expect(showLinksCaution(null, [], true)).toBe(false);
  });
  it("un rapport sans contrôle de liens n'a pas la mise en garde", () => {
    expect(robots.some((c) => c.usesLinks)).toBe(false);
    expect(showLinksCaution("robots", robots, true)).toBe(false);
  });
  it("texte exact", () => {
    expect(LINKS_TRUNCATED_TEXT).toBe("Le robot n'a conservé qu'une partie des liens de certaines pages : ces contrôles sont à lire avec prudence.");
  });
});

describe("répartitions", () => {
  it("temps de réponse : quatre tranches, tons, total", () => {
    const v = responseTimeToView([
      { id: "a", label: "A", count: 5 },
      { id: "b", label: "B", count: 3 },
      { id: "c", label: "C", count: 2 },
      { id: "d", label: "D", count: 1 },
    ]);
    expect(v.buckets.map((b) => b.tone)).toEqual(["good", "good", "warn", "bad"]);
    expect(v.total).toBe(11);
    expect(responseTimeToView([]).total).toBe(0);
  });
  it("profondeur : regroupe à partir de 5, ignore absent et négatif", () => {
    const v = depthGroupsToView([{ value: 0, count: 1 }, { value: 5, count: 2 }, { value: 9, count: 3 }, { value: null, count: 4 }, { value: -1, count: 5 }]);
    expect(v.buckets.map((b) => b.count)).toEqual([1, 0, 0, 0, 0, 5]);
    expect(v.total).toBe(6);
  });
  it("codes HTTP : familles et « sans réponse »", () => {
    const v = statusGroupsToView([{ value: 200, count: 10 }, { value: 204, count: 1 }, { value: 301, count: 2 }, { value: 404, count: 3 }, { value: 503, count: 4 }, { value: null, count: 5 }, { value: 700, count: 1 }]);
    expect(v.buckets.map((b) => b.count)).toEqual([11, 2, 3, 4, 6]);
    expect(v.total).toBe(26);
  });
  it("types de données structurées : tri, limite, reste compté", () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ type: `T${i}`, count: i + 1 }));
    const v = schemaTypesToView([...rows, { type: "", count: 9 }, { type: "Zéro", count: 0 }], 12);
    expect(v.rows).toHaveLength(12);
    expect(v.rows[0]).toEqual({ type: "T14", count: 15 });
    expect(v.hiddenTypes).toBe(3);
    expect(v.max).toBe(15);
    expect(schemaTypesToView([]).rows).toEqual([]);
    expect(schemaBarWidth(5, 10)).toBe(50);
    expect(schemaBarWidth(5, 0)).toBe(0);
  });
});
