import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TASK_PRIORITY_LABELS, TASK_STATUS_LABELS, TASK_TYPES, TASK_TYPE_LABELS, type SeoTaskDto } from "@/lib/seo/actions/types";
import { createDemoTasksApi } from "./demo-tasks";
import { TaskCard } from "./task-card";
import { TaskForm } from "./task-dialogs";
import { TasksTab } from "./tasks-tab";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const base: SeoTaskDto = {
  id: "t1", siteId: "s", title: "Corriger les redirections", description: "Détail de la tâche", type: "technical", assignee: "Samuel",
  dueDate: "2026-10-15", priority: "URGENT", status: "DOING", completedAt: null, sourceKind: "audit_issue", sourceId: "x", page: "/services", keyword: "seo local",
  createdAt: "2026-10-01T10:00:00.000Z", updatedAt: "2026-10-01T10:00:00.000Z",
};

describe("TasksTab (premier rendu)", () => {
  const h = html(createElement(TasksTab, { api: createDemoTasksApi({ now: new Date(2026, 9, 20, 12) }) }));
  it("filtres étiquetés et option de retard", () => {
    expect(h).toContain(">Statut</label>");
    expect(h).toContain(">Type</label>");
    expect(h).toContain(">Priorité</label>");
    expect(h).toContain("En retard seulement");
    for (const t of TASK_TYPES) expect(h).toContain(TASK_TYPE_LABELS[t]);
    for (const p of ["Toutes", "Basse", "Urgente"]) expect(h).toContain(p);
    for (const s of Object.values(TASK_STATUS_LABELS)) expect(h).toContain(s);
  });
  it("bascule Liste / Tableau et bouton de création", () => {
    expect(h).toContain('aria-label="Présentation des tâches"');
    expect(h.match(/aria-pressed="/g)?.length).toBe(2);
    expect(h).toContain('aria-pressed="true"');
    expect(h).toContain("Liste");
    expect(h).toContain("Tableau");
    expect(h).toContain("Nouvelle tâche");
  });
  it("état de chargement accessible", () => {
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain('aria-label="Chargement des tâches"');
  });
});

describe("TaskCard", () => {
  it("tâche en retard : fond et bordure d'urgence ET mention écrite", () => {
    const h = html(createElement(TaskCard, { task: base, today: "2026-10-20" }));
    expect(h).toContain("En retard de 5 jours");
    expect(h).toContain("border-urgent/60");
    expect(h).toContain("bg-urgent/10");
    expect(h).toContain('data-overdue="true"');
  });
  it("affiche type, priorité, statut, échéance, responsable, origine, page et mot-clé", () => {
    const h = html(createElement(TaskCard, { task: base, today: "2026-10-20" }));
    expect(h).toContain(TASK_TYPE_LABELS.technical);
    expect(h).toContain(`Priorité : ${TASK_PRIORITY_LABELS.URGENT}`);
    expect(h).toContain("Statut : En cours");
    expect(h).toContain("Échéance : jeudi 15 octobre");
    expect(h).toContain("Samuel");
    expect(h).toContain("Problème d&#x27;audit");
    expect(h).toContain("/services");
    expect(h).toContain("seo local");
    expect(h).toContain("Terminer");
    expect(h).toContain("Remettre à faire");
    expect(h).toContain("Modifier");
  });
  it("tâche à jour ou faite : aucune mise en évidence", () => {
    const ok = html(createElement(TaskCard, { task: { ...base, dueDate: "2026-10-30" }, today: "2026-10-20" }));
    expect(ok).not.toContain("En retard");
    expect(ok).not.toContain("border-urgent/60");
    const done = html(createElement(TaskCard, { task: { ...base, status: "DONE", completedAt: "2026-10-17T14:00:00.000Z" }, today: "2026-10-20" }));
    expect(done).not.toContain("En retard");
    expect(done).toContain("Fait le 17 octobre");
  });
  it("sans échéance et avant le montage", () => {
    expect(html(createElement(TaskCard, { task: { ...base, dueDate: null }, today: "2026-10-20" }))).toContain("Sans échéance");
    expect(html(createElement(TaskCard, { task: base, today: null }))).not.toContain("En retard");
  });
});

describe("TaskForm", () => {
  const h = html(createElement(TaskForm, { onSubmit: async () => {}, onCancel: () => {} }));
  it("champs étiquetés avec valeurs par défaut", () => {
    for (const l of ["Titre", "Type", "Priorité", "Responsable (facultatif)", "Échéance (facultatif)", "Description (facultatif)"]) {
      expect(h).toContain(`>${l}</label>`);
    }
    expect(h).toContain('type="date"');
    expect(h).toContain('maxLength="200"');
    expect(h).toContain("0 / 5000 caractères");
    expect(h).toContain("Créer la tâche");
  });
  it("modification : champs préremplis", () => {
    const e = html(createElement(TaskForm, { task: base, onSubmit: async () => {}, onCancel: () => {} }));
    expect(e).toContain('value="Corriger les redirections"');
    expect(e).toContain("Enregistrer");
  });
});
