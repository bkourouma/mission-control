import { describe, expect, it } from "vitest";
import { buildVerifierGuidelines, buildVerifierResponseFormat, buildWriterGuidelines, formatPathList, resolveProtectedPaths, resolveRulesPaths } from "./consignes";
import { DEFAULT_EDITORIAL_RULES_PATHS, DEFAULT_PROTECTED_PATHS, VERIFIER_REASON_CODES } from "./types";

describe("consignes éditoriales partagées", () => {
  it("le rédacteur et le vérificateur reçoivent la même règle d'or", () => {
    const w = buildWriterGuidelines();
    const v = buildVerifierGuidelines();
    const golden = "n'affirmez que ce qui figure dans les sources du site";
    expect(w).toContain(golden);
    expect(v).toContain(golden);
    expect(w).toContain("une pull request ne peut pas se servir à elle-même de preuve");
    expect(v).toContain("une pull request ne peut pas se servir à elle-même de preuve");
  });

  it("utilise les fichiers de règles et chemins par défaut, ou ceux du site", () => {
    expect(resolveRulesPaths(undefined)).toEqual([...DEFAULT_EDITORIAL_RULES_PATHS]);
    expect(resolveRulesPaths(["  ", ""])).toEqual([...DEFAULT_EDITORIAL_RULES_PATHS]);
    expect(resolveProtectedPaths([])).toEqual([...DEFAULT_PROTECTED_PATHS]);
    const w = buildWriterGuidelines({ rulesPaths: ["docs/mes-regles.md"], protectedPaths: ["**/devis/**"] });
    expect(w).toContain("docs/mes-regles.md");
    expect(w).toContain("**/devis/**");
    expect(w).not.toContain("src/lib/pricing.ts");
  });

  it("le rédacteur signale l'information manquante au lieu de l'inventer et ne touche pas aux chemins protégés", () => {
    const w = buildWriterGuidelines();
    expect(w).toContain("À confirmer");
    expect(w).toContain("n'écrivez aucune supposition");
    expect(w).toContain("ne touchez jamais");
    expect(w).toContain("renommage, suppression");
    expect(w).toContain("fusionnée automatiquement");
  });

  it("le vérificateur lit les sources sur la branche par défaut, pas dans la PR, et refuse dans le doute", () => {
    const v = buildVerifierGuidelines();
    expect(v).toContain("base/");
    expect(v).toContain("UNSOURCED_CLAIM");
    expect(v).toContain("seule source");
    expect(v).toContain("Dans le doute, REFUS");
    for (const code of VERIFIER_REASON_CODES) expect(v).toContain(code);
  });

  it("le format de réponse exige un JSON seul et borne la taille", () => {
    const f = buildVerifierResponseFormat();
    expect(f).toContain("DERNIER message");
    expect(f).toContain("uniquement un objet JSON");
    expect(f).toContain("4000");
    for (const code of VERIFIER_REASON_CODES) expect(f).toContain(code);
  });

  it("le vérificateur refuse un diff tronqué, un lien symbolique, un sous-module et un changement de type", () => {
    const v = buildVerifierGuidelines();
    expect(v).toContain("[diff tronqué]");
    expect(v).toContain("120000");
    expect(v).toContain("160000");
    expect(v).toContain("Subproject commit");
    expect(v).toContain("statut T");
    expect(v).toContain("Refus automatique");
  });

  it("pathListMax abrège les listes du rédacteur et du vérificateur", () => {
    const many = Array.from({ length: 50 }, (_, i) => `dir${i}/**`);
    for (const text of [buildWriterGuidelines({ protectedPaths: many, rulesPaths: many, pathListMax: 3 }), buildVerifierGuidelines({ protectedPaths: many, rulesPaths: many, pathListMax: 3 })]) {
      expect(text).toContain("dir2/**");
      expect(text).not.toContain("dir3/**");
      expect(text).toContain("… et 47 autres");
    }
  });

  it("formatPathList borne et résume", () => {
    expect(formatPathList(["a", "b", "a"], 5)).toBe("a, b");
    expect(formatPathList(["a", "b", "c"], 2)).toBe("a, b … et 1 autres");
  });
});
