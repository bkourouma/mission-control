import { describe, expect, it, vi } from "vitest";
import {
  actionsHref,
  buildCreateTaskBody,
  buildCreateTaskUrl,
  createTaskFromIssue,
  doneState,
  errorMessageFor,
  MSG_TASK_CREATED,
  MSG_TASK_EXISTS,
  MSG_TASK_FAILED,
  MSG_TASK_FORBIDDEN,
  MSG_TASK_GONE,
  MSG_TASK_NETWORK,
  taskLinkHref,
  stopRowKeys,
  usableIssueId,
  type CreateTaskFetch,
} from "./create-task-logic";

const reply = (status: number, body: unknown): CreateTaskFetch =>
  vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));

describe("requête", () => {
  it("adresse et corps stricts", () => {
    expect(buildCreateTaskUrl("s 1")).toBe("/api/seo/s%201/actions/taches/depuis-audit");
    expect(buildCreateTaskBody(42)).toBe('{"issueId":42}');
    expect(actionsHref("s1")).toBe("/seo/s1/actions");
  });
  it("usableIssueId : entier positif seulement", () => {
    expect(usableIssueId(5)).toBe(true);
    for (const v of [0, -1, 1.5, Number.NaN, null, undefined]) expect(usableIssueId(v)).toBe(false);
  });
  it("le fetch reçoit POST, JSON et l'identifiant", async () => {
    const f = reply(201, { task: {}, created: true });
    await createTaskFromIssue(f, "s1", 7);
    expect(f).toHaveBeenCalledWith("/api/seo/s1/actions/taches/depuis-audit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"issueId":7}',
    });
  });
});

describe("createTaskFromIssue", () => {
  it("201 : tâche créée", async () => {
    expect(await createTaskFromIssue(reply(201, { task: { id: "t" }, created: true }), "s1", 1)).toEqual({ kind: "created", message: MSG_TASK_CREATED, taskId: "t" });
  });
  it("200 : une tâche existe déjà", async () => {
    expect(await createTaskFromIssue(reply(200, { task: { id: "t" }, created: false }), "s1", 1)).toEqual({ kind: "existing", message: MSG_TASK_EXISTS, taskId: "t" });
  });
  it("réponse sans « created » : le code HTTP décide", async () => {
    expect((await createTaskFromIssue(reply(201, {}), "s1", 1)).kind).toBe("created");
    expect((await createTaskFromIssue(reply(200, null), "s1", 1)).kind).toBe("existing");
  });
  it("403 : message sur les droits, quel que soit le corps", async () => {
    expect(await createTaskFromIssue(reply(403, { error: "Accès refusé." }), "s1", 1)).toEqual({ kind: "error", message: MSG_TASK_FORBIDDEN });
  });
  it("404 : le problème n'existe plus", async () => {
    expect(await createTaskFromIssue(reply(404, { error: "Introuvable" }), "s1", 1)).toEqual({ kind: "error", message: MSG_TASK_GONE });
  });
  it("500 avec message : message de la route ; sans message : générique", async () => {
    expect(await createTaskFromIssue(reply(500, { error: "Erreur interne du serveur." }), "s1", 1)).toEqual({ kind: "error", message: "Erreur interne du serveur." });
    expect(await createTaskFromIssue(reply(500, {}), "s1", 1)).toEqual({ kind: "error", message: MSG_TASK_FAILED });
    expect(await createTaskFromIssue(reply(400, { error: "   " }), "s1", 1)).toEqual({ kind: "error", message: MSG_TASK_FAILED });
  });
  it("corps illisible sur une erreur : générique ; sur un succès : le code décide", async () => {
    const illisible = (status: number): CreateTaskFetch => async () => ({ ok: status < 300, status, json: async () => { throw new Error("pas du JSON"); } });
    expect(await createTaskFromIssue(illisible(502), "s1", 1)).toEqual({ kind: "error", message: MSG_TASK_FAILED });
    expect((await createTaskFromIssue(illisible(201), "s1", 1)).kind).toBe("created");
  });
  it("réseau en échec : message de connexion, aucune exception", async () => {
    const f: CreateTaskFetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await createTaskFromIssue(f, "s1", 1)).toEqual({ kind: "error", message: MSG_TASK_NETWORK });
  });
  it("sampleIssueId absent : aucune requête", async () => {
    const f = reply(201, {});
    for (const id of [null, undefined, 0]) {
      expect((await createTaskFromIssue(f, "s1", id)).kind).toBe("error");
    }
    expect(f).not.toHaveBeenCalled();
  });
  it("errorMessageFor", () => {
    expect(errorMessageFor(403, null)).toBe(MSG_TASK_FORBIDDEN);
    expect(errorMessageFor(409, { error: "Conflit." })).toBe("Conflit.");
    expect(errorMessageFor(409, "texte")).toBe(MSG_TASK_FAILED);
  });
});

describe("confirmation et lien vers la tâche", () => {
  it("l'adresse de la tâche cible l'onglet des tâches et sa carte", () => {
    expect(taskLinkHref("s 1", "t9")).toBe("/seo/s%201/actions?onglet=taches#tache-t9");
    expect(taskLinkHref("s1", null)).toBe("/seo/s1/actions?onglet=taches");
  });
  it("tâche créée : libellé « Tâche créée » et lien « Voir la tâche »", async () => {
    const outcome = await createTaskFromIssue(reply(201, { task: { id: "t9" }, created: true }), "s1", 4);
    if (outcome.kind === "error") throw new Error("inattendu");
    expect(doneState(outcome, "s1")).toEqual({
      label: "Tâche créée",
      message: MSG_TASK_CREATED,
      href: "/seo/s1/actions?onglet=taches#tache-t9",
      linkLabel: "Voir la tâche",
    });
  });
  it("second appel pour le même problème : aucune création, le message le dit et donne le lien de la tâche ouverte", async () => {
    const outcome = await createTaskFromIssue(reply(200, { task: { id: "t9" }, created: false }), "s1", 4);
    if (outcome.kind === "error") throw new Error("inattendu");
    const state = doneState(outcome, "s1");
    expect(outcome.kind).toBe("existing");
    expect(state.message).toContain("existe déjà");
    expect(state.href).toBe("/seo/s1/actions?onglet=taches#tache-t9");
  });
  it("réponse sans identifiant de tâche : le lien mène à l'onglet des tâches", async () => {
    const outcome = await createTaskFromIssue(reply(201, { created: true }), "s1", 4);
    if (outcome.kind === "error") throw new Error("inattendu");
    expect(doneState(outcome, "s1").href).toBe("/seo/s1/actions?onglet=taches");
  });
});

describe("touches du bouton dans une ligne ou un panneau", () => {
  it.each([["Enter", 1], [" ", 1], ["Escape", 0], ["Tab", 0]] as const)("%j arrêtée %i fois", (key, times) => {
    const stopPropagation = vi.fn();
    stopRowKeys({ key, stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(times);
  });
});
