import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { TASK_PRIORITIES, TASK_SOURCE_KINDS, TASK_STATUSES, TASK_TYPES, isTaskDueTomorrow, isTaskOverdue } from "@/lib/seo/actions/types";
import type { TasksApi } from "./api-types";
import { createDemoTasksApi } from "./demo-tasks";
import { localToday } from "./tasks-logic";

const NOW = new Date(2026, 9, 20, 12, 0, 0);
const TODAY = localToday(NOW);

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("Une erreur était attendue.");
}

describe("createDemoTasksApi", () => {
  it("jeu de données varié et reproductible", async () => {
    const tasks = await createDemoTasksApi({ now: NOW }).listTasks();
    expect(tasks.length).toBeGreaterThanOrEqual(10);
    expect(new Set(tasks.map((t) => t.type))).toEqual(new Set(TASK_TYPES));
    expect(new Set(tasks.map((t) => t.priority))).toEqual(new Set(TASK_PRIORITIES));
    expect(new Set(tasks.map((t) => t.status))).toEqual(new Set(TASK_STATUSES));
    expect(new Set(tasks.map((t) => t.sourceKind))).toEqual(new Set(TASK_SOURCE_KINDS));
    expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
    expect(await createDemoTasksApi({ now: NOW }).listTasks()).toEqual(tasks);
  });

  it("2 ou 3 retards, 1 échéance demain, tâches faites datées", async () => {
    const tasks = await createDemoTasksApi({ now: NOW }).listTasks();
    const late = tasks.filter((t) => isTaskOverdue(t, TODAY));
    expect(late.length).toBeGreaterThanOrEqual(2);
    expect(late.length).toBeLessThanOrEqual(3);
    expect(tasks.filter((t) => isTaskDueTomorrow(t, TODAY))).toHaveLength(1);
    const done = tasks.filter((t) => t.status === "DONE");
    expect(done.length).toBeGreaterThan(0);
    for (const t of done) expect(t.completedAt).not.toBeNull();
    for (const t of tasks.filter((x) => x.status !== "DONE")) expect(t.completedAt).toBeNull();
  });

  it("filtre par statut, type et priorité", async () => {
    const api = createDemoTasksApi({ now: NOW });
    const all = await api.listTasks();
    expect((await api.listTasks({ status: "DOING" })).every((t) => t.status === "DOING")).toBe(true);
    expect((await api.listTasks({ type: "technical" })).map((t) => t.type)).toContain("technical");
    expect((await api.listTasks({ priority: "URGENT" })).every((t) => t.priority === "URGENT")).toBe(true);
    const both = await api.listTasks({ status: "TODO", priority: "HIGH" });
    expect(both.length).toBe(all.filter((t) => t.status === "TODO" && t.priority === "HIGH").length);
  });

  it("crée avec les valeurs par défaut, valide, et renvoie des copies", async () => {
    const api = createDemoTasksApi({ now: NOW });
    const before = (await api.listTasks()).length;
    const created = await api.createTask({ title: "  Nouvelle tâche ", type: "other", priority: "NORMAL", status: "TODO", sourceKind: "manual" });
    expect(created).toMatchObject({ title: "Nouvelle tâche", status: "TODO", completedAt: null, sourceKind: "manual" });
    expect(await api.listTasks()).toHaveLength(before + 1);
    created.title = "Modifié hors de l'api";
    expect((await api.listTasks()).find((t) => t.id === created.id)?.title).toBe("Nouvelle tâche");

    const err = await failure(api.createTask({ title: "   ", type: "other", priority: "NORMAL", status: "TODO", sourceKind: "manual" }));
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(400);
    expect(err.message).toBe("Le titre est obligatoire.");
  });

  it("completedAt posé au passage à Fait, effacé à la réouverture, conservé sinon", async () => {
    const api = createDemoTasksApi({ now: NOW });
    const todo = (await api.listTasks({ status: "TODO" }))[0];
    const done = await api.updateTask(todo.id, { status: "DONE" });
    expect(done.completedAt).toBe(NOW.toISOString());
    expect((await api.updateTask(todo.id, { title: "Autre titre" })).completedAt).toBe(NOW.toISOString());
    const reopened = await api.updateTask(todo.id, { status: "TODO" });
    expect(reopened.completedAt).toBeNull();
    expect(reopened.title).toBe("Autre titre");
  });

  it("met à jour un champ vidé en null, refuse un corps invalide, 404 français", async () => {
    const api = createDemoTasksApi({ now: NOW });
    const withAssignee = (await api.listTasks()).find((t) => t.assignee)!;
    expect((await api.updateTask(withAssignee.id, { assignee: null })).assignee).toBeNull();
    const bad = await failure(api.updateTask(withAssignee.id, {}));
    expect(bad.status).toBe(400);
    expect(bad.message).toBe("Aucune modification à enregistrer.");
    const missing = await failure(api.updateTask("inconnue", { title: "x" }));
    expect(missing.status).toBe(404);
    expect(missing.message).toBe("Tâche introuvable.");
    expect((await failure(api.deleteTask("inconnue"))).status).toBe(404);
  });

  it("supprime une tâche", async () => {
    const api = createDemoTasksApi({ now: NOW });
    const [first] = await api.listTasks();
    await api.deleteTask(first.id);
    expect((await api.listTasks()).some((t) => t.id === first.id)).toBe(false);
  });

  it("état propre à chaque instance, méthodes utilisables détachées", async () => {
    const a = createDemoTasksApi({ now: NOW });
    const b = createDemoTasksApi({ now: NOW });
    const { createTask } = { ...a } as TasksApi;
    await createTask({ title: "Seulement dans a", type: "other", priority: "NORMAL", status: "TODO", sourceKind: "manual" });
    expect((await a.listTasks()).length).toBe((await b.listTasks()).length + 1);
  });
});
