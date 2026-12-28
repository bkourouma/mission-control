import { afterEach, describe, expect, it, vi } from "vitest";
import * as M from "@/components/seo/writing/server-messages.fixtures";
import { GENERIC_TEXT, NOT_CONNECTED_TEXT, OUTAGE_TEXT, QUOTA_TEXT, REFUSED_TEXT, SESSION_TEXT, readableMessage } from "./hidden-message";

afterEach(() => vi.restoreAllMocks());

describe("readableMessage", () => {
  it("garde un message lisible, sans rien écrire dans la console", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readableMessage("t", 400, "Le domaine est invalide.")).toBe("Le domaine est invalide.");
    expect(warn).not.toHaveBeenCalled();
  });

  it("garde le message d'origine dans la console, une seule fois", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const raw = "Ajoutez DATAFORSEO_LOGIN dans le fichier .env.";
    expect(readableMessage("t", 503, raw)).toBe(NOT_CONNECTED_TEXT);
    readableMessage("t", 503, raw);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[seo/t]", raw);
  });

  it("dit la nature du problème", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readableMessage("u", 401, "Erreur 401")).toBe(SESSION_TEXT);
    expect(readableMessage("u", 403, "Erreur 403")).toBe(SESSION_TEXT);
    expect(readableMessage("u", 403, "")).toBe(SESSION_TEXT);
    expect(readableMessage("u", 403, "Origine non autorisée.")).toBe("Origine non autorisée.");
    expect(readableMessage("u", 429, "Erreur 429.")).toBe(QUOTA_TEXT);
    expect(readableMessage("u", 500, "Erreur 500")).toBe(OUTAGE_TEXT);
    expect(readableMessage("u", 404, "Erreur 404")).toBe(GENERIC_TEXT);
  });

  it.each([
    ["non configuré (503)", 503, NOT_CONNECTED_TEXT, [...M.NOT_CONFIGURED_OTHER, ...M.NOT_CONFIGURED]],
    ["identifiants refusés (502) : DataForSEO, Bing, Umami, IA", 502, REFUSED_TEXT, [...M.REFUSED_OTHER, ...M.REFUSED_AI]],
    ["crédit ou quota épuisé", 502, QUOTA_TEXT, [...M.CREDIT_AI, ...M.QUOTA]],
    ["erreur inconnue", 502, GENERIC_TEXT, [...M.UNKNOWN_REQUEST, ...M.UNEXPECTED]],
  ])("messages réels du serveur : %s", (_, status, expected, messages) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const message of messages) expect(readableMessage("reel", status, message), message).toBe(expected);
  });

  it("panne passagère : jamais « pas relié » ni « refusé »", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const message of M.OUTAGE) {
      const shown = readableMessage("panne", 502, message);
      expect([message, OUTAGE_TEXT], message).toContain(shown);
      expect(shown).not.toMatch(M.FORBIDDEN_ON_SCREEN);
    }
  });
});
