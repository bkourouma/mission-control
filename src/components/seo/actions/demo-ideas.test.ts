import { describe, expect, it } from "vitest";
import { ideaToTaskSchema, IDEA_SOURCES, IDEA_TYPES, taskCreateSchema, type SeoTaskDto } from "@/lib/seo/actions/types";
import { createDemoIdeasApi } from "./demo-ideas";

const NOW = new Date("2026-10-20T12:00:00.000Z");
const make = (o = {}) => createDemoIdeasApi({ now: NOW, ...o });

describe("démonstration des idées", () => {
  it("au moins 16 idées, 7 types et 6 sources couverts, justifications chiffrées", async () => {
    const { ideas, refreshedAt } = await make().listIdeas();
    expect(ideas.length).toBeGreaterThanOrEqual(16);
    expect(new Set(ideas.map((i) => i.type))).toEqual(new Set(IDEA_TYPES));
    expect(new Set(ideas.map((i) => i.source))).toEqual(new Set(IDEA_SOURCES));
    expect(new Set(ideas.map((i) => i.priority)).size).toBe(3);
    expect(ideas.filter((i) => i.status === "TASKED").length).toBeGreaterThan(0);
    expect(ideas.filter((i) => i.status === "DISMISSED").length).toBeGreaterThan(0);
    expect(ideas.filter((i) => i.status === "NEW").length).toBeGreaterThan(10);
    for (const i of ideas) expect(Object.keys(i.rationale).length).toBeGreaterThan(0);
    expect(refreshedAt).not.toBeNull();
    expect(new Set(ideas.map((i) => i.id)).size).toBe(ideas.length);
  });

  it("propose une idée « Optimiser la page » avec adresse absolue et une idée « Créer un contenu » sans page", async () => {
    const { ideas } = await make().listIdeas();
    const optimize = ideas.find((i) => i.title.startsWith("Optimiser la page"));
    const create = ideas.find((i) => i.title.startsWith("Créer un contenu"));
    expect(optimize).toMatchObject({ rule: "tracked-keyword-without-document", pageUrl: "https://exemple.com/services/referencement-local" });
    expect(optimize?.opportunity?.effort).toBe("medium");
    expect(create).toMatchObject({ rule: "tracked-keyword-without-document", page: null, pageUrl: null });
    expect(create?.opportunity?.effort).toBe("large");
    for (const i of ideas) expect(i.pageUrl === null || i.pageUrl.startsWith("https://")).toBe(true);
  });

  it("est reproductible", async () => {
    expect(await make().listIdeas()).toEqual(await make().listIdeas());
  });

  it("trie par score d'opportunité décroissant, sans score en dernier, puis priorité et ancienneté", async () => {
    const { ideas } = await make().listIdeas();
    const rank = { high: 0, medium: 1, low: 2 } as const;
    expect(ideas.some((i) => i.opportunityScore === null)).toBe(true);
    expect(ideas.some((i) => (i.opportunityScore ?? 0) > 0)).toBe(true);
    for (const i of ideas) {
      expect(i.opportunityScore === null).toBe(i.opportunity === null || i.opportunity.score === null);
      if (i.opportunityScore !== null) expect(Number.isFinite(i.opportunityScore) && i.opportunityScore >= 0).toBe(true);
    }
    for (let k = 1; k < ideas.length; k++) {
      const a = ideas[k - 1];
      const b = ideas[k];
      if (a.opportunityScore === b.opportunityScore) {
        expect(rank[a.priority] <= rank[b.priority]).toBe(true);
        if (a.priority === b.priority) expect(a.createdAt >= b.createdAt).toBe(true);
      } else if (a.opportunityScore === null) {
        throw new Error("une idée sans score précède une idée avec score");
      } else if (b.opportunityScore !== null) {
        expect(a.opportunityScore > b.opportunityScore).toBe(true);
      }
    }
  });

  it("filtre par type, priorité et statut", async () => {
    const api = make();
    const links = await api.listIdeas({ type: "links" });
    expect(links.ideas.length).toBeGreaterThan(0);
    expect(links.ideas.every((i) => i.type === "links")).toBe(true);
    const high = await api.listIdeas({ priority: "high", status: "NEW" });
    expect(high.ideas.every((i) => i.priority === "high" && i.status === "NEW")).toBe(true);
    const dismissed = await api.listIdeas({ status: "DISMISSED" });
    expect(dismissed.ideas.every((i) => i.status === "DISMISSED")).toBe(true);
  });

  it("actualise : date posée et une idée ajoutée une seule fois", async () => {
    const api = make();
    const before = await api.listIdeas();
    const first = await api.refreshIdeas();
    expect(first.refreshedAt).toBe(NOW.toISOString());
    expect(first.ideas.length).toBe(before.ideas.length + 1);
    const second = await api.refreshIdeas();
    expect(second.ideas.length).toBe(first.ideas.length);
    const filtered = await api.refreshIdeas({ type: "ux" });
    expect(filtered.ideas.every((i) => i.type === "ux")).toBe(true);
  });

  it("écarte puis rétablit", async () => {
    const api = make();
    const [first] = (await api.listIdeas({ status: "NEW" })).ideas;
    const dismissed = await api.setIdeaStatus(first.id, "DISMISSED");
    expect(dismissed.status).toBe("DISMISSED");
    expect(dismissed.updatedAt).toBe(NOW.toISOString());
    expect((await api.listIdeas({ status: "NEW" })).ideas.some((i) => i.id === first.id)).toBe(false);
    expect((await api.setIdeaStatus(first.id, "NEW")).status).toBe("NEW");
    await expect(api.setIdeaStatus("inconnue", "NEW")).rejects.toMatchObject({ status: 404 });
  });

  it("transforme une idée en tâche, puis refuse de recommencer", async () => {
    const api = make();
    const [first] = (await api.listIdeas({ status: "NEW" })).ideas;
    const options = ideaToTaskSchema.parse({ assignee: "Awa", dueDate: "2026-11-02" });
    const { idea, task } = await api.ideaToTask(first.id, options);
    expect(idea.status).toBe("TASKED");
    expect(task.id).toMatch(/^demo-task-/);
    expect(task).toMatchObject({ sourceKind: "idea", sourceId: first.id, assignee: "Awa", dueDate: "2026-11-02", type: first.type });
    await expect(api.ideaToTask(first.id)).rejects.toMatchObject({ status: 409, message: "Cette idée est déjà transformée en tâche." });
    await expect(api.setIdeaStatus(first.id, "DISMISSED")).rejects.toMatchObject({ status: 409 });
  });

  it("passe par createTask quand il est fourni", async () => {
    let seen: unknown = null;
    const api = make({
      createTask: async (input: unknown) => {
        seen = taskCreateSchema.parse(input);
        return { id: "t-1", siteId: "s", createdAt: "", updatedAt: "", completedAt: null, ...(input as object) } as SeoTaskDto;
      },
    });
    const [first] = (await api.listIdeas({ status: "NEW" })).ideas;
    const { task } = await api.ideaToTask(first.id);
    expect(task.id).toBe("t-1");
    expect(seen).toMatchObject({ sourceKind: "idea", sourceId: first.id });
  });
});
