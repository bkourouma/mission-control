import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reportTabFromParam } from "./report-tabs";

describe("reportTabFromParam", () => {
  it("retient un onglet connu, sinon « contenu »", () => {
    expect(reportTabFromParam("historique")).toBe("historique");
    expect(reportTabFromParam(["apercu"])).toBe("apercu");
    expect(reportTabFromParam("x")).toBe("contenu");
    expect(reportTabFromParam(undefined)).toBe("contenu");
  });

  it("vit hors du composant client : la page serveur l'appelle", () => {
    expect(readFileSync("src/components/seo/reports/report-tabs.ts", "utf8")).not.toContain('"use client"');
  });
});
