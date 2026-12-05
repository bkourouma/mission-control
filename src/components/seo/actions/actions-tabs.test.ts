import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTIONS_TABS, actionsTabFromParam } from "./actions-tabs";

describe("actionsTabFromParam", () => {
  it("retient un onglet connu, sinon « idees »", () => {
    expect(actionsTabFromParam("taches")).toBe("taches");
    expect(actionsTabFromParam(["taches"])).toBe("taches");
    expect(actionsTabFromParam("effets")).toBe("effets");
    expect(actionsTabFromParam("x")).toBe("idees");
    expect(actionsTabFromParam(undefined)).toBe("idees");
  });

  it("l'onglet « Ce qui a marché » est le troisième", () => {
    expect([...ACTIONS_TABS]).toEqual(["idees", "taches", "effets"]);
  });

  it("vit hors du composant client : la page serveur l'appelle", () => {
    expect(readFileSync("src/components/seo/actions/actions-tabs.ts", "utf8")).not.toContain('"use client"');
  });
});
