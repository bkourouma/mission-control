import { describe, expect, it } from "vitest";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import { buildEnabledPatch, buildRenamePatch, buildSeverityPatch, counterText, customCheckPagesHref, customCheckToView, customCheckUrl, filterToSentence, updatedLabel } from "./custom-checks-logic";
import { DTO_BROKEN, DTO_NESTED, DTO_SIMPLE } from "./fixtures-custom-checks";

describe("customCheckToView", () => {
  it("convertit les dates en ISO et préfixe l'identifiant", () => {
    const v = customCheckToView(DTO_SIMPLE);
    expect(v.checkId).toBe("custom:c1");
    expect(v.updatedAt).toBe("2026-10-12T09:30:00.000Z");
    expect(v.filterSummary).toBe("Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui");
  });

  it("garde filterError et n'invente aucune phrase", () => {
    const v = customCheckToView(DTO_BROKEN);
    expect(v.filterError).toBe("Champ inconnu : « foo ».");
    expect(v.filterSummary).toBeNull();
  });

  it("ne plante pas sur un filtre nul sans erreur", () => {
    expect(customCheckToView({ ...DTO_SIMPLE, filter: null }).filterSummary).toBeNull();
  });
});

describe("filterToSentence", () => {
  it("met les groupes imbriqués entre parenthèses et gère isEmpty", () => {
    expect(filterToSentence(DTO_NESTED.filter)).toBe("Indexable est égal à non ET (Titre est vide OU Longueur du titre est supérieur à 60)");
  });

  it("met les textes entre guillemets français et traite un groupe à un seul enfant sans parenthèses", () => {
    const f: FilterGroup = { combinator: "or", children: [{ field: "url", op: "contains", value: "/blog" }, { combinator: "and", children: [{ field: "lang", op: "isNotEmpty" }] }] };
    expect(filterToSentence(f)).toBe("URL contient « /blog » OU Langue n'est pas vide");
  });

  it("renvoie null pour un filtre absent ou vide", () => {
    expect(filterToSentence(null)).toBeNull();
    expect(filterToSentence({ combinator: "and", children: [] })).toBeNull();
  });
});

describe("corps et adresses", () => {
  it("construit les corps PATCH", () => {
    expect(buildEnabledPatch(false)).toEqual({ ok: true, body: { enabled: false } });
    expect(buildSeverityPatch("WARNING")).toEqual({ ok: true, body: { severity: "WARNING" } });
    expect(buildSeverityPatch("GRAVE").ok).toBe(false);
  });

  it("valide le nom : rogné, non vide, 80 caractères au plus", () => {
    expect(buildRenamePatch("  Mon contrôle ")).toEqual({ ok: true, body: { name: "Mon contrôle" } });
    expect(buildRenamePatch("   ").ok).toBe(false);
    expect(buildRenamePatch("a".repeat(80)).ok).toBe(true);
    expect(buildRenamePatch("a".repeat(81)).ok).toBe(false);
  });

  it("construit les adresses et le compteur", () => {
    expect(customCheckUrl("s1", "c1")).toBe("/api/seo/s1/audit/custom-checks/c1");
    expect(customCheckPagesHref("s1", "custom:c1")).toBe("/seo/s1/audit/problemes?controle=custom:c1");
    expect(counterText(3)).toBe("3 sur 50 contrôles");
    expect(updatedLabel("pas une date")).toBe("—");
    expect(updatedLabel("2026-10-12T09:30:00.000Z")).toContain("2026");
  });
});
