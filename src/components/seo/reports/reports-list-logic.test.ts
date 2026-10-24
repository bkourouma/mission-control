import { describe, expect, it } from "vitest";
import { MAX_REPORTS_PER_SITE } from "@/lib/seo/reports/types";
import {
  TEMPLATE_CHOICES,
  blocksLabel,
  canCreateMore,
  defaultNameFor,
  editName,
  formatDueAt,
  initialCreateDraft,
  quotaLabel,
  recipientsLabel,
  selectTemplate,
  validateCreate,
} from "./reports-list-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

describe("formatDueAt", () => {
  it("formate l'échéance en français", () => {
    expect(norm(formatDueAt(new Date(2026, 9, 5, 7, 0).toISOString()))).toBe("lundi 5 octobre 2026 à 07 h 00");
  });
  it("sans échéance ou texte illisible", () => {
    expect(formatDueAt(null)).toBe("Pas d'envoi planifié");
    expect(formatDueAt("pas une date")).toBe("Pas d'envoi planifié");
  });
});

describe("libellés et quota", () => {
  it("accorde les pluriels", () => {
    expect(blocksLabel(1)).toBe("1 bloc");
    expect(blocksLabel(14)).toBe("14 blocs");
    expect(recipientsLabel(0)).toBe("Aucun destinataire");
    expect(recipientsLabel(2)).toBe("2 destinataires");
  });
  it("compteur et limite", () => {
    expect(quotaLabel(3)).toBe("3 sur 20 rapports");
    expect(canCreateMore(MAX_REPORTS_PER_SITE - 1)).toBe(true);
    expect(canCreateMore(MAX_REPORTS_PER_SITE)).toBe(false);
  });
});

describe("modèles et création", () => {
  it("6 modèles prêts puis le personnalisé", () => {
    expect(TEMPLATE_CHOICES).toHaveLength(7);
    expect(TEMPLATE_CHOICES[5].id).toBe("content");
    expect(TEMPLATE_CHOICES[6].id).toBe("custom");
    expect(TEMPLATE_CHOICES.every((c) => c.name && c.description && c.scheduleText)).toBe(true);
  });
  it("le nom suit le modèle tant qu'il n'est pas modifié", () => {
    let d = initialCreateDraft();
    expect(d.name).toBe(defaultNameFor("monthly"));
    d = selectTemplate(d, "gsc");
    expect(d.name).toBe("Search Console");
    d = editName(d, "Mon rapport");
    d = selectTemplate(d, "audit");
    expect(d.name).toBe("Mon rapport");
    expect(d.template).toBe("audit");
  });
  it("valide le nom avec le schéma du contrat", () => {
    expect(validateCreate({ name: "   ", template: "custom" })).toEqual({ ok: false, message: "Le nom est obligatoire." });
    expect(validateCreate({ name: "x".repeat(121), template: "custom" }).ok).toBe(false);
    const ok = validateCreate({ name: "  Mensuel  ", template: "monthly" });
    expect(ok.ok && ok.input.name).toBe("Mensuel");
    expect(ok.ok && ok.input.template).toBe("monthly");
  });
});
