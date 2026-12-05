import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { DEFAULT_SITE_ALERT_SETTINGS, alertRuleCreateSchema } from "@/lib/seo/alerts/types";
import { createDemoAlertSettingsApi } from "./demo-alert-settings";

const NOW = new Date("2026-03-02T09:00:00.000Z");
const valid = { name: "Nouvelle", target: "keyword" as const, keywordId: "kw-velo-ville", condition: "gain" as const, threshold: 3, enabled: true };

/** Statut et message de l'ApiError levée, ou null si la promesse réussit. */
async function failure(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e instanceof ApiError ? { status: e.status, message: e.message } : e;
  }
  return null;
}

describe("démonstration des alertes par e-mail", () => {
  it("désactivées par défaut ; enregistrement validé comme le serveur", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    expect(await api.getEmailSettings()).toEqual({ enabled: false, to: null });
    expect(await failure(api.saveEmailSettings({ enabled: true }))).toEqual({ status: 400, message: "Indiquez une adresse e-mail valide pour recevoir les alertes." });
    expect(await failure(api.saveEmailSettings({ to: "pas une adresse" }))).toMatchObject({ status: 400 });
    expect(await api.saveEmailSettings({ enabled: true, to: " Moi@Exemple.COM " })).toEqual({ enabled: true, to: "moi@exemple.com" });
    expect(await api.getEmailSettings()).toEqual({ enabled: true, to: "moi@exemple.com" });
    expect(await createDemoAlertSettingsApi({ now: NOW }).getEmailSettings()).toEqual({ enabled: false, to: null });
  });
});

describe("démonstration des réglages", () => {
  it("réglages initiaux = valeurs par défaut, copies indépendantes", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    const s = await api.getSettings();
    expect(s).toEqual(DEFAULT_SITE_ALERT_SETTINGS);
    s.enabled = false;
    expect((await api.getSettings()).enabled).toBe(true);
  });

  it("enregistre une mise à jour partielle (étiquette en minuscules) et renvoie les réglages complets", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    const s = await api.saveSettings({ trafficDropPct: 40, priorityTag: "Vedette" });
    expect(s).toMatchObject({ trafficDropPct: 40, priorityTag: "vedette", positionDropPlaces: 5 });
    expect(await api.getSettings()).toEqual(s);
  });

  it("refuse un réglage invalide par ApiError(400) avec un message français", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    expect(await failure(api.saveSettings({ positionDropPlaces: 0 }))).toEqual({ status: 400, message: "Au moins 1 place." });
    expect(await failure(api.saveSettings({}))).toEqual({ status: 400, message: "Aucun réglage à enregistrer." });
  });

  it("l'état est propre à chaque instance", async () => {
    const a = createDemoAlertSettingsApi({ now: NOW });
    const b = createDemoAlertSettingsApi({ now: NOW });
    await a.saveSettings({ enabled: false });
    expect((await b.getSettings()).enabled).toBe(true);
  });

  it("méthodes utilisables une fois étalées (sans this)", async () => {
    const spread = { ...createDemoAlertSettingsApi({ now: NOW }) };
    expect((await spread.listRules()).length).toBe(3);
  });
});

describe("démonstration des règles", () => {
  it("trois règles valides de départ (mot-clé, étiquette, désactivée), reproductibles", async () => {
    const rules = await createDemoAlertSettingsApi({ now: NOW }).listRules();
    expect(rules).toHaveLength(3);
    expect(rules.map((r) => r.target)).toEqual(["keyword", "tag", "tag"]);
    expect(rules.map((r) => r.enabled)).toEqual([true, true, false]);
    expect(await createDemoAlertSettingsApi({ now: NOW }).listRules()).toEqual(rules);
    for (const r of rules) {
      const input = { name: r.name, target: r.target, keywordId: r.keywordId, tag: r.tag, condition: r.condition, threshold: r.threshold, device: r.device, enabled: r.enabled };
      expect(alertRuleCreateSchema.safeParse(input).success).toBe(true);
    }
  });

  it("8 mots-clés et 4 étiquettes", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    expect(await api.listKeywordChoices()).toHaveLength(8);
    expect(await api.listTagChoices()).toHaveLength(4);
  });

  it("crée, modifie, supprime ; renvoie des copies", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    const created = await api.createRule(valid);
    expect(created).toMatchObject({ name: "Nouvelle", keywordId: "kw-velo-ville", tag: null, device: null });
    created.name = "Altérée";
    const updated = await api.updateRule(created.id, { target: "tag", tag: "Local", threshold: 9 });
    expect(updated).toMatchObject({ name: "Nouvelle", target: "tag", keywordId: null, tag: "local", threshold: 9 });
    await api.deleteRule(created.id);
    expect(await api.listRules()).toHaveLength(3);
  });

  it("valide les entrées", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    expect(await failure(api.createRule({ ...valid, name: "" }))).toEqual({ status: 400, message: "Le nom est obligatoire." });
    expect(await failure(api.createRule({ ...valid, keywordId: "inconnu" }))).toMatchObject({ status: 400 });
    expect(await failure(api.updateRule("demo-rule-1", { threshold: 0 }))).toEqual({ status: 400, message: "Au moins 1." });
    expect(await failure(api.updateRule("demo-rule-1", { target: "tag" }))).toEqual({ status: 400, message: "Choisissez une étiquette." });
  });

  it("404 pour une règle inconnue", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    expect(await failure(api.updateRule("x", { enabled: false }))).toEqual({ status: 404, message: "Cette règle n'existe plus." });
    expect(await failure(api.deleteRule("x"))).toMatchObject({ status: 404 });
  });

  it("refuse une onzième règle (409)", async () => {
    const api = createDemoAlertSettingsApi({ now: NOW });
    for (let i = 0; i < 7; i++) await api.createRule({ ...valid, name: `R${i}` });
    expect(await api.listRules()).toHaveLength(10);
    expect(await failure(api.createRule(valid))).toEqual({ status: 409, message: "Vous avez atteint la limite de 10 règles personnalisées." });
    await api.deleteRule("demo-rule-1");
    expect((await api.createRule(valid)).id).toBeTruthy();
  });
});
