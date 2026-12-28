import { describe, expect, it } from "vitest";
import { todoItems } from "./action-sections";
import type { Data } from "./parts";

const texte = (diagnostics: number) =>
  todoItems({
    readiness: { blockers: "[]" },
    collections: [], deployments: [], schedules: [], businessSources: [], publications: [], documents: [], indexationCoverage: [],
    diagnostics: Array.from({ length: diagnostics }, (_, i) => ({ id: String(i) })),
  } as unknown as Data).map((item) => item.text);

describe("À traiter : actions ouvertes", () => {
  it("nomme les trois états comptés", () => {
    expect(texte(3)).toEqual(["Actions ouvertes (proposées, approuvées ou en échec) : 3"]);
  });
  it("signale le plafond de 12 éléments chargés", () => {
    expect(texte(12)).toEqual(["Actions ouvertes (proposées, approuvées ou en échec) : 12 ou plus"]);
  });
  it("n'affiche rien sans action", () => {
    expect(texte(0)).toEqual([]);
  });
});
