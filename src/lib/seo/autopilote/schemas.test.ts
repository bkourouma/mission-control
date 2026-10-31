import { describe, expect, it } from "vitest";
import { globalPolicyPatchSchema, keyPagesForeignHostError, normalizeVerifierReport, sitePolicyPatchSchema, verifierReportSchema } from "./schemas";

const premierMessage = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues[0]?.message ?? "";

describe("globalPolicyPatchSchema", () => {
  it("accepte un patch partiel, vide compris", () => {
    expect(globalPolicyPatchSchema.safeParse({}).success).toBe(true);
    expect(globalPolicyPatchSchema.safeParse({ maxMergesPerDay: 0, authMode: "API", apiUntil: "2026-12-01" }).success).toBe(true);
  });

  it("refuse EXTERNAL_MANUAL dans autoApproveKinds", () => {
    const r = globalPolicyPatchSchema.safeParse({ autoApproveKinds: ["CODE", "EXTERNAL_MANUAL"] });
    expect(r.success).toBe(false);
    expect(premierMessage(r)).toContain("jamais");
  });

  it("dédoublonne les listes et refuse une valeur inconnue", () => {
    const r = globalPolicyPatchSchema.parse({ autoApprovePriorities: ["HIGH", "HIGH", "MEDIUM"] });
    expect(r.autoApprovePriorities).toEqual(["HIGH", "MEDIUM"]);
    expect(globalPolicyPatchSchema.safeParse({ autoApprovePriorities: ["URGENT"] }).success).toBe(false);
    expect(globalPolicyPatchSchema.safeParse({ autoApproveKinds: [] }).success).toBe(true);
  });

  it("respecte les bornes numériques", () => {
    for (const bad of [{ maxApprovalsPerDay: -1 }, { maxApprovalsPerDay: 51 }, { maxOpenPrs: 0 }, { maxOpenPrs: 31 }, { maxMergesPerDay: 21 }, { maxMergesPerDay: 1.5 }, { siteMonthlyBudgetUsd: 0 }, { monthlyBudgetUsd: 2001 }, { deployTimeoutMinutes: 4 }, { postDeploySettleSeconds: 901 }, { eventMinIntervalMinutes: 0 }, { weeklyAnalysisIntervalDays: 31 }]) {
      expect(globalPolicyPatchSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    for (const ok of [{ maxApprovalsPerDay: 0 }, { maxApprovalsPerDay: 50 }, { maxOpenPrs: 1 }, { maxMergesPerDay: 20 }, { monthlyBudgetUsd: 2000 }, { siteMonthlyBudgetUsd: 1.5 }]) {
      expect(globalPolicyPatchSchema.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
    }
  });

  it("valide le mode d'authentification et la date", () => {
    expect(globalPolicyPatchSchema.safeParse({ authMode: "AUTRE" }).success).toBe(false);
    expect(globalPolicyPatchSchema.safeParse({ apiUntil: "16/11/2026" }).success).toBe(false);
    expect(globalPolicyPatchSchema.safeParse({ apiUntil: "2026-13-45" }).success).toBe(false);
  });

  it("refuse les jours qui n'existent pas dans le mois (aller-retour de la date)", () => {
    for (const apiUntil of ["2026-02-30", "2026-02-31", "2026-04-31", "2026-02-29"]) {
      expect(globalPolicyPatchSchema.safeParse({ apiUntil }).success, apiUntil).toBe(false);
    }
    for (const apiUntil of ["2026-11-16", "2028-02-29", "2026-04-30"]) {
      expect(globalPolicyPatchSchema.safeParse({ apiUntil }).success, apiUntil).toBe(true);
    }
  });

  it("refuse les motifs de chemin vides, absolus ou remontants", () => {
    for (const bad of ["", "   ", "/etc/passwd", "C:\\Windows", "c:/x", "../secret", "a/../b", "a\nb"]) {
      expect(globalPolicyPatchSchema.safeParse({ protectedPaths: [bad] }).success, JSON.stringify(bad)).toBe(false);
    }
    expect(globalPolicyPatchSchema.parse({ protectedPaths: [" docs/** ", "docs/**", "**/*.pem"] }).protectedPaths).toEqual(["docs/**", "**/*.pem"]);
  });

  it("refuse null et les champs inconnus (strict)", () => {
    expect(globalPolicyPatchSchema.safeParse({ maxOpenPrs: null }).success).toBe(false);
    expect(globalPolicyPatchSchema.safeParse({ enabled: null }).success).toBe(false);
    expect(globalPolicyPatchSchema.safeParse({ inconnu: 1 }).success).toBe(false);
    expect(globalPolicyPatchSchema.safeParse({ editorialRulesPaths: [] }).success).toBe(false);
  });

  it("les messages sont en français", () => {
    expect(premierMessage(globalPolicyPatchSchema.safeParse({ maxOpenPrs: 99 }))).toBe("Propositions ouvertes : 30 au maximum.");
  });
});

describe("keyPagesForeignHostError", () => {
  it("refuse une adresse d'un autre hôte avec un message français", () => {
    const msg = keyPagesForeignHostError("exemple.com", ["/", "https://autre.com/page"]);
    expect(msg).toContain("n'appartient pas au site (exemple.com)");
    expect(msg).toContain("Indiquez un chemin du site");
    expect(keyPagesForeignHostError("exemple.com", ["https://exemple.com.pirate.net/"])).not.toBeNull();
  });

  it("accepte chemins, même hôte avec ou sans www, casse et port implicite", () => {
    expect(keyPagesForeignHostError("Exemple.com", ["/", "/tarifs", "https://WWW.exemple.com/a", "http://exemple.com:80/b"])).toBeNull();
    expect(keyPagesForeignHostError("www.exemple.com", ["https://exemple.com/a"])).toBeNull();
    expect(keyPagesForeignHostError("exemple.com", null)).toBeNull();
  });
});

describe("sitePolicyPatchSchema", () => {
  it("accepte null (hérite) sur chaque champ", () => {
    const tout = {
      enabled: null, mergeEnabled: null, autoApproveKinds: null, autoApproveSources: null, autoApprovePriorities: null, autoApproveEfforts: null,
      maxApprovalsPerDay: null, maxOpenPrs: null, maxMergesPerDay: null, monthlyBudgetUsd: null, weeklyAnalysis: null,
      protectedPaths: null, editorialRulesPaths: null, keyPages: null, deployWorkflow: null,
    };
    expect(sitePolicyPatchSchema.safeParse(tout).success).toBe(true);
  });

  it("refuse EXTERNAL_MANUAL, les motifs invalides et les champs inconnus", () => {
    expect(sitePolicyPatchSchema.safeParse({ autoApproveKinds: ["EXTERNAL_MANUAL"] }).success).toBe(false);
    expect(sitePolicyPatchSchema.safeParse({ protectedPaths: ["../x"] }).success).toBe(false);
    expect(sitePolicyPatchSchema.safeParse({ editorialRulesPaths: ["/abs.md"] }).success).toBe(false);
    expect(sitePolicyPatchSchema.safeParse({ siteMonthlyBudgetUsd: 3 }).success).toBe(false);
  });

  it("pages clés : chemin du site ou adresse http(s) seulement", () => {
    expect(sitePolicyPatchSchema.safeParse({ keyPages: ["/", "/tarifs", "https://exemple.com/a"] }).success).toBe(true);
    expect(sitePolicyPatchSchema.safeParse({ keyPages: ["tarifs"] }).success).toBe(false);
    for (const bad of ["ftp://exemple.com/a", "javascript:alert(1)", "file:///etc/passwd", "//autre.com/x"]) {
      expect(sitePolicyPatchSchema.safeParse({ keyPages: [bad] }).success, bad).toBe(false);
    }
    expect(sitePolicyPatchSchema.safeParse({ keyPages: Array.from({ length: 21 }, (_, i) => `/p${i}`) }).success).toBe(false);
  });

  it("deployWorkflow : texte non vide ou null", () => {
    expect(sitePolicyPatchSchema.safeParse({ deployWorkflow: "deploy.yml" }).success).toBe(true);
    expect(sitePolicyPatchSchema.safeParse({ deployWorkflow: "  " }).success).toBe(false);
  });

  it("budget du site borné", () => {
    expect(sitePolicyPatchSchema.safeParse({ monthlyBudgetUsd: 0 }).success).toBe(false);
    expect(sitePolicyPatchSchema.safeParse({ monthlyBudgetUsd: 2001 }).success).toBe(false);
    expect(sitePolicyPatchSchema.safeParse({ monthlyBudgetUsd: 25 }).success).toBe(true);
  });
});

describe("verifierReportSchema et normalizeVerifierReport", () => {
  it("accepte un verdict OK minimal avec valeurs par défaut", () => {
    const r = verifierReportSchema.parse({ verdict: "OK" });
    expect(r).toEqual({ verdict: "OK", summary: "", reasons: [], claims: [] });
    expect(normalizeVerifierReport(r).verdict).toBe("OK");
  });

  it("rejette un verdict invalide ou absent", () => {
    expect(verifierReportSchema.safeParse({ verdict: "PEUT-ETRE" }).success).toBe(false);
    expect(verifierReportSchema.safeParse({ verdict: "ok" }).success).toBe(false);
    expect(verifierReportSchema.safeParse({ summary: "x" }).success).toBe(false);
  });

  it("un OK assorti d'un motif devient REFUS", () => {
    const r = verifierReportSchema.parse({ verdict: "OK", reasons: [{ code: "INVENTED_PRICE", message: "Prix inventé" }] });
    expect(normalizeVerifierReport(r).verdict).toBe("REFUS");
  });

  it("un REFUS reste REFUS, même sans motif", () => {
    expect(normalizeVerifierReport(verifierReportSchema.parse({ verdict: "REFUS" })).verdict).toBe("REFUS");
  });

  it("un code inconnu devient OTHER", () => {
    const r = verifierReportSchema.parse({ verdict: "REFUS", reasons: [{ code: "MAUVAIS", message: "x" }, { code: "LEGAL_CONTENT", message: "y" }] });
    expect(r.reasons.map((x) => x.code)).toEqual(["OTHER", "LEGAL_CONTENT"]);
  });

  it("borne et rogne les textes", () => {
    const r = verifierReportSchema.parse({
      verdict: "REFUS",
      summary: `  ${"a".repeat(2_000)}  `,
      reasons: [{ code: "OTHER", message: "b".repeat(900), file: "f".repeat(500) }],
      claims: [{ text: "c".repeat(400) }],
    });
    expect(r.summary).toHaveLength(1_000);
    expect(r.reasons[0]!.message).toHaveLength(500);
    expect(r.reasons[0]!.file).toHaveLength(300);
    expect(r.claims[0]).toEqual({ text: "c".repeat(300), source: null });
  });

  it("limite le nombre de motifs", () => {
    const reasons = Array.from({ length: 31 }, () => ({ code: "OTHER", message: "x" }));
    expect(verifierReportSchema.safeParse({ verdict: "REFUS", reasons }).success).toBe(false);
  });
});
