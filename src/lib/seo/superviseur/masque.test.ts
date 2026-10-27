import { describe, expect, it } from "vitest";
import { maskAndClip, maskSecrets } from "./masque";

describe("maskSecrets", () => {
  it("masque un jeton GitHub", () => {
    expect(maskSecrets("jeton ghp_abcdefghijklmnopqrstuvwxyz0123456789 fin")).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("masque les identifiants incrustés dans une adresse", () => {
    const out = maskSecrets("clone https://x-access-token:abc123def456@github.com/o/r.git puis https://user:motdepasse@exemple.com/x");
    expect(out).toContain("https://[masqué]@github.com/o/r.git");
    expect(out).toContain("https://[masqué]@exemple.com/x");
    expect(out).not.toContain("abc123def456");
    expect(out).not.toContain("motdepasse");
  });

  it("laisse intactes les adresses sans identifiants", () => {
    expect(maskSecrets("voir https://exemple.com/page?a=1 et http://localhost:4010")).toBe("voir https://exemple.com/page?a=1 et http://localhost:4010");
  });

  it("masque un mot de passe en français", () => {
    const out = maskSecrets("MOT_DE_PASSE=hunter2hunter2 et mot de passe: secret99");
    expect(out).not.toContain("hunter2hunter2");
    expect(out).not.toContain("secret99");
  });
});

describe("maskAndClip", () => {
  it("masque puis borne", () => {
    const out = maskAndClip("a".repeat(50) + " https://u:p@h.fr/", 20);
    expect(out).toHaveLength(20);
  });

  it("ne laisse jamais un secret à moitié visible quand la borne tombe au milieu", () => {
    const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const out = maskAndClip("x".repeat(10) + " " + secret, 25);
    expect(out).not.toContain("ghp_");
  });
});
