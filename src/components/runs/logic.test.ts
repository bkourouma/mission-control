import { describe, expect, it } from "vitest";
import { readErrorText } from "./logic";

describe("readErrorText", () => {
  it("traduit les erreurs réseau du navigateur", () => {
    for (const m of ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) {
      expect(readErrorText(m)).toBe("Connexion au serveur impossible");
    }
  });

  it("garde le message du serveur, sans point final", () => {
    expect(readErrorText("Run introuvable.")).toBe("Run introuvable");
  });
});
