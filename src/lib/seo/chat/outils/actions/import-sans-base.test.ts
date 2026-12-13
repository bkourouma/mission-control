import { describe, expect, it, vi } from "vitest";

/** Importer les outils d'action (ou le registre) ne doit jamais ouvrir la base : les services sont chargés à l'appel (decider / executer). */
vi.mock("@/lib/db", () => {
  throw new Error("La base a été ouverte à l'import des outils.");
});

describe("import des outils sans base", () => {
  it("les outils d'action n'ouvrent pas la base à l'import", async () => {
    const { OUTILS_ACTIONS } = await import("./index");
    expect(OUTILS_ACTIONS.length).toBe(10);
  });

  it("le registre des outils n'ouvre pas la base à l'import", async () => {
    const { tousLesOutils } = await import("../registre");
    expect(tousLesOutils().length).toBeGreaterThan(0);
  });
});
