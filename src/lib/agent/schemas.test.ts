import { describe, expect, it } from "vitest";
import { cardCreatedLine, cardUpdatedLine, projectCreatedLine } from "@/lib/agent/log";
import { agentCardCreateSchema, agentCardPatchSchema, agentDueDate } from "@/lib/agent/schemas";
import { projectCreateSchema } from "@/lib/schemas";

describe("agentDueDate", () => {
  it("accepte AAAA-MM-JJ (minuit UTC) et null", () => {
    expect(agentDueDate.parse("2026-10-15")?.toISOString()).toBe("2026-10-15T00:00:00.000Z");
    expect(agentDueDate.parse(null)).toBeNull();
  });
  it("accepte un ISO complet (on garde la date)", () => expect(agentDueDate.parse("2026-10-15T23:30:00.000Z")?.toISOString()).toBe("2026-10-15T00:00:00.000Z"));
  it.each(["15/10/2026", "demain", "2026-02-31", "2026-13-01", "", 20261015])("refuse %s avec un message en français", (v) => {
    const r = agentDueDate.safeParse(v);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toContain("AAAA-MM-JJ");
  });
});

describe("agentCardCreateSchema", () => {
  it("accepte une carte minimale", () => expect(agentCardCreateSchema.parse({ title: "  Corriger le login " }).title).toBe("Corriger le login"));
  it("accepte tous les champs utiles", () => {
    const c = agentCardCreateSchema.parse({ title: "T", description: "d", status: "BLOCKED", priority: "HIGH", blocker: "attend la clé", dueDate: "2026-11-01" });
    expect(c).toMatchObject({ status: "BLOCKED", priority: "HIGH", blocker: "attend la clé" });
    expect(c.dueDate?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });
  it("refuse un titre vide, un statut ou une priorité inconnus", () => {
    expect(agentCardCreateSchema.safeParse({ title: "   " }).success).toBe(false);
    expect(agentCardCreateSchema.safeParse({ title: "x", status: "ARCHIVED" }).success).toBe(false);
    expect(agentCardCreateSchema.safeParse({ title: "x", priority: "MAX" }).success).toBe(false);
  });
  it("ignore emailId (l'agent ne lie pas de carte à un email)", () => expect(agentCardCreateSchema.parse({ title: "x", emailId: "abc" })).not.toHaveProperty("emailId"));
});

describe("agentCardPatchSchema", () => {
  it("accepte un changement de statut seul", () => expect(agentCardPatchSchema.parse({ status: "DONE" })).toEqual({ status: "DONE" }));
  it("accepte blocker et dueDate nuls", () => expect(agentCardPatchSchema.parse({ blocker: null, dueDate: null })).toEqual({ blocker: null, dueDate: null }));
  it("refuse un corps vide", () => {
    const r = agentCardPatchSchema.safeParse({});
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toContain("Aucun champ");
  });
  it("refuse un statut inconnu", () => expect(agentCardPatchSchema.safeParse({ status: "DELETED" }).success).toBe(false));
  it("ne laisse passer aucun champ hors liste (pas de suppression, pas de projectId)", () => {
    const r = agentCardPatchSchema.parse({ status: "DOING", projectId: "autre", delete: true });
    expect(r).toEqual({ status: "DOING" });
  });
});

describe("création de projet (schéma partagé)", () => {
  it("normalise les dépôts saisis", () => {
    const p = projectCreateSchema.parse({ name: "Immotopia", repos: ["https://github.com/bkourouma/immotopia.git"] });
    expect(p.repos).toEqual(["bkourouma/immotopia"]);
  });
  it("refuse un nom vide", () => expect(projectCreateSchema.safeParse({ name: " " }).success).toBe(false));
});

describe("lignes de journal", () => {
  it("création de carte : titre sur une ligne, tronqué", () => {
    const line = cardCreatedLine("Titre\nsur deux lignes " + "x".repeat(200), "Immotopia");
    expect(line).not.toContain("\n");
    expect(line.startsWith("[agent] carte créée « Titre sur deux lignes")).toBe(true);
    expect(line.length).toBeLessThan(200);
  });
  it("changement de statut", () => expect(cardUpdatedLine("c1", { status: "BLOCKED" })).toBe("[agent] carte c1 → BLOCKED"));
  it("statut + champs", () => expect(cardUpdatedLine("c1", { status: "BLOCKED", blocker: "x" })).toBe("[agent] carte c1 → BLOCKED (blocker)"));
  it("champs seuls", () => expect(cardUpdatedLine("c1", { title: "a", priority: "HIGH" })).toBe("[agent] carte c1 (title, priority)"));
  it("projet créé", () => expect(projectCreatedLine("Immotopia")).toBe("[agent] projet créé « Immotopia »"));
});
