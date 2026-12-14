import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_ALERT_SETTINGS, type SiteAlertSettings } from "@/lib/seo/alerts/types";
import { RULE_SWITCH_KEYS, SETTINGS_NUMBER_META, SETTINGS_THRESHOLDS_BY_SWITCH, diffSettings, parseWholeNumber, settingsToForm } from "./settings-logic";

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

  it("la cannibalisation : interrupteur et seuil enregistrés, seuil rangé sous l'interrupteur", () => {
    const form = { ...settingsToForm(saved), cannibalisation: false, cannibalisationPlaces: "20" };
    expect(form.cannibalisationPlaces).toBe("20");
    expect(settingsToForm(saved).cannibalisationPlaces).toBe("10");
    expect(diffSettings(saved, form).update).toEqual({ cannibalisation: false, cannibalisationPlaces: 20 });
    expect(SETTINGS_THRESHOLDS_BY_SWITCH.cannibalisation).toEqual(["cannibalisationPlaces"]);
    expect(SETTINGS_NUMBER_META.cannibalisationPlaces).toMatchObject({ label: "Places perdues", min: 1, max: 100 });
    expect(diffSettings(saved, { ...settingsToForm(saved), cannibalisationPlaces: "0" }).errors).toEqual({ cannibalisationPlaces: "Au moins 1 place." });
    expect(diffSettings(saved, { ...settingsToForm(saved), cannibalisationPlaces: "101" }).errors).toEqual({ cannibalisationPlaces: "100 places au plus." });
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
    expect(RULE_SWITCH_KEYS).toHaveLength(9);
    expect(RULE_SWITCH_KEYS).toContain("cannibalisation");
  });
});
