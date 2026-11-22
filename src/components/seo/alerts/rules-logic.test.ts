import { describe, expect, it } from "vitest";
import type { SeoAlertRuleDto } from "@/lib/seo/alerts/types";
import {
  RULE_LIMIT_MESSAGE,
  buildRuleCreate,
  buildRuleUpdate,
  emptyRuleForm,
  previewRule,
  ruleFormChanged,
  ruleLimit,
  ruleTargetText,
  ruleToForm,
  upsertRule,
  withTarget,
} from "./rules-logic";

const keywords = [
  { id: "k1", keyword: "velo route" },
  { id: "k2", keyword: "velo ville" },
];
const rule: SeoAlertRuleDto = {
  id: "r1", siteId: "s", name: "Ma règle", target: "keyword", keywordId: "k1", tag: null, condition: "drop", threshold: 5, device: "mobile",
  enabled: true, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("buildRuleCreate", () => {
  it("construit une entrée valide", () => {
    const r = buildRuleCreate({ ...emptyRuleForm(), name: " Test ", keywordId: "k1", threshold: "7", device: "" });
    expect(r).toEqual({ ok: true, input: { name: "Test", target: "keyword", keywordId: "k1", tag: null, condition: "drop", threshold: 7, device: null, enabled: true } });
  });

  it("messages français près des champs", () => {
    const r = buildRuleCreate({ ...emptyRuleForm(), name: "", threshold: "101" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual({ name: "Le nom est obligatoire.", keywordId: "Choisissez un mot-clé.", threshold: "100 au plus." });
  });

  it("seuil vide : le mot-clé non choisi est signalé en même temps", () => {
    const r = buildRuleCreate({ ...emptyRuleForm(), name: "x", threshold: "" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toEqual({ keywordId: "Choisissez un mot-clé.", threshold: "Saisissez un seuil entre 1 et 100." });
    const t = buildRuleCreate({ ...emptyRuleForm(), name: "x", target: "tag", threshold: "" });
    expect(!t.ok && t.errors.tag).toBe("Choisissez une étiquette.");
  });

  it("seuil non entier ou vide", () => {
    const a = buildRuleCreate({ ...emptyRuleForm(), name: "x", keywordId: "k1", threshold: "2,5" });
    const b = buildRuleCreate({ ...emptyRuleForm(), name: "x", keywordId: "k1", threshold: "" });
    expect(!a.ok && a.errors.threshold).toBe("Entier attendu.");
    expect(!b.ok && b.errors.threshold).toBe("Saisissez un seuil entre 1 et 100.");
  });

  it("cible étiquette : le mot-clé est vidé, l'étiquette passe en minuscules", () => {
    const form = withTarget({ ...emptyRuleForm(), name: "t", keywordId: "k1" }, "tag");
    expect(form.keywordId).toBe("");
    const r = buildRuleCreate({ ...form, tag: "Blog" });
    expect(r.ok && r.input).toMatchObject({ target: "tag", keywordId: null, tag: "blog" });
  });
});

describe("buildRuleUpdate", () => {
  it("rien de changé : pas d'entrée", () => {
    const r = buildRuleUpdate(rule, ruleToForm(rule));
    expect(r).toEqual({ ok: false, errors: { form: "Aucune modification à enregistrer." } });
    expect(ruleFormChanged(rule, ruleToForm(rule))).toBe(false);
  });

  it("n'envoie que les champs modifiés", () => {
    const r = buildRuleUpdate(rule, { ...ruleToForm(rule), threshold: "8", device: "", enabled: false });
    expect(r).toEqual({ ok: true, input: { threshold: 8, device: null, enabled: false } });
  });

  it("changement de cible : nouveau champ envoyé, ancien mis à null", () => {
    const r = buildRuleUpdate(rule, { ...withTarget(ruleToForm(rule), "tag"), tag: "blog" });
    expect(r).toEqual({ ok: true, input: { target: "tag", keywordId: null, tag: "blog" } });
  });

  it("changement de cible sans choix : erreur près du champ", () => {
    const form = withTarget(ruleToForm(rule), "tag");
    const r = buildRuleUpdate(rule, form);
    expect(!r.ok && r.errors.tag).toBe("Choisissez une étiquette.");
    expect(ruleFormChanged(rule, form)).toBe(true);
  });

  it("seul le mot-clé change", () => {
    expect(buildRuleUpdate(rule, { ...ruleToForm(rule), keywordId: "k2" })).toEqual({ ok: true, input: { keywordId: "k2" } });
  });

  it("nom vide refusé", () => {
    const r = buildRuleUpdate(rule, { ...ruleToForm(rule), name: " " });
    expect(!r.ok && r.errors.name).toBe("Le nom est obligatoire.");
  });
});

describe("aperçu, libellés, limite", () => {
  it("phrase et cible à la frappe", () => {
    const p = previewRule({ ...emptyRuleForm(), keywordId: "k1", threshold: "5", device: "mobile" }, keywords);
    expect(p).toEqual({ sentence: "Perd 5 places ou plus (mobile)", targetText: "pour le mot-clé « velo route »" });
    expect(previewRule({ ...emptyRuleForm(), threshold: "x" }, keywords)).toEqual({ sentence: null, targetText: "pour le mot-clé (à choisir)" });
    expect(previewRule({ ...emptyRuleForm(), target: "tag", tag: "Blog", condition: "enter_top", threshold: "10" }, keywords)).toEqual({
      sentence: "Entre dans le top 10",
      targetText: "pour les mots-clés de l'étiquette « blog »",
    });
  });

  it("cible lisible", () => {
    expect(ruleTargetText(rule, keywords)).toBe("Un mot-clé : velo route");
    expect(ruleTargetText({ target: "tag", keywordId: null, tag: "blog" }, keywords)).toBe("Les mots-clés d'une étiquette : blog");
  });

  it("limite de 10 règles", () => {
    expect(ruleLimit(3)).toMatchObject({ label: "3 sur 10 règles", canAdd: true, reason: null });
    const full = ruleLimit(10);
    expect(full.canAdd).toBe(false);
    expect(full.reason).toContain(RULE_LIMIT_MESSAGE);
  });

  it("upsertRule garde l'ordre", () => {
    const b = { ...rule, id: "r2" };
    expect(upsertRule([rule, b], { ...rule, name: "Neuf" }).map((r) => r.name)).toEqual(["Neuf", "Ma règle"]);
    expect(upsertRule([rule], b)).toHaveLength(2);
  });
});
