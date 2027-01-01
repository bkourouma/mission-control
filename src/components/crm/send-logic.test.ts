import { describe, expect, it } from "vitest";
import { compte } from "./crm-format";
import { insertToken, sendCounts, SUBJECT_MAX } from "./send-logic";

const at = (value: string, start: number | null, end: number | null = start, focused = true, maxLength = SUBJECT_MAX) =>
  insertToken({ value, token: "{{nom}}", focused, selectionStart: start, selectionEnd: end, maxLength });

describe("nombre de destinataires", () => {
  it("accorde au singulier et au pluriel", () => {
    expect(sendCounts(1)).toEqual({ button: "1", summary: "destinataire au plus", capped: false });
    expect(sendCounts(200)).toEqual({ button: "200", summary: "destinataires au plus", capped: false });
    expect(compte(0, "contact", "contacts")).toBe("0 contact");
    expect(compte(2, "contact", "contacts")).toBe("2 contacts");
  });
  it("annonce le plafond au-delà de 200", () => {
    expect(sendCounts(201)).toEqual({ button: "200 au maximum par envoi", summary: "destinataires · 200 au maximum par envoi", capped: true });
  });
});

describe("insertion d'une variable", () => {
  it("au début, au milieu, à la fin et à la place d'une sélection", () => {
    expect(at("abcd", 0)).toEqual({ value: "{{nom}}abcd", caret: 7 });
    expect(at("abcd", 2)).toEqual({ value: "ab{{nom}}cd", caret: 9 });
    expect(at("abcd", 4)).toEqual({ value: "abcd{{nom}}", caret: 11 });
    expect(at("abcd", 1, 3)).toEqual({ value: "a{{nom}}d", caret: 8 });
  });
  it("ajoute à la fin tant que le champ n'a pas eu le focus", () => {
    expect(at("abcd", 0, 0, false)).toEqual({ value: "abcd{{nom}}", caret: 11 });
  });
  it("ne produit jamais un objet de plus de 200 caractères", () => {
    expect(at("x".repeat(193), 193)?.value).toHaveLength(200);
    expect(at("x".repeat(194), 194)).toBeNull();
    expect(at("x".repeat(200), 0, 7)?.value).toHaveLength(200);
  });
});
