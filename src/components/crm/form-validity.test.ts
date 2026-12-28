import { describe, expect, it } from "vitest";
import { eventFormErrors, validateControls, type ControlLike } from "./form-validity";

const complet = { title: "Petit-déjeuner", venueName: "Hôtel Ivoire", startsAt: "2026-05-01T09:00", capacity: "" };
const champ = (id: string, extra: Partial<ControlLike> = {}): ControlLike => ({ id, type: "text", validity: {}, ...extra });
const envoi = (controls: ControlLike[], f = complet) => validateControls(controls, "ev-", eventFormErrors(f, "p1"));

describe("formulaire d'événement", () => {
  it("accepte un formulaire complet", () => {
    expect(envoi([champ("ev-title"), champ("ev-startsAt"), champ("ev-endsAt")])).toEqual({ errors: {}, firstId: undefined });
  });
  it("refuse une « Fin » et des « Places » saisies à moitié, alors que leur valeur est vide", () => {
    const res = envoi([champ("ev-endsAt", { type: "datetime-local", validity: { badInput: true } }), champ("ev-capacity", { type: "number", validity: { badInput: true } })]);
    expect(res.errors.endsAt).toContain("Saisie incomplète");
    expect(res.errors.capacity).toContain("nombre entier");
    expect(res.firstId).toBe("ev-endsAt");
  });
  it("préfère « saisie incomplète » à « indiquez la date » pour un début à moitié saisi", () => {
    const res = envoi([champ("ev-startsAt", { type: "datetime-local", validity: { badInput: true, valueMissing: true } })], { ...complet, startsAt: "" });
    expect(res.errors.startsAt).toContain("Saisie incomplète");
  });
  it("garde les règles propres au formulaire et l'ordre des champs à l'écran", () => {
    const res = envoi([champ("ev-title", { validity: { valueMissing: true } }), champ("ev-capacity", { type: "number", min: "1", validity: { rangeUnderflow: true } })], { ...complet, title: " ", capacity: "0" });
    expect(res.errors.title).toBe("Donnez un titre à l'événement.");
    expect(res.errors.capacity).toBe("Au moins 1 place, ou laissez vide.");
    expect(res.firstId).toBe("ev-title");
  });
  it("relève les contraintes natives seules (max, pas)", () => {
    expect(envoi([champ("ev-capacity", { type: "number", max: "100000", validity: { rangeOverflow: true } })]).errors.capacity).toBe("100000 au maximum.");
    expect(envoi([champ("ev-capacity", { type: "number", validity: { stepMismatch: true } })]).errors.capacity).toContain("nombre entier");
  });
});

describe("autres formulaires", () => {
  it("relève une date à moitié saisie (relance, campagne) et une adresse e-mail invalide", () => {
    const res = validateControls([champ("ct-email", { type: "email", validity: { typeMismatch: true } }), champ("ct-nextActionAt", { type: "date", validity: { badInput: true } })], "ct-", {});
    expect(res.errors.email).toContain("e-mail invalide");
    expect(res.errors.nextActionAt).toContain("date en entier");
    expect(res.firstId).toBe("ct-email");
  });
  it("laisse passer « monsite.com » dans le lien d'un produit", () => {
    const res = validateControls([champ("prd-url", { type: "url", validity: { typeMismatch: true } })], "prd-", {}, { url: ["typeMismatch"] });
    expect(res).toEqual({ errors: {}, firstId: undefined });
  });
  it("ignore les éléments hors du formulaire (boutons, cases sans identifiant)", () => {
    expect(validateControls([{ id: "", validity: { valueMissing: true } }], "ct-", {}).errors).toEqual({});
  });
});
