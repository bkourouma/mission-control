import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateTotpSecret, otpauthUri, totpCode, totpStep, verifyTotp } from "@/lib/totp";

// RFC 6238, annexe B : secret ASCII « 12345678901234567890 », SHA-1 ; les 6 derniers chiffres des codes à 8 chiffres.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP (RFC 6238)", () => {
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("code attendu à t=%i", (t, expected) => {
    expect(totpCode(RFC_SECRET, totpStep(t * 1000))).toBe(expected);
  });

  it("base32 : aller-retour et rejet des caractères invalides", () => {
    const raw = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base32Decode(base32Encode(raw)).equals(raw)).toBe(true);
    expect(() => base32Decode("pas@base32")).toThrow();
  });

  it("génère des secrets de 32 caractères base32, différents à chaque fois", () => {
    const a = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(a);
  });

  it("accepte le pas courant et ±1, refuse au-delà", () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), { now })).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), { now })).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), { now })).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), { now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), { now })).toBeNull();
  });

  it("refuse le rejeu d'un code déjà utilisé", () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, { now, lastStep: step })).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, { now, lastStep: step - 1 })).toBe(step);
  });

  it("refuse un format invalide et tolère les espaces", () => {
    const now = 1_700_000_000_000;
    const code = totpCode(RFC_SECRET, totpStep(now));
    expect(verifyTotp(RFC_SECRET, "12345", { now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", { now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, { now })).not.toBeNull();
  });

  it("construit l'adresse otpauth lue par les applications", () => {
    const uri = otpauthUri({ secret: "ABC234", account: "dash board", issuer: "Mission Control" });
    expect(uri).toContain("otpauth://totp/Mission%20Control:dash%20board?");
    expect(uri).toContain("secret=ABC234");
    expect(uri).toContain("issuer=Mission+Control");
  });
});
