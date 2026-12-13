import { describe, expect, it } from "vitest";
import { sessionSecret, verifySession } from "@/lib/session";
import { fabriquerCookie } from "./cookie-session.mjs";

describe("cookie de session de recette", () => {
  it("est accepté par la vérification réelle de src/lib/session.ts", () => {
    const env = { DASHBOARD_PASSWORD: "recette-local", ENCRYPTION_KEY: "cle-de-recette" };
    const { nom, valeur } = fabriquerCookie(env);
    expect(nom).toBe("mc_session");
    expect(verifySession(valeur, sessionSecret(env))?.mfa).toBe(true);
    expect(verifySession(valeur, sessionSecret({ ...env, DASHBOARD_PASSWORD: "autre" }))).toBeNull();
  });
  it("refuse sans mot de passe", () => {
    expect(() => fabriquerCookie({})).toThrow(/DASHBOARD_PASSWORD/);
  });
});
