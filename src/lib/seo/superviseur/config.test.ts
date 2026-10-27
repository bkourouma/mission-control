import { describe, expect, it } from "vitest";
import { isSupervisorEnabled } from "./config";

function env(vars: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return vars as NodeJS.ProcessEnv;
}

describe("isSupervisorEnabled", () => {
  it("désactive avec false, 0, off, non ou no, quelle que soit la casse et les espaces", () => {
    for (const valeur of ["false", "0", "off", "non", "no", "FALSE", " Off ", "Non"]) {
      expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: valeur }))).toBe(false);
    }
  });

  it("active avec true, 1, on, oui ou yes, quelle que soit la casse et les espaces", () => {
    for (const valeur of ["true", "1", "on", "oui", "yes", "TRUE", " On ", "Oui"]) {
      expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: valeur }))).toBe(true);
    }
  });

  it("est activé quand la variable est absente ou vide hors contexte de test", () => {
    expect(isSupervisorEnabled(env({}))).toBe(true);
    expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: "" }))).toBe(true);
    expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: "   " }))).toBe(true);
    expect(isSupervisorEnabled(env({ NODE_ENV: "production" }))).toBe(true);
  });

  it("une valeur non vide non reconnue désactive (en cas de doute rien ne tourne)", () => {
    for (const valeur of ["faux", "disabled", "désactivé", "false.", "peut-être", "tru", "2", "nope"]) {
      expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: valeur }))).toBe(false);
    }
  });

  it("active avec les valeurs vraies explicites en français comme en anglais", () => {
    for (const valeur of ["enabled", "activé", "actif", "vrai", " ACTIVÉ "]) {
      expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: valeur }))).toBe(true);
    }
  });

  it("est désactivé par défaut quand NODE_ENV vaut test", () => {
    expect(isSupervisorEnabled(env({ NODE_ENV: "test" }))).toBe(false);
  });

  it("est désactivé par défaut quand VITEST est défini", () => {
    expect(isSupervisorEnabled(env({ VITEST: "true" }))).toBe(false);
    expect(isSupervisorEnabled(env({ VITEST: "" }))).toBe(false);
  });

  it("une valeur explicite l'emporte sur le contexte de test", () => {
    expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: "true", NODE_ENV: "test", VITEST: "true" }))).toBe(true);
    expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: "oui", NODE_ENV: "test" }))).toBe(true);
    expect(isSupervisorEnabled(env({ MC_SEO_SUPERVISOR_ENABLED: "false", NODE_ENV: "production" }))).toBe(false);
  });
});
