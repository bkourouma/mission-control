import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { alertsTabFromParam } from "./alerts-tabs";

describe("alertsTabFromParam", () => {
  it("retient un onglet connu, sinon « alertes »", () => {
    expect(alertsTabFromParam("regles")).toBe("regles");
    expect(alertsTabFromParam(["reglages", "regles"])).toBe("reglages");
    expect(alertsTabFromParam("inconnu")).toBe("alertes");
    expect(alertsTabFromParam(undefined)).toBe("alertes");
  });

  it("vit hors du composant client : la page serveur l'appelle", () => {
    expect(readFileSync("src/components/seo/alerts/alerts-tabs.ts", "utf8")).not.toContain('"use client"');
  });
});
