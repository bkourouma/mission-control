import { describe, expect, it } from "vitest";
import { describeAccountError, fieldErrorsFrom, isValidPort } from "./form-logic";

describe("fieldErrorsFrom", () => {
  it("garde une erreur par champ, en français", () => {
    expect(
      fieldErrorsFrom([
        { path: ["imap", "host"], message: "Too small" },
        { path: ["imap", "host"], message: "Autre" },
        { path: ["inconnu"], message: "Message d'origine" },
      ]),
    ).toEqual({ "imap.host": "Indiquez le serveur de réception (ex. imap.exemple.com).", inconnu: "Message d'origine" });
  });
});

describe("isValidPort", () => {
  it.each([["465", true], ["0", false], ["65536", false], ["46.5", false], ["", false], ["abc", false]])("%s", (value, expected) => {
    expect(isValidPort(value)).toBe(expected);
  });
});

describe("describeAccountError", () => {
  it("traduit les pannes de chiffrement et garde le détail à part", () => {
    for (const raw of ["Déchiffrement impossible : mauvaise ENCRYPTION_KEY ou données corrompues.", "Secret chiffré illisible (format inconnu).", "ENCRYPTION_KEY invalide : 32 octets attendus"]) {
      const out = describeAccountError(raw);
      expect(out.message).not.toContain("ENCRYPTION_KEY");
      expect(out.message).toContain("Reconnectez le compte");
      expect(out.detail).toBe(raw);
    }
  });
  it("laisse les autres messages tels quels", () => {
    expect(describeAccountError("Connexion refusée.")).toEqual({ message: "Connexion refusée." });
    expect(describeAccountError(null).message).toBe("La dernière synchronisation a échoué.");
  });
});
