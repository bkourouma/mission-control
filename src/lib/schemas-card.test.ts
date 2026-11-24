import { describe, expect, it } from "vitest";
import { cardCreateSchema, cardPatchSchema } from "@/lib/schemas";

// Le formulaire d'une tâche envoie `dueDate: null` quand le champ « Échéance » est vide.
// Régression : null était converti en new Date(null) = 1970-01-01, et la tâche s'affichait « 1 janv. · en retard ».
describe("échéance d'une tâche du Kanban", () => {
  it("création : null reste null (pas d'échéance)", () => {
    expect(cardCreateSchema.parse({ title: "T", dueDate: null }).dueDate).toBeNull();
  });
  it("création : champ absent reste absent", () => {
    expect(cardCreateSchema.parse({ title: "T" }).dueDate).toBeUndefined();
  });
  it("modification : null retire l'échéance", () => {
    expect(cardPatchSchema.parse({ dueDate: null }).dueDate).toBeNull();
  });
  it("une date saisie est gardée (minuit UTC)", () => {
    expect(cardCreateSchema.parse({ title: "T", dueDate: "2026-10-15" }).dueDate?.toISOString()).toBe("2026-10-15T00:00:00.000Z");
    expect(cardPatchSchema.parse({ dueDate: "2026-10-15" }).dueDate?.toISOString()).toBe("2026-10-15T00:00:00.000Z");
  });
  it("une date invalide est refusée", () => {
    expect(cardCreateSchema.safeParse({ title: "T", dueDate: "pas une date" }).success).toBe(false);
  });
});
