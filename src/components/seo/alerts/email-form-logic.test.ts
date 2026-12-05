import { describe, expect, it } from "vitest";
import { ALERT_EMAIL_INVALID_MESSAGE } from "@/lib/seo/alerts/email-logic";
import { EMAIL_ADDRESS_FORMAT_MESSAGE, diffEmail, emailToForm } from "./email-form-logic";

const off = { enabled: false, to: null };

describe("emailToForm", () => {
  it("adresse absente = champ vide", () => {
    expect(emailToForm(off)).toEqual({ enabled: false, to: "" });
    expect(emailToForm({ enabled: true, to: "a@b.com" })).toEqual({ enabled: true, to: "a@b.com" });
  });
});

describe("diffEmail", () => {
  it("rien de modifié : pas d'enregistrement, pas d'erreur", () => {
    expect(diffEmail(off, { enabled: false, to: "" })).toEqual({ update: null, error: null, changed: false, canSave: false });
    expect(diffEmail({ enabled: true, to: "a@b.com" }, { enabled: true, to: " A@B.com " })).toMatchObject({ changed: false, canSave: false });
  });

  it("activer sans adresse : message du contrat, bouton grisé", () => {
    expect(diffEmail(off, { enabled: true, to: "" })).toMatchObject({ error: ALERT_EMAIL_INVALID_MESSAGE, canSave: false, changed: true });
  });

  it("adresse invalide : message de format, avec ou sans activation", () => {
    for (const enabled of [false, true]) {
      expect(diffEmail(off, { enabled, to: "pas une adresse" })).toMatchObject({ error: EMAIL_ADDRESS_FORMAT_MESSAGE, canSave: false, changed: true });
    }
    expect(diffEmail(off, { enabled: false, to: "a@b.com, c@d.com" }).error).toBe(EMAIL_ADDRESS_FORMAT_MESSAGE);
  });

  it("n'envoie que les champs modifiés, adresse normalisée", () => {
    expect(diffEmail(off, { enabled: false, to: " Moi@Exemple.COM " }).update).toEqual({ to: "moi@exemple.com" });
    expect(diffEmail({ enabled: false, to: "a@b.com" }, { enabled: true, to: "a@b.com" }).update).toEqual({ enabled: true });
    expect(diffEmail(off, { enabled: true, to: "a@b.com" })).toMatchObject({ update: { enabled: true, to: "a@b.com" }, canSave: true, error: null });
  });

  it("désactiver et effacer l'adresse", () => {
    expect(diffEmail({ enabled: true, to: "a@b.com" }, { enabled: false, to: "" }).update).toEqual({ enabled: false, to: null });
    // effacer l'adresse en laissant la case cochée est refusé
    expect(diffEmail({ enabled: true, to: "a@b.com" }, { enabled: true, to: "" })).toMatchObject({ error: ALERT_EMAIL_INVALID_MESSAGE, canSave: false });
  });
});
