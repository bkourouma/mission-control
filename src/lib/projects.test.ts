import { describe, expect, it } from "vitest";
import { applyMove, groupByStatus, isOverdue, progressOf, reorderIds } from "@/lib/kanban";
import type { CardDto, CardStatus } from "@/lib/types";

describe("reorderIds (glisser-déposer)", () => {
  const col = ["a", "b", "c", "d"];
  it("déplace vers le haut", () => expect(reorderIds(col, "d", 0)).toEqual(["d", "a", "b", "c"]));
  it("déplace vers le bas", () => expect(reorderIds(col, "a", 2)).toEqual(["b", "c", "a", "d"]));
  it("garde l'ordre si la position est inchangée", () => expect(reorderIds(col, "b", 1)).toEqual(col));
  it("insère dans une colonne où la carte n'était pas", () => expect(reorderIds(["x", "y"], "z", 1)).toEqual(["x", "z", "y"]));
  it("borne l'index (trop grand = fin, négatif = début)", () => {
    expect(reorderIds(col, "a", 99)).toEqual(["b", "c", "d", "a"]);
    expect(reorderIds(col, "c", -5)).toEqual(["c", "a", "b", "d"]);
  });
  it("fonctionne sur une colonne vide", () => expect(reorderIds([], "a", 0)).toEqual(["a"]));
  it("ne modifie pas la liste d'origine", () => {
    const original = ["a", "b"];
    reorderIds(original, "b", 0);
    expect(original).toEqual(["a", "b"]);
  });
});

const card = (id: string, status: CardStatus, position: number, extra: Partial<CardDto> = {}): CardDto => ({
  id, projectId: "p", title: id, description: null, status, priority: "NORMAL", blocker: null, dueDate: null, position, email: null, createdAt: "2026-01-01T00:00:00Z", ...extra,
});
const cards = [card("t1", "TODO", 0), card("t2", "TODO", 1), card("t3", "TODO", 2), card("d1", "DOING", 0), card("x1", "DONE", 0)];
const ids = (list: CardDto[], s: CardStatus) => groupByStatus(list)[s].map((c) => c.id);

describe("applyMove (mise à jour optimiste)", () => {
  it("réordonne dans la même colonne", () => {
    const out = applyMove(cards, "t3", "TODO", 0);
    expect(ids(out, "TODO")).toEqual(["t3", "t1", "t2"]);
    expect(groupByStatus(out).TODO.map((c) => c.position)).toEqual([0, 1, 2]);
  });

  it("change de colonne, renumérote la source et la destination", () => {
    const out = applyMove(cards, "t1", "DOING", 1);
    expect(ids(out, "TODO")).toEqual(["t2", "t3"]);
    expect(groupByStatus(out).TODO.map((c) => c.position)).toEqual([0, 1]);
    expect(ids(out, "DOING")).toEqual(["d1", "t1"]);
    expect(out.find((c) => c.id === "t1")?.status).toBe("DOING");
  });

  it("efface le motif de blocage en quittant « Bloqué »", () => {
    const blocked = [card("b1", "BLOCKED", 0, { blocker: "attente API" })];
    expect(applyMove(blocked, "b1", "DOING", 0)[0].blocker).toBeNull();
    expect(applyMove([card("t1", "TODO", 0, { blocker: null })], "t1", "BLOCKED", 0)[0].status).toBe("BLOCKED");
  });

  it("ne touche pas aux autres colonnes ni à la liste d'origine", () => {
    const before = JSON.stringify(cards);
    const out = applyMove(cards, "t1", "DONE", 0);
    expect(out.find((c) => c.id === "d1")).toBe(cards.find((c) => c.id === "d1"));
    expect(JSON.stringify(cards)).toBe(before);
  });

  it("ignore un identifiant inconnu", () => expect(applyMove(cards, "zzz", "DONE", 0)).toEqual(cards));
});

describe("progressOf / isOverdue", () => {
  it("calcule l'avancement", () => {
    expect(progressOf([])).toBe(0);
    expect(progressOf(cards)).toBe(20);
    expect(progressOf([{ status: "DONE" }, { status: "DONE" }, { status: "TODO" }])).toBe(67);
  });
  it("détecte les retards (jamais pour une carte terminée)", () => {
    const now = new Date(2026, 5, 15, 12, 0); // 15 juin 2026, midi (heure locale)
    expect(isOverdue({ status: "TODO", dueDate: "2026-06-10T00:00:00Z" }, now)).toBe(true);
    expect(isOverdue({ status: "TODO", dueDate: "2026-06-15T00:00:00Z" }, now)).toBe(false); // échéance aujourd'hui : pas en retard
    expect(isOverdue({ status: "DONE", dueDate: "2026-06-10T00:00:00Z" }, now)).toBe(false);
    expect(isOverdue({ status: "DOING", dueDate: "2026-06-20T00:00:00Z" }, now)).toBe(false);
    expect(isOverdue({ status: "TODO", dueDate: null }, now)).toBe(false);
  });
});
