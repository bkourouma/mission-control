import { describe, expect, it } from "vitest";
import { auditCheckSourceId, auditIdeaDedupKey, linkTasksToIdeas, subjectOfDedupKey, taskHref } from "./idea-task-link";
import { candidateKey } from "./idea-candidate";
import { concernedPagesText, ideaConcernedPages, taskFromIdea, TASK_PAGES_MAX, type SeoIdeaDto } from "./types";

describe("clés", () => {
  it("l'idée d'un contrôle est retrouvée par sa clé de dédoublonnage", () => {
    expect(auditIdeaDedupKey("s1", "Title-Too-Long")).toBe(candidateKey("s1", { rule: "audit-issue", subject: "title-too-long" }));
    expect(subjectOfDedupKey(auditIdeaDedupKey("s1", "custom:abc"))).toBe("custom:abc");
    expect(subjectOfDedupKey("news:xx")).toBeNull();
    expect(auditCheckSourceId("h1-missing")).toBe("check:h1-missing");
  });
  it("adresse de la tâche", () => {
    expect(taskHref("s 1", "t1")).toBe("/seo/s%201/actions?onglet=taches#tache-t1");
  });
});

describe("linkTasksToIdeas", () => {
  const auditIdea = { id: "i1", dedupKey: auditIdeaDedupKey("s1", "title-too-long"), status: "TASKED" };
  const fromIdea = { id: "i2", dedupKey: candidateKey("s1", { rule: "striking-distance", subject: "mot" }), status: "TASKED" };
  const fresh = { id: "i3", dedupKey: auditIdeaDedupKey("s1", "h1-missing"), status: "NEW" };
  const at = (d: string) => new Date(`2026-12-0${d}T10:00:00Z`);

  it("une tâche née de l'audit est rattachée à l'idée du même contrôle", () => {
    const m = linkTasksToIdeas([auditIdea], [{ id: "t1", sourceKind: "audit_issue", sourceId: "check:title-too-long", status: "TODO", createdAt: at("1") }]);
    expect(m.get("i1")).toBe("t1");
  });
  it("une tâche née d'une idée est rattachée par l'identifiant de l'idée", () => {
    const m = linkTasksToIdeas([fromIdea], [{ id: "t2", sourceKind: "idea", sourceId: "i2", status: "DOING", createdAt: at("1") }]);
    expect(m.get("i2")).toBe("t2");
  });
  it("une idée « Nouvelle » ou sans tâche n'a pas de lien", () => {
    const m = linkTasksToIdeas([fresh, auditIdea], [{ id: "t1", sourceKind: "audit_issue", sourceId: "check:h1-missing", status: "TODO", createdAt: at("1") }]);
    expect(m.size).toBe(0);
  });
  it("une tâche ouverte passe avant une tâche faite, puis la plus ancienne", () => {
    const m = linkTasksToIdeas(
      [auditIdea],
      [
        { id: "done", sourceKind: "audit_issue", sourceId: "check:title-too-long", status: "DONE", createdAt: at("1") },
        { id: "late", sourceKind: "audit_issue", sourceId: "check:title-too-long", status: "TODO", createdAt: at("3") },
        { id: "early", sourceKind: "audit_issue", sourceId: "check:Title-Too-Long", status: "TODO", createdAt: at("2") },
      ],
    );
    expect(m.get("i1")).toBe("early");
  });
});

describe("pages concernées d'une idée", () => {
  it("page, exemples d'audit, pages orphelines et pages en concurrence, sans doublon", () => {
    const pages = ideaConcernedPages({
      page: "https://exemple.com/a/",
      rationale: {
        pages_exemples: "https://exemple.com/a ; https://exemple.com/b",
        exemples: "https://exemple.com/c ; mot-clé sans adresse",
        page_2: "https://exemple.com/e (40 % des impressions)",
        page_1: "https://exemple.com/d (60 % des impressions)",
      },
    });
    expect(pages).toEqual(["https://exemple.com/a/", "https://exemple.com/b", "https://exemple.com/c", "https://exemple.com/d", "https://exemple.com/e"]);
  });
  it("liste bornée", () => {
    const many = Array.from({ length: 30 }, (_, i) => `https://exemple.com/p${i}`).join(" ; ");
    expect(ideaConcernedPages({ rationale: { exemples: many } })).toHaveLength(TASK_PAGES_MAX);
  });
  it("ignore les valeurs qui ne sont pas des adresses", () => {
    expect(ideaConcernedPages({ page: "à créer", rationale: { exemples: "plomberie, chauffage" } })).toEqual([]);
    expect(concernedPagesText([])).toBeNull();
  });
});

describe("taskFromIdea : pages concernées", () => {
  const idea: Pick<SeoIdeaDto, "id" | "type" | "title" | "page" | "keyword" | "priority" | "rationale" | "pageUrl"> = {
    id: "i1",
    type: "technical",
    title: "Corriger : Titres trop longs (3 pages)",
    page: null,
    keyword: null,
    priority: "high",
    pageUrl: null,
    rationale: { pages_exemples: "https://exemple.com/a ; https://exemple.com/b ; https://exemple.com/c" },
  };
  it("la tâche reprend les pages dans sa description", () => {
    const t = taskFromIdea(idea);
    expect(t.description).toBe("Pages concernées :\n- https://exemple.com/a\n- https://exemple.com/b\n- https://exemple.com/c");
    expect(t.sourceKind).toBe("idea");
    expect(t.sourceId).toBe("i1");
  });
  it("idée sans page : description vide, comme avant", () => {
    expect(taskFromIdea({ ...idea, rationale: {} }).description).toBeNull();
    expect(taskFromIdea({ id: "i", type: "content", title: "t", page: null, keyword: null, priority: "low" }).description).toBeNull();
  });
});
