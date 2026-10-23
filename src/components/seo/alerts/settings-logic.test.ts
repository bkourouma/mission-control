import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_ALERT_SETTINGS, type SiteAlertSettings } from "@/lib/seo/alerts/types";
import { RULE_SWITCH_KEYS, diffSettings, parseWholeNumber, settingsToForm } from "./settings-logic";

const saved: SiteAlertSettings = { ...DEFAULT_SITE_ALERT_SETTINGS };

describe("diffSettings", () => {
  it("ne signale rien tant que rien n'a changé", () => {
    const d = diffSettings(saved, settingsToForm(saved));
    expect(d.changed).toBe(false);
    expect(d.canSave).toBe(false);
    expect(d.update).toEqual({});
  });

  it("n'envoie que les champs modifiés, convertis", () => {
    const form = { ...settingsToForm(saved), positionDrop: false, trafficDropPct: "45", priorityTag: " Vedette " };
    const d = diffSettings(saved, form);
    expect(d.canSave).toBe(true);
    expect(d.update).toEqual({ positionDrop: false, trafficDropPct: 45, priorityTag: "vedette" });
  });

  it("« 05 » vaut 5 : pas de modification", () => {
    expect(diffSettings(saved, { ...settingsToForm(saved), positionDropPlaces: "05" }).changed).toBe(false);
  });

  it("l'étiquette en majuscules identique à l'enregistrée n'est pas une modification", () => {
    expect(diffSettings(saved, { ...settingsToForm(saved), priorityTag: "PRIORITAIRE" }).changed).toBe(false);
  });

  it("messages d'erreur du schéma près du champ, enregistrement bloqué", () => {
    const d = diffSettings(saved, {
      ...settingsToForm(saved),
      positionDropPlaces: "0",
      trafficDropPct: "101",
      trafficMinClicks: "abc",
      newKeywordMinImpressions: "",
      priorityTag: "  ",
    });
    expect(d.errors).toEqual({
      positionDropPlaces: "Au moins 1 place.",
      trafficDropPct: "100 % au plus.",
      trafficMinClicks: "Entier attendu.",
      newKeywordMinImpressions: "Saisissez un nombre entier.",
      priorityTag: "L'étiquette est obligatoire.",
    });
    expect(d.changed).toBe(true);
    expect(d.canSave).toBe(false);
    expect(d.update).toEqual({});
  });

  it("couper l'interrupteur général garde les autres valeurs", () => {
    const d = diffSettings(saved, { ...settingsToForm(saved), enabled: false });
    expect(d.update).toEqual({ enabled: false });
  });
});

describe("parseWholeNumber et interrupteurs", () => {
  it("lit les entiers", () => {
    expect(parseWholeNumber(" 12 ")).toEqual({ value: 12 });
    expect(parseWholeNumber("1,5")).toEqual({ error: "Entier attendu." });
  });

  it("le rappel des tâches est présenté à part", () => {
    expect(RULE_SWITCH_KEYS).not.toContain("taskReminders");
    expect(RULE_SWITCH_KEYS).toHaveLength(8);
  });
});
