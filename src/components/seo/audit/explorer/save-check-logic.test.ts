import { describe, expect, it } from "vitest";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import {
  CHECK_NAME_MAX,
  REPORT_OPTIONS,
  buildCreateBody,
  buildPreviewBody,
  checksHref,
  describeFilter,
  disabledReason,
  nameCounter,
  previewMessage,
  previewUrl,
  readPreviewResponse,
  saveErrorMessage,
  validateCheckName,
} from "./save-check-logic";

const simple: FilterGroup = {
  combinator: "and",
  children: [
    { field: "statusCode", op: "gte", value: 400 },
    { field: "indexable", op: "eq", value: true },
  ],
};

describe("describeFilter", () => {
  it("décrit deux conditions ET", () => {
    expect(describeFilter(simple)).toBe("Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui");
  });
  it("met les groupes imbriqués entre parenthèses", () => {
    const f: FilterGroup = {
      combinator: "and",
      children: [
        { field: "indexable", op: "eq", value: false },
        { combinator: "or", children: [{ field: "title", op: "isEmpty" }, { field: "url", op: "contains", value: "/blog" }] },
      ],
    };
    expect(describeFilter(f)).toBe("Indexable est égal à non ET (Titre est vide OU URL contient « /blog »)");
  });
  it("gère une condition seule, un groupe à un enfant et le vide", () => {
    expect(describeFilter({ combinator: "or", children: [{ field: "title", op: "isNotEmpty" }] })).toBe("Titre n'est pas vide");
    expect(describeFilter({ combinator: "and", children: [{ combinator: "or", children: [{ field: "depth", op: "lt", value: 3 }] }] })).toBe("Profondeur est inférieur à 3");
    expect(describeFilter(null)).toBe("");
  });
  it("formate les grands nombres à la française", () => {
    expect(describeFilter({ combinator: "and", children: [{ field: "htmlBytes", op: "gt", value: 1500000 }] })).toMatch(/^Poids du HTML \(octets\) est supérieur à 1\s500\s000$/);
  });
});

describe("validateCheckName", () => {
  it("refuse vide et blancs", () => {
    expect(validateCheckName("").ok).toBe(false);
    expect(validateCheckName("   ").ok).toBe(false);
  });
  it("refuse plus de 80 caractères, accepte 80", () => {
    expect(validateCheckName("a".repeat(CHECK_NAME_MAX + 1)).ok).toBe(false);
    expect(validateCheckName("a".repeat(CHECK_NAME_MAX))).toEqual({ ok: true, name: "a".repeat(CHECK_NAME_MAX) });
  });
  it("retire les espaces de bord", () => {
    expect(validateCheckName("  Mon contrôle ")).toEqual({ ok: true, name: "Mon contrôle" });
  });
  it("compteur", () => {
    expect(nameCounter("abc")).toBe("3 / 80");
  });
});

describe("corps et réponses", () => {
  it("corps de création : rapport vide devient null", () => {
    expect(buildCreateBody({ name: " X ", severity: "WARNING", report: "", filter: simple })).toEqual({ name: "X", severity: "WARNING", report: null, filter: simple });
    expect(buildCreateBody({ name: "X", severity: "ERROR", report: "https", filter: simple }).report).toBe("https");
  });
  it("corps et URL d'aperçu", () => {
    expect(buildPreviewBody(simple)).toEqual({ filter: simple });
    expect(previewUrl("s1", null)).toBe("/api/seo/s1/audit/custom-checks/apercu");
    expect(previewUrl("s1", "a b")).toBe("/api/seo/s1/audit/custom-checks/apercu?audit=a%20b");
  });
  it("lecture de la réponse d'aperçu", () => {
    expect(readPreviewResponse({ audit: "a", matchCount: 12 })).toBe(12);
    expect(readPreviewResponse({ audit: null, matchCount: 0 })).toBe(0);
    expect(readPreviewResponse({ matchCount: "12" })).toBeNull();
    expect(readPreviewResponse(null)).toBeNull();
    expect(readPreviewResponse({ matchCount: -1 })).toBeNull();
  });
  it("messages d'aperçu", () => {
    expect(previewMessage(0)).toBe("Ce contrôle ne signalerait aucune page aujourd'hui, mais il sera appliqué aux prochains audits.");
    expect(previewMessage(1)).toBe("1 page de l'audit correspond à ce filtre");
    expect(previewMessage(42)).toBe("42 pages de l'audit correspondent à ce filtre");
  });
  it("erreurs : message du serveur conservé, sinon générique", () => {
    expect(saveErrorMessage(new Error("Un site compte 50 contrôles personnalisés au plus."))).toBe("Un site compte 50 contrôles personnalisés au plus.");
    expect(saveErrorMessage(new Error("Erreur 500"))).toMatch(/Réessayez/);
    expect(saveErrorMessage("x")).toMatch(/Réessayez/);
  });
  it("options de rapport : 8 rapports + aucun ; lien", () => {
    expect(REPORT_OPTIONS).toHaveLength(9);
    expect(REPORT_OPTIONS[0]).toEqual({ value: "", label: "Aucun rapport" });
    expect(checksHref("s1")).toBe("/seo/s1/audit/problemes");
  });
  it("raison d'inactivité", () => {
    expect(disabledReason(null, "a")).toMatch(/filtre/);
    expect(disabledReason(simple, null)).toMatch(/audit/);
    expect(disabledReason(simple, "a")).toBeNull();
  });
});
