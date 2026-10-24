import { describe, expect, it } from "vitest";
import { activeAuditTab, AUDIT_TABS } from "./audit-tabs-logic";

describe("AUDIT_TABS", () => {
  it("sept sous-onglets dans l'ordre", () => {
    expect(AUDIT_TABS.map((t) => t.id)).toEqual(["vue-ensemble", "problemes", "pages", "rapports", "comparaison", "vitesse", "donnees-structurees"]);
    expect(AUDIT_TABS.map((t) => t.label)).toEqual(["Vue d'ensemble", "Problèmes", "Explorateur de pages", "Rapports thématiques", "Comparaison", "Vitesse", "Données structurées"]);
  });
  it("href : la vue d'ensemble est la racine d'Audit, les autres ont leur segment", () => {
    expect(AUDIT_TABS.map((t) => t.href("abc"))).toEqual([
      "/seo/abc/audit",
      "/seo/abc/audit/problemes",
      "/seo/abc/audit/pages",
      "/seo/abc/audit/rapports",
      "/seo/abc/audit/comparaison",
      "/seo/abc/audit/vitesse",
      "/seo/abc/audit/donnees-structurees",
    ]);
  });
  it("href encode l'identifiant du site", () => {
    expect(AUDIT_TABS[1].href("a b")).toBe("/seo/a%20b/audit/problemes");
  });
});

describe("activeAuditTab", () => {
  it("racine : vue d'ensemble, avec ou sans barre finale", () => {
    expect(activeAuditTab("/seo/abc/audit")).toBe("vue-ensemble");
    expect(activeAuditTab("/seo/abc/audit/")).toBe("vue-ensemble");
  });
  it("chaque segment active son onglet", () => {
    for (const t of AUDIT_TABS.slice(1)) expect(activeAuditTab(t.href("abc"))).toBe(t.id);
  });
  it("sous-chemins profonds : l'onglet parent reste actif", () => {
    expect(activeAuditTab("/seo/abc/audit/pages/xyz")).toBe("pages");
    expect(activeAuditTab("/seo/abc/audit/pages/xyz/")).toBe("pages");
    expect(activeAuditTab("/seo/abc/audit/problemes/a/b")).toBe("problemes");
    expect(activeAuditTab("/seo/abc/audit/donnees-structurees/page")).toBe("donnees-structurees");
  });
  it("segment inconnu : vue d'ensemble", () => {
    expect(activeAuditTab("/seo/abc/audit/inconnu")).toBe("vue-ensemble");
  });
  it("chemin hors d'Audit : null", () => {
    expect(activeAuditTab("/seo/abc")).toBeNull();
    expect(activeAuditTab("/seo/abc/positions/pages")).toBeNull();
    expect(activeAuditTab("/seo/abc/auditeur")).toBeNull();
    expect(activeAuditTab("/seo")).toBeNull();
    expect(activeAuditTab("/ailleurs/abc/audit")).toBeNull();
  });
});
