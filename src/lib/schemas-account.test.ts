import { describe, expect, it } from "vitest";
import { imapAccountSchema } from "@/lib/schemas";

// Les messages de validation du compte IMAP s'affichent tels quels dans le formulaire « Ajouter un compte » :
// ils doivent être en français et dire quoi corriger (pas « Too small: expected string… »).
const base = { label: "Pro", email: "moi@exemple.com", password: "x", imap: { host: "imap.exemple.com", port: "993", secure: true } };
const premierMessage = (input: unknown) => {
  const r = imapAccountSchema.safeParse(input);
  return r.success ? null : r.error.issues[0]?.message;
};

describe("imapAccountSchema : messages du serveur", () => {
  it("accepte un formulaire complet (port saisi en texte)", () => {
    expect(premierMessage(base)).toBeNull();
  });
  it("serveur vide ou trop court", () => {
    expect(premierMessage({ ...base, imap: { ...base.imap, host: "" } })).toBe("Indique le serveur (ex. imap.exemple.com).");
    expect(premierMessage({ ...base, imap: { ...base.imap, host: "  a " } })).toBe("Indique le serveur (ex. imap.exemple.com).");
  });
  it("port non numérique, décimal ou hors limites", () => {
    for (const p of ["abc", "", "99.5", "0", "70000"]) {
      expect(premierMessage({ ...base, imap: { ...base.imap, port: p } }), `port « ${p} »`).toBe("Port invalide : un nombre entre 1 et 65535.");
    }
  });
});
