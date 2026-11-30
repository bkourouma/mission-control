import { describe, expect, it } from "vitest";
import { isCentreAutoActive, isCentreAutoEnabled } from "./automatisation-config";

const env = (o: Record<string, string | undefined>): NodeJS.ProcessEnv => o as NodeJS.ProcessEnv;

describe("isCentreAutoEnabled", () => {
  it("absent ou vide : actif hors tests", () => {
    expect(isCentreAutoEnabled(env({}))).toBe(true);
    expect(isCentreAutoEnabled(env({ MC_SEO_CENTRE_AUTO_ENABLED: "" }))).toBe(true);
    expect(isCentreAutoEnabled(env({ MC_SEO_CENTRE_AUTO_ENABLED: "   " }))).toBe(true);
  });

  it("absent : inactif sous Vitest ou NODE_ENV=test", () => {
    expect(isCentreAutoEnabled(env({ VITEST: "true" }))).toBe(false);
    expect(isCentreAutoEnabled(env({ NODE_ENV: "test" }))).toBe(false);
    expect(isCentreAutoEnabled(env({ NODE_ENV: "test", MC_SEO_CENTRE_AUTO_ENABLED: "" }))).toBe(false);
  });

  it("une valeur vraie active, même sous Vitest, sans tenir compte de la casse ni des espaces", () => {
    for (const v of ["1", "true", "vrai", "oui", "yes", "on", "enabled", "enable", "active", "activé", "actif", "TRUE", " Oui ", "ON"]) {
      expect(isCentreAutoEnabled(env({ MC_SEO_CENTRE_AUTO_ENABLED: v }))).toBe(true);
      expect(isCentreAutoEnabled(env({ MC_SEO_CENTRE_AUTO_ENABLED: v, VITEST: "true" }))).toBe(true);
    }
  });

  it("toute autre valeur non vide désactive", () => {
    for (const v of ["0", "false", "faux", "non", "off", "désactivé", "disabled", "tru", "2", "oui!"]) {
      expect(isCentreAutoEnabled(env({ MC_SEO_CENTRE_AUTO_ENABLED: v }))).toBe(false);
    }
  });
});

describe("isCentreAutoActive", () => {
  it("exige la variable du centre ET le superviseur actifs", () => {
    expect(isCentreAutoActive(env({ MC_SEO_CENTRE_AUTO_ENABLED: "1", MC_SEO_SUPERVISOR_ENABLED: "1" }))).toBe(true);
    expect(isCentreAutoActive(env({ MC_SEO_CENTRE_AUTO_ENABLED: "1", MC_SEO_SUPERVISOR_ENABLED: "false" }))).toBe(false);
    expect(isCentreAutoActive(env({ MC_SEO_CENTRE_AUTO_ENABLED: "false", MC_SEO_SUPERVISOR_ENABLED: "1" }))).toBe(false);
    expect(isCentreAutoActive(env({ MC_SEO_CENTRE_AUTO_ENABLED: "false", MC_SEO_SUPERVISOR_ENABLED: "false" }))).toBe(false);
  });

  it("les deux absents : actif hors tests, inactif sous Vitest", () => {
    expect(isCentreAutoActive(env({}))).toBe(true);
    expect(isCentreAutoActive(env({ VITEST: "true" }))).toBe(false);
    expect(isCentreAutoActive(env({ NODE_ENV: "test" }))).toBe(false);
  });

  it("le superviseur coupé coupe tout, même si la variable du centre est vraie", () => {
    expect(isCentreAutoActive(env({ MC_SEO_CENTRE_AUTO_ENABLED: "oui", MC_SEO_SUPERVISOR_ENABLED: "non" }))).toBe(false);
  });
});
