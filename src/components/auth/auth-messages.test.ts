import { describe, expect, it } from "vitest";
import { confirmFailure, LOGIN_OFFLINE, loginFailure, SETUP_OFFLINE, setupFailure } from "./auth-messages";

// Codes et messages repris des routes src/app/api/auth/** et de src/lib/http.ts.
const TUTOIEMENT = /(^|[^\p{L}])(tu|toi|ton|ta|tes|saisis|vérifie|réessaie|connecte-toi)($|[^\p{L}])/iu;

describe("loginFailure", () => {
  it("mauvais mot de passe : demande de le vérifier", () => {
    expect(loginFailure(401, "Identifiants invalides.", false)).toEqual({ title: "Identifiants invalides.", hint: "Vérifiez votre mot de passe, puis réessayez." });
  });

  it("mauvais code : même titre, conseil sur le code et les codes de secours", () => {
    const f = loginFailure(401, "Identifiants invalides.", true);
    expect(f.title).toBe("Identifiants invalides.");
    expect(f.hint).toContain("codes de secours");
  });

  it("trop de tentatives : reprend le délai du serveur au vouvoiement", () => {
    expect(loginFailure(429, "Trop d'essais. Réessaie dans 15 min.", false)).toEqual({ title: "Trop d'essais", hint: "Réessayez dans 15 min." });
    expect(loginFailure(429, undefined, false).hint).toBe("Patientez quelques minutes, puis réessayez.");
  });

  it.each([
    [403, "Origine non autorisée."],
    [403, undefined],
    [400, "Aucun mot de passe n'est configuré (DASHBOARD_PASSWORD)."],
  ])("application mal réglée (%i « %s »)", (status, message) => {
    expect(loginFailure(status, message, false)).toEqual({ title: "L'application est mal réglée.", hint: `Prévenez la personne qui gère le serveur (erreur ${status}).` });
  });

  it("service indisponible (503)", () => {
    expect(loginFailure(503, undefined, false)).toEqual({
      title: "Le service est momentanément indisponible.",
      hint: "Patientez une minute, puis réessayez. Si cela persiste, prévenez la personne qui gère le serveur (erreur 503).",
    });
  });

  it.each([
    [400, "Saisis le mot de passe."],
    [400, "Corps de requête JSON invalide."],
    [400, undefined],
    [404, undefined],
    [500, "Erreur interne du serveur."],
    [502, undefined],
  ])("code inattendu (%i « %s ») : le code est affiché, pas le texte du serveur", (status, message) => {
    expect(loginFailure(status, message, false)).toEqual({ title: "La connexion n'a pas abouti", hint: `Si cela persiste, prévenez la personne qui gère le serveur (erreur ${status}).` });
  });

  it("serveur injoignable", () => {
    expect(LOGIN_OFFLINE.hint).toContain("Vérifiez votre connexion");
  });
});

describe("confirmFailure", () => {
  it.each(["Code incorrect. Vérifie l'heure de ton téléphone et réessaie avec le code actuel.", "Saisis le code à 6 chiffres."])("code refusé (400 « %s »)", (message) => {
    expect(confirmFailure(400, message)).toBe("Code incorrect. Vérifiez l'heure de votre téléphone, puis saisissez le code affiché en ce moment.");
  });

  it("session expirée", () => {
    expect(confirmFailure(401, "Connecte-toi d'abord.")).toContain("Votre session a expiré");
  });

  it("trop de tentatives", () => {
    expect(confirmFailure(429, "Trop d'essais. Réessaie dans 5 min.")).toBe("Trop d'essais. Réessayez dans 5 min.");
    expect(confirmFailure(429, undefined)).toContain("Patientez");
  });

  it.each([
    [403, "Origine non autorisée."],
    [400, "Aucun mot de passe n'est configuré (DASHBOARD_PASSWORD)."],
  ])("application mal réglée (%i)", (status, message) => {
    expect(confirmFailure(status, message)).toBe(`L'application est mal réglée. Prévenez la personne qui gère le serveur (erreur ${status}).`);
  });

  it("service indisponible (503)", () => {
    expect(confirmFailure(503, undefined)).toBe(
      "Le service est momentanément indisponible. Patientez une minute, puis réessayez. Si cela persiste, prévenez la personne qui gère le serveur (erreur 503).",
    );
  });

  it.each([
    [400, "Corps de requête JSON invalide."],
    [400, undefined],
    [409, undefined],
    [500, "Erreur interne du serveur."],
  ])("code inattendu (%i « %s »)", (status, message) => {
    expect(confirmFailure(status, message)).toBe(`L'activation n'a pas abouti. Si cela persiste, prévenez la personne qui gère le serveur (erreur ${status}).`);
  });

  it("réponse acceptée sans codes de secours", () => {
    expect(confirmFailure(200, undefined)).toBe("L'activation n'a pas abouti. Réessayez dans un instant.");
  });
});

describe("setupFailure (préparation de la 2FA)", () => {
  it("mal réglée (403), indisponible (503), code imprévu avec son numéro", () => {
    expect(setupFailure(403, "Origine non autorisée.")).toBe("L'application est mal réglée. Prévenez la personne qui gère le serveur (erreur 403).");
    expect(setupFailure(503, undefined)).toContain("momentanément indisponible");
    expect(setupFailure(500, "Erreur interne du serveur.")).toBe("Impossible de préparer l'activation. Si cela persiste, prévenez la personne qui gère le serveur (erreur 500).");
    expect(setupFailure(200, undefined)).toBe("Impossible de préparer l'activation. Réessayez dans un instant.");
  });
});

it("aucun message affiché ne tutoie", () => {
  const messages = [400, 401, 403, 429, 500, 503].flatMap((status) => [
    ...Object.values(loginFailure(status, "Réessaie dans 2 min.", false)),
    ...Object.values(loginFailure(status, undefined, true)),
    confirmFailure(status, "Réessaie dans 2 min."),
    setupFailure(status, "Réessaie dans 2 min."),
  ]);
  for (const m of [...messages, LOGIN_OFFLINE.title, LOGIN_OFFLINE.hint, SETUP_OFFLINE]) expect(m).not.toMatch(TUTOIEMENT);
});
