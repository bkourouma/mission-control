import { describe, expect, it } from "vitest";
import { ANALYSIS_RANGE_ITEMS, DEFAULT_ANALYSIS_RANGE, agentMode, auditDate, auditErrorLabel, buildAuditRequestBody, daysLabel, HISTORY_SHOWN, historyView, lastSuccessfulAudit, loadErrorMessage, runningAudit, sortAudits } from "./logic";

type A = { id: string; status: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "STOPPED"; createdAt: string };
const a = (id: string, status: A["status"], day: number): A => ({ id, status, createdAt: `2026-10-${String(day).padStart(2, "0")}T10:00:00.000Z` });

describe("sortAudits", () => {
  it("met la plus récente en premier sans modifier l'entrée", () => {
    const list = [a("a", "SUCCESS", 1), a("c", "FAILED", 3), a("b", "SUCCESS", 2)];
    expect(sortAudits(list).map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(list[0].id).toBe("a");
  });
});

describe("runningAudit / lastSuccessfulAudit", () => {
  const list = [a("1", "SUCCESS", 1), a("2", "FAILED", 2), a("3", "SUCCESS", 3), a("4", "RUNNING", 4)];
  it("trouve l'analyse en cours", () => expect(runningAudit(list)?.id).toBe("4"));
  it("compte une analyse en file comme en cours", () => expect(runningAudit([a("q", "QUEUED", 1)])?.id).toBe("q"));
  it("ignore les analyses terminées", () => expect(runningAudit(list.slice(0, 3))).toBeUndefined());
  it("choisit la dernière réussie, pas la dernière tout court", () => expect(lastSuccessfulAudit(list.slice(0, 2).concat(a("9", "FAILED", 9)))?.id).toBe("1"));
  it("renvoie undefined sans réussite", () => expect(lastSuccessfulAudit([a("f", "FAILED", 1)])).toBeUndefined());
});

describe("historyView", () => {
  const many = Array.from({ length: 7 }, (_, i) => a(String(i), "SUCCESS", i + 1));
  it("limite aux plus récentes", () => {
    const v = historyView(many, false);
    expect(v.shown).toHaveLength(HISTORY_SHOWN);
    expect(v.shown[0].id).toBe("6");
    expect(v.hidden).toBe(3);
    expect(v.toggleLabel).toBe("Afficher les 7 dernières");
  });
  it("déplie tout", () => {
    const v = historyView(many, true);
    expect(v.shown).toHaveLength(7);
    expect(v.hidden).toBe(0);
    expect(v.toggleLabel).toBe("Réduire");
  });
  it("n'offre pas de bouton quand tout tient", () => expect(historyView(many.slice(0, 4), false).toggleLabel).toBeNull());
  it("gère la liste vide", () => expect(historyView([], false)).toEqual({ shown: [], hidden: 0, toggleLabel: null }));
});

describe("libellés", () => {
  it("auditDate préfère la fin", () => {
    expect(auditDate({ createdAt: "c", finishedAt: "f" })).toBe("f");
    expect(auditDate({ createdAt: "c", finishedAt: null })).toBe("c");
  });
  it("auditErrorLabel ignore le vide", () => {
    expect(auditErrorLabel("  ")).toBeNull();
    expect(auditErrorLabel(null)).toBeNull();
    expect(auditErrorLabel(" boom ")).toBe("boom");
  });
  it("loadErrorMessage ne renvoie jamais un message vide", () => {
    expect(loadErrorMessage(new Error("Oups"))).toBe("Oups");
    expect(loadErrorMessage(new Error(" "))).toMatch(/pas pu/);
    expect(loadErrorMessage("x")).toMatch(/pas pu/);
  });
});

describe("agentMode", () => {
  it("demande de relier Umami en premier", () => expect(agentMode({ linked: false, archived: true, running: true })).toBe("unlinked"));
  it("suit l'analyse en cours même si le site est archivé", () => expect(agentMode({ linked: true, archived: true, running: true })).toBe("running"));
  it("lecture seule si archivé", () => expect(agentMode({ linked: true, archived: true, running: false })).toBe("archived"));
  it("prêt sinon", () => expect(agentMode({ linked: true, archived: false, running: false })).toBe("ready"));
});

describe("période d'analyse", () => {
  it("propose 7, 30 et 90 jours, jamais 24 heures", () => {
    expect(ANALYSIS_RANGE_ITEMS.map((i) => i.value)).toEqual(["7d", "30d", "90d"]);
    expect(ANALYSIS_RANGE_ITEMS.map((i) => i.label)).toEqual(["7 jours", "30 jours", "90 jours"]);
  });
  it("écrit « jour(s) » en toutes lettres, jamais « j » (règle unique de l'Agent)", () => {
    expect(daysLabel(1)).toBe("1 jour");
    expect(daysLabel(28)).toBe("28 jours");
    for (const i of ANALYSIS_RANGE_ITEMS) expect(i.label).toMatch(/^\d+ jours?$/);
  });
  it("le corps du POST de l'analyse contient la période choisie, valide", () => {
    for (const item of ANALYSIS_RANGE_ITEMS) expect(buildAuditRequestBody(item.value)).toEqual({ range: item.value });
    expect(buildAuditRequestBody("90d")).toEqual({ range: "90d" });
    expect(Object.keys(buildAuditRequestBody("30d"))).toContain("range");
  });
  it("une période inconnue ou absente retombe sur la période par défaut", () => {
    for (const bad of ["24h", "1y", "", undefined, null, 7]) expect(buildAuditRequestBody(bad)).toEqual({ range: DEFAULT_ANALYSIS_RANGE });
  });
  it("garde 7 jours par défaut, comme l'ancien écran", () => {
    expect(DEFAULT_ANALYSIS_RANGE).toBe("7d");
    expect(ANALYSIS_RANGE_ITEMS.some((i) => i.value === DEFAULT_ANALYSIS_RANGE)).toBe(true);
  });
});
