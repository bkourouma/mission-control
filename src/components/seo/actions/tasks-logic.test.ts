import { describe, expect, it } from "vitest";
import type { SeoTaskDto } from "@/lib/seo/actions/types";
import {
  EMPTY_TASK_FORM,
  buildTaskCreate,
  buildTaskUpdate,
  completedLabel,
  countOverdue,
  countsLabel,
  daysBetween,
  dueLabel,
  dueSoonLabel,
  formFromTask,
  groupByStatus,
  localToday,
  matchesApiFilter,
  overdueLabel,
  parseChoice,
  sortTasks,
  statusActions,
  toApiFilter,
  applyLocalFilter,
} from "./tasks-logic";

const TODAY = "2026-10-20";

function task(id: string, over: Partial<SeoTaskDto> = {}): SeoTaskDto {
  return {
    id, siteId: "s", title: `Tâche ${id}`, description: null, type: "other", assignee: null, dueDate: null, priority: "NORMAL",
    status: "TODO", completedAt: null, sourceKind: "manual", sourceId: null, page: null, keyword: null,
    createdAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z", ...over,
  };
}

describe("jours et libellés", () => {
  it("localToday lit le jour local, pas le jour UTC", () => {
    expect(localToday(new Date(2026, 9, 5, 23, 30))).toBe("2026-10-05");
  });
  it("daysBetween", () => {
    expect(daysBetween("2026-10-15", "2026-10-20")).toBe(5);
    expect(daysBetween("2026-10-20", "2026-10-15")).toBe(-5);
  });
  it("En retard de n jours (singulier et pluriel), rien si faite ou à jour", () => {
    expect(overdueLabel({ status: "TODO", dueDate: "2026-10-19" }, TODAY)).toBe("En retard de 1 jour");
    expect(overdueLabel({ status: "DOING", dueDate: "2026-10-15" }, TODAY)).toBe("En retard de 5 jours");
    expect(overdueLabel({ status: "DONE", dueDate: "2026-10-15" }, TODAY)).toBeNull();
    expect(overdueLabel({ status: "TODO", dueDate: TODAY }, TODAY)).toBeNull();
    expect(overdueLabel({ status: "TODO", dueDate: null }, TODAY)).toBeNull();
  });
  it("échéance demain", () => {
    expect(dueSoonLabel({ status: "TODO", dueDate: "2026-10-21" }, TODAY)).toBe("Échéance demain");
    expect(dueSoonLabel({ status: "DONE", dueDate: "2026-10-21" }, TODAY)).toBeNull();
    expect(dueSoonLabel({ status: "TODO", dueDate: "2026-10-22" }, TODAY)).toBeNull();
  });
  it("libellé d'échéance", () => {
    expect(dueLabel("2026-10-12", TODAY)).toBe("Échéance : lundi 12 octobre");
    expect(dueLabel("2027-01-04", TODAY)).toBe("Échéance : lundi 4 janvier 2027");
    expect(dueLabel(null, TODAY)).toBe("Sans échéance");
  });
  it("date de réalisation", () => {
    expect(completedLabel("2026-10-17T14:00:00.000Z")).toBe("Fait le 17 octobre");
    expect(completedLabel(null)).toBeNull();
  });
  it("compteurs", () => {
    expect(countsLabel(12, 3)).toBe("12 tâches · 3 en retard");
    expect(countsLabel(1, 0)).toBe("1 tâche · 0 en retard");
    expect(countsLabel(0, 0)).toBe("0 tâche · 0 en retard");
    expect(countOverdue([task("a", { dueDate: "2026-10-01" }), task("b", { dueDate: "2026-10-01", status: "DONE" })], TODAY)).toBe(1);
  });
});

describe("sortTasks", () => {
  it("retards d'abord, puis échéance croissante, puis priorité décroissante, sans échéance en dernier", () => {
    const list = [
      task("sans", { priority: "URGENT" }),
      task("futur-bas", { dueDate: "2026-10-25", priority: "LOW" }),
      task("futur-haut", { dueDate: "2026-10-25", priority: "HIGH" }),
      task("retard-recent", { dueDate: "2026-10-19" }),
      task("retard-ancien", { dueDate: "2026-10-10" }),
      task("aujourdhui", { dueDate: TODAY }),
      task("faite-passee", { dueDate: "2026-10-01", status: "DONE" }),
    ];
    expect(sortTasks(list, TODAY).map((t) => t.id)).toEqual([
      "retard-ancien", "retard-recent", "aujourdhui", "futur-haut", "futur-bas", "sans", "faite-passee",
    ]);
  });
  it("les tâches faites passent après toutes les autres, la plus récemment terminée d'abord", () => {
    const list = [
      task("faite-ancienne", { status: "DONE", completedAt: "2026-10-02T09:00:00.000Z", dueDate: "2026-09-01" }),
      task("sans-date-fin", { status: "DONE" }),
      task("faite-recente", { status: "DONE", completedAt: "2026-10-18T09:00:00.000Z" }),
      task("sans", { priority: "LOW" }),
      task("retard", { dueDate: "2026-10-01" }),
    ];
    expect(sortTasks(list, TODAY).map((t) => t.id)).toEqual(["retard", "sans", "faite-recente", "faite-ancienne", "sans-date-fin"]);
  });
  it("à date de fin égale, les faites suivent échéance puis priorité ; une faite n'est jamais en retard", () => {
    const done = "2026-10-18T09:00:00.000Z";
    const list = [
      task("b-sans", { status: "DONE", completedAt: done, priority: "URGENT" }),
      task("a-haute", { status: "DONE", completedAt: done, dueDate: "2026-10-05", priority: "HIGH" }),
      task("a-basse", { status: "DONE", completedAt: done, dueDate: "2026-10-05", priority: "LOW" }),
      task("a-tot", { status: "DONE", completedAt: done, dueDate: "2026-10-01" }),
    ];
    expect(sortTasks(list, TODAY).map((t) => t.id)).toEqual(["a-tot", "a-haute", "a-basse", "b-sans"]);
    expect(countOverdue(list, TODAY)).toBe(0);
  });
  it("ne modifie pas l'entrée", () => {
    const list = [task("b", { dueDate: "2026-10-30" }), task("a", { dueDate: "2026-10-01" })];
    sortTasks(list, TODAY);
    expect(list.map((t) => t.id)).toEqual(["b", "a"]);
  });
});

describe("groupByStatus", () => {
  it("trois colonnes triées", () => {
    const cols = groupByStatus(
      [task("a", { status: "DONE" }), task("b", { status: "TODO", dueDate: "2026-10-30" }), task("c", { status: "TODO", dueDate: "2026-10-01" }), task("d", { status: "DOING" })],
      TODAY,
    );
    expect(cols.TODO.map((t) => t.id)).toEqual(["c", "b"]);
    expect(cols.DOING.map((t) => t.id)).toEqual(["d"]);
    expect(cols.DONE.map((t) => t.id)).toEqual(["a"]);
  });
  it("la colonne Fait garde la plus récemment terminée en tête", () => {
    const cols = groupByStatus(
      [task("vieille", { status: "DONE", completedAt: "2026-10-01T10:00:00.000Z" }), task("neuve", { status: "DONE", completedAt: "2026-10-19T10:00:00.000Z" })],
      TODAY,
    );
    expect(cols.DONE.map((t) => t.id)).toEqual(["neuve", "vieille"]);
  });
});

describe("filtres", () => {
  it("filtre envoyé à l'accès", () => {
    expect(toApiFilter({ status: "all", type: "all", priority: "all" })).toEqual({});
    expect(toApiFilter({ status: "DOING", type: "ux", priority: "all" })).toEqual({ status: "DOING", type: "ux" });
  });
  it("correspondance et filtre local", () => {
    expect(matchesApiFilter(task("a", { priority: "HIGH" }), { priority: "HIGH" })).toBe(true);
    expect(matchesApiFilter(task("a", { priority: "LOW" }), { priority: "HIGH" })).toBe(false);
    const list = [task("a", { dueDate: "2026-10-01" }), task("b")];
    expect(applyLocalFilter(list, { overdueOnly: true }, TODAY).map((t) => t.id)).toEqual(["a"]);
    expect(applyLocalFilter(list, { overdueOnly: false }, TODAY)).toHaveLength(2);
  });
  it("parseChoice", () => {
    expect(parseChoice("DOING", ["TODO", "DOING", "DONE"] as const)).toBe("DOING");
    expect(parseChoice("x", ["TODO", "DOING", "DONE"] as const)).toBe("all");
  });
  it("boutons de statut", () => {
    expect(statusActions("TODO").map((a) => a.label)).toEqual(["Passer à : En cours", "Terminer"]);
    expect(statusActions("DOING").map((a) => a.to)).toEqual(["DONE", "TODO"]);
    expect(statusActions("DONE")).toEqual([{ to: "TODO", label: "Remettre à faire" }]);
  });
});

describe("formulaire", () => {
  it("création : titre obligatoire, messages français", () => {
    const r = buildTaskCreate({ ...EMPTY_TASK_FORM, title: "   " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.title).toBe("Le titre est obligatoire.");
  });
  it("création : limites de longueur", () => {
    const r = buildTaskCreate({ ...EMPTY_TASK_FORM, title: "x".repeat(201), assignee: "y".repeat(81), description: "z".repeat(5001) });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.title).toContain("200");
      expect(r.errors.assignee).toContain("80");
      expect(r.errors.description).toContain("5000");
    }
  });
  it("création : défauts et champs vides à null", () => {
    const r = buildTaskCreate({ ...EMPTY_TASK_FORM, title: "  Nouvelle  " });
    expect(r).toMatchObject({ ok: true, value: { title: "Nouvelle", type: "other", priority: "NORMAL", assignee: null, dueDate: null, description: null } });
  });
  it("création : date invalide refusée près du champ", () => {
    const r = buildTaskCreate({ ...EMPTY_TASK_FORM, title: "a", dueDate: "2026-13-45" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.dueDate).toContain("Date invalide");
  });
  it("modification : seuls les champs changés sont envoyés, un champ vidé devient null", () => {
    const t = task("a", { title: "Titre", assignee: "Camille", dueDate: "2026-10-30", description: "Texte", priority: "HIGH" });
    const v = formFromTask(t);
    expect(buildTaskUpdate(t, { ...v, priority: "LOW" })).toEqual({ ok: true, value: { priority: "LOW" } });
    expect(buildTaskUpdate(t, { ...v, assignee: "", dueDate: "", description: "  " })).toEqual({
      ok: true,
      value: { assignee: null, dueDate: null, description: null },
    });
  });
  it("modification : rien à enregistrer, titre vidé", () => {
    const t = task("a");
    const none = buildTaskUpdate(t, formFromTask(t));
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.errors.form).toBe("Aucune modification à enregistrer.");
    const empty = buildTaskUpdate(t, { ...formFromTask(t), title: "" });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errors.title).toBe("Le titre est obligatoire.");
  });
});
