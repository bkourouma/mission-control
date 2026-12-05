import { describe, expect, it } from "vitest";
import {
  absolutePageUrl,
  IDEA_PRIORITIES,
  IDEA_PRIORITY_LABELS,
  IDEA_SOURCES,
  IDEA_SOURCE_LABELS,
  IDEA_STATUSES,
  IDEA_STATUS_LABELS,
  IDEA_TYPES,
  IDEA_TYPE_LABELS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_SOURCE_KINDS,
  TASK_SOURCE_KIND_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  ideaDedupKey,
  ideaListQuerySchema,
  ideaStatusUpdateSchema,
  ideaToTaskSchema,
  isTaskDueTomorrow,
  isTaskOverdue,
  nextCompletedAt,
  parseIdeaRationale,
  taskCreateSchema,
  taskFromAlert,
  taskFromIdea,
  taskListQuerySchema,
  taskMarker,
  taskMarkers,
  taskUpdateSchema,
  type TaskMarker,
} from "./types";

describe("absolutePageUrl", () => {
  it("garde telle quelle une adresse absolue (http ou https)", () => {
    expect(absolutePageUrl("https://exemple.com/a?b=1", "autre.com")).toBe("https://exemple.com/a?b=1");
    expect(absolutePageUrl("http://exemple.com/a", null)).toBe("http://exemple.com/a");
  });
  it("complète un chemin avec le domaine du site, avec ou sans « / » initial", () => {
    expect(absolutePageUrl("/location", "exemple.com")).toBe("https://exemple.com/location");
    expect(absolutePageUrl("location", "exemple.com")).toBe("https://exemple.com/location");
    expect(absolutePageUrl("/location", "https://exemple.com/")).toBe("https://exemple.com/location");
  });
  it("null sans page, ou sans domaine pour un chemin", () => {
    expect(absolutePageUrl(null, "exemple.com")).toBeNull();
    expect(absolutePageUrl("  ", "exemple.com")).toBeNull();
    expect(absolutePageUrl("/location", null)).toBeNull();
    expect(absolutePageUrl("/location", "")).toBeNull();
  });
});

describe("constantes du plan d'actions", () => {
  it("compte 7 types d'idée avec un libellé français", () => {
    expect(IDEA_TYPES).toHaveLength(7);
    expect(IDEA_TYPE_LABELS).toEqual({
      strategy: "Stratégie",
      content: "Contenu",
      semantic: "Sémantique",
      technical: "Technique",
      ux: "Expérience utilisateur",
      serp_features: "Éléments de la page de résultats",
      links: "Liens",
    });
  });

  it("TASK_TYPES = les 7 types d'idée + other", () => {
    expect([...TASK_TYPES]).toEqual([...IDEA_TYPES, "other"]);
    expect(TASK_TYPE_LABELS.other).toBe("Autre");
  });

  it("chaque enum a un libellé non vide pour toutes ses valeurs", () => {
    const tables: [readonly string[], Record<string, string>][] = [
      [IDEA_TYPES, IDEA_TYPE_LABELS],
      [IDEA_SOURCES, IDEA_SOURCE_LABELS],
      [IDEA_PRIORITIES, IDEA_PRIORITY_LABELS],
      [IDEA_STATUSES, IDEA_STATUS_LABELS],
      [TASK_TYPES, TASK_TYPE_LABELS],
      [TASK_PRIORITIES, TASK_PRIORITY_LABELS],
      [TASK_STATUSES, TASK_STATUS_LABELS],
      [TASK_SOURCE_KINDS, TASK_SOURCE_KIND_LABELS],
    ];
    for (const [values, labels] of tables) {
      expect(Object.keys(labels).sort()).toEqual([...values].sort());
      for (const v of values) expect(labels[v].length).toBeGreaterThan(0);
    }
  });

  it("libellés de statuts, priorités et sources", () => {
    expect(TASK_STATUS_LABELS).toEqual({ TODO: "À faire", DOING: "En cours", DONE: "Fait" });
    expect(TASK_PRIORITY_LABELS).toEqual({ LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" });
    expect(IDEA_PRIORITY_LABELS).toEqual({ high: "Haute", medium: "Moyenne", low: "Basse" });
    expect(IDEA_STATUS_LABELS.NEW).toBe("Nouvelle");
    expect(TASK_SOURCE_KIND_LABELS.manual).toBe("Saisie libre");
    expect(IDEA_SOURCE_LABELS.gsc).toBe("Search Console");
  });
});

describe("idées", () => {
  describe("ideaDedupKey", () => {
    const o = { siteId: "s1", rule: "Striking-Distance", subject: "https://Exemple.fr/Page" };
    it("donne la clé attendue", () => {
      expect(ideaDedupKey(o)).toBe("idea:s1:striking-distance:https%3A%2F%2Fexemple.fr%2Fpage");
    });
    it("encode « : » dans l'objet", () => {
      expect(ideaDedupKey({ ...o, subject: "a:b" })).toBe("idea:s1:striking-distance:a%3Ab");
      expect(ideaDedupKey({ ...o, subject: "a:b" }).split(":")).toHaveLength(4);
    });
    it("est déterministe, insensible à la casse et aux bords", () => {
      expect(ideaDedupKey({ ...o })).toBe(ideaDedupKey(o));
      expect(ideaDedupKey({ siteId: "s1", rule: "  striking-distance ", subject: "  HTTPS://EXEMPLE.FR/PAGE " })).toBe(ideaDedupKey(o));
    });
    it("change avec le site, la règle ou l'objet", () => {
      expect(ideaDedupKey({ ...o, siteId: "s2" })).not.toBe(ideaDedupKey(o));
      expect(ideaDedupKey({ ...o, rule: "low-ctr" })).not.toBe(ideaDedupKey(o));
      expect(ideaDedupKey({ ...o, subject: "autre" })).not.toBe(ideaDedupKey(o));
    });
  });

  describe("parseIdeaRationale", () => {
    it("renvoie {} pour null, undefined, vide", () => {
      expect(parseIdeaRationale(null)).toEqual({});
      expect(parseIdeaRationale(undefined)).toEqual({});
      expect(parseIdeaRationale("")).toEqual({});
    });
    it("renvoie {} pour un JSON invalide ou hors format, sans lever", () => {
      expect(() => parseIdeaRationale("{oups")).not.toThrow();
      expect(parseIdeaRationale("{oups")).toEqual({});
      expect(parseIdeaRationale("[1]")).toEqual({});
      expect(parseIdeaRationale('{"a":{"b":1}}')).toEqual({});
      expect(parseIdeaRationale('{"a":[1]}')).toEqual({});
    });
    it("lit un objet de valeurs simples", () => {
      expect(parseIdeaRationale('{"position":11.4,"query":"seo","ok":true,"x":null}')).toEqual({ position: 11.4, query: "seo", ok: true, x: null });
    });
  });

  it("ideaStatusUpdateSchema accepte NEW et DISMISSED seulement", () => {
    expect(ideaStatusUpdateSchema.safeParse({ status: "NEW" }).success).toBe(true);
    expect(ideaStatusUpdateSchema.safeParse({ status: "DISMISSED" }).success).toBe(true);
    expect(ideaStatusUpdateSchema.safeParse({ status: "TASKED" }).success).toBe(false);
    expect(ideaStatusUpdateSchema.safeParse({}).success).toBe(false);
    expect(ideaStatusUpdateSchema.safeParse({ status: "NEW", truc: 1 }).success).toBe(false);
  });

  describe("ideaListQuerySchema", () => {
    it("limit vaut 100 par défaut, « 50 » devient 50", () => {
      const a = ideaListQuerySchema.safeParse({});
      expect(a.success && a.data.limit).toBe(100);
      const b = ideaListQuerySchema.safeParse({ limit: "50" });
      expect(b.success && b.data.limit).toBe(50);
    });
    it("refuse limit 0 et 201 et les valeurs inconnues", () => {
      expect(ideaListQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
      expect(ideaListQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
      expect(ideaListQuerySchema.safeParse({ type: "autre" }).success).toBe(false);
      expect(ideaListQuerySchema.safeParse({ status: "OPEN" }).success).toBe(false);
      expect(ideaListQuerySchema.safeParse({ priority: "urgent" }).success).toBe(false);
      expect(ideaListQuerySchema.safeParse({ truc: 1 }).success).toBe(false);
    });
    it("accepte des filtres valides", () => {
      expect(ideaListQuerySchema.safeParse({ type: "ux", status: "NEW", priority: "high" }).success).toBe(true);
    });
  });
});

describe("tâches : schémas", () => {
  describe("taskCreateSchema", () => {
    it("un titre seul donne les valeurs par défaut", () => {
      const r = taskCreateSchema.safeParse({ title: "Corriger les titres" });
      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.data).toMatchObject({ title: "Corriger les titres", type: "other", priority: "NORMAL", status: "TODO", sourceKind: "manual" });
      }
    });

    it("rogne le titre", () => {
      const r = taskCreateSchema.safeParse({ title: "  Mon titre  " });
      expect(r.success && r.data.title).toBe("Mon titre");
    });

    it("refuse un titre absent, vide, blanc ou de plus de 200 caractères", () => {
      expect(taskCreateSchema.safeParse({}).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "" }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "   " }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "a".repeat(200) }).success).toBe(true);
      expect(taskCreateSchema.safeParse({ title: "a".repeat(201) }).success).toBe(false);
    });

    it("convertit les textes vides ou blancs en null", () => {
      const r = taskCreateSchema.safeParse({ title: "t", description: "", assignee: "   ", page: "", keyword: "", sourceId: "" });
      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.data.description).toBeNull();
        expect(r.data.assignee).toBeNull();
        expect(r.data.page).toBeNull();
        expect(r.data.keyword).toBeNull();
        expect(r.data.sourceId).toBeNull();
      }
    });

    it("garde les textes renseignés (rognés) et accepte null", () => {
      const r = taskCreateSchema.safeParse({ title: "t", assignee: " Awa ", description: null });
      expect(r.success && r.data.assignee).toBe("Awa");
      expect(r.success && r.data.description).toBeNull();
    });

    it("applique les longueurs maximales des textes", () => {
      expect(taskCreateSchema.safeParse({ title: "t", assignee: "a".repeat(81) }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", description: "a".repeat(5001) }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", page: "a".repeat(2001) }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", keyword: "a".repeat(301) }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", sourceId: "a".repeat(101) }).success).toBe(false);
    });

    it("accepte une échéance valide ou null", () => {
      expect(taskCreateSchema.safeParse({ title: "t", dueDate: "2026-11-15" }).success).toBe(true);
      expect(taskCreateSchema.safeParse({ title: "t", dueDate: "2028-02-29" }).success).toBe(true);
      expect(taskCreateSchema.safeParse({ title: "t", dueDate: null }).success).toBe(true);
    });

    it("refuse une échéance invalide", () => {
      for (const dueDate of ["2026-02-30", "demain", "11/15/2026", "2026-13-01", "2026-1-5", ""]) {
        expect(taskCreateSchema.safeParse({ title: "t", dueDate }).success, dueDate).toBe(false);
      }
    });

    it("refuse un type, une priorité, un statut ou une origine inconnus", () => {
      expect(taskCreateSchema.safeParse({ title: "t", type: "magie" }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", priority: "high" }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", status: "todo" }).success).toBe(false);
      expect(taskCreateSchema.safeParse({ title: "t", sourceKind: "mail" }).success).toBe(false);
    });

    it("accepte toutes les valeurs d'enum valides", () => {
      for (const type of TASK_TYPES) expect(taskCreateSchema.safeParse({ title: "t", type }).success).toBe(true);
      for (const priority of TASK_PRIORITIES) expect(taskCreateSchema.safeParse({ title: "t", priority }).success).toBe(true);
      for (const status of TASK_STATUSES) expect(taskCreateSchema.safeParse({ title: "t", status }).success).toBe(true);
      for (const sourceKind of TASK_SOURCE_KINDS) expect(taskCreateSchema.safeParse({ title: "t", sourceKind }).success).toBe(true);
    });

    it("refuse un champ inconnu", () => {
      expect(taskCreateSchema.safeParse({ title: "t", truc: 1 }).success).toBe(false);
    });
  });

  describe("taskUpdateSchema", () => {
    it("accepte une mise à jour partielle sans ajouter de défaut", () => {
      const r = taskUpdateSchema.safeParse({ title: "Nouveau" });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data).toEqual({ title: "Nouveau" });
    });

    it("refuse un objet vide", () => {
      expect(taskUpdateSchema.safeParse({}).success).toBe(false);
    });

    it("refuse de modifier sourceKind et sourceId", () => {
      expect(taskUpdateSchema.safeParse({ sourceKind: "idea" }).success).toBe(false);
      expect(taskUpdateSchema.safeParse({ sourceId: "x" }).success).toBe(false);
      expect(taskUpdateSchema.safeParse({ title: "t", sourceKind: "idea" }).success).toBe(false);
    });

    it("accepte un statut valide et refuse un statut inconnu", () => {
      expect(taskUpdateSchema.safeParse({ status: "DONE" }).success).toBe(true);
      expect(taskUpdateSchema.safeParse({ status: "FINI" }).success).toBe(false);
    });

    it("permet de vider l'échéance et un texte", () => {
      const r = taskUpdateSchema.safeParse({ dueDate: null, assignee: "" });
      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.data.dueDate).toBeNull();
        expect(r.data.assignee).toBeNull();
      }
    });

    it("refuse un titre vide et une échéance invalide", () => {
      expect(taskUpdateSchema.safeParse({ title: " " }).success).toBe(false);
      expect(taskUpdateSchema.safeParse({ dueDate: "2026-02-30" }).success).toBe(false);
    });
  });

  describe("taskListQuerySchema", () => {
    it("limit vaut 200 par défaut, « 50 » devient 50", () => {
      const a = taskListQuerySchema.safeParse({});
      expect(a.success && a.data.limit).toBe(200);
      const b = taskListQuerySchema.safeParse({ limit: "50" });
      expect(b.success && b.data.limit).toBe(50);
    });
    it("borne limit de 1 à 500", () => {
      expect(taskListQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
      expect(taskListQuerySchema.safeParse({ limit: 500 }).success).toBe(true);
      expect(taskListQuerySchema.safeParse({ limit: 501 }).success).toBe(false);
    });
    it("refuse les valeurs et champs inconnus", () => {
      expect(taskListQuerySchema.safeParse({ status: "OPEN" }).success).toBe(false);
      expect(taskListQuerySchema.safeParse({ type: "magie" }).success).toBe(false);
      expect(taskListQuerySchema.safeParse({ priority: "high" }).success).toBe(false);
      expect(taskListQuerySchema.safeParse({ truc: 1 }).success).toBe(false);
    });
    it("accepte des filtres valides", () => {
      expect(taskListQuerySchema.safeParse({ status: "DOING", type: "other", priority: "URGENT" }).success).toBe(true);
    });
  });

  describe("ideaToTaskSchema", () => {
    it("accepte un objet vide", () => {
      expect(ideaToTaskSchema.safeParse({}).success).toBe(true);
    });
    it("accepte assignee, échéance et priorité", () => {
      const r = ideaToTaskSchema.safeParse({ assignee: " Awa ", dueDate: "2026-12-01", priority: "HIGH" });
      expect(r.success).toBe(true);
      if (r.success) expect(r.data).toEqual({ assignee: "Awa", dueDate: "2026-12-01", priority: "HIGH" });
    });
    it("refuse une échéance invalide, une priorité inconnue et un champ inconnu", () => {
      expect(ideaToTaskSchema.safeParse({ dueDate: "2026-02-30" }).success).toBe(false);
      expect(ideaToTaskSchema.safeParse({ priority: "high" }).success).toBe(false);
      expect(ideaToTaskSchema.safeParse({ title: "x" }).success).toBe(false);
    });
  });
});

describe("conversions en tâche", () => {
  const idea = {
    id: "idea1",
    type: "content" as const,
    title: "Étoffer la page services",
    page: "https://exemple.fr/services",
    keyword: "audit seo",
    priority: "medium" as const,
  };

  describe("taskFromIdea", () => {
    it("reprend titre, type, page et mot-clé", () => {
      const t = taskFromIdea(idea);
      expect(t).toMatchObject({ title: idea.title, type: "content", page: idea.page, keyword: "audit seo", status: "TODO" });
    });

    it("déduit la priorité de celle de l'idée", () => {
      expect(taskFromIdea({ ...idea, priority: "high" }).priority).toBe("HIGH");
      expect(taskFromIdea({ ...idea, priority: "medium" }).priority).toBe("NORMAL");
      expect(taskFromIdea({ ...idea, priority: "low" }).priority).toBe("LOW");
    });

    it("accepte une surcharge d'assignee, d'échéance et de priorité", () => {
      const t = taskFromIdea(idea, { assignee: "Awa", dueDate: "2026-12-01", priority: "URGENT" });
      expect(t).toMatchObject({ assignee: "Awa", dueDate: "2026-12-01", priority: "URGENT" });
    });

    it("sans surcharge, assignee et échéance sont null", () => {
      const t = taskFromIdea(idea);
      expect(t.assignee).toBeNull();
      expect(t.dueDate).toBeNull();
    });

    it("pose sourceKind idea et sourceId = id de l'idée", () => {
      const t = taskFromIdea(idea);
      expect(t.sourceKind).toBe("idea");
      expect(t.sourceId).toBe("idea1");
    });

    it("rogne le titre à 200 caractères", () => {
      expect(taskFromIdea({ ...idea, title: "a".repeat(300) }).title).toHaveLength(200);
      expect(taskFromIdea({ ...idea, title: "  titre  " }).title).toBe("titre");
    });

    it("garde un titre de repli si celui de l'idée est blanc", () => {
      expect(taskFromIdea({ ...idea, title: "   " }).title).toBe("Idée du plan d'actions");
    });

    it("gère une idée sans page ni mot-clé", () => {
      const t = taskFromIdea({ ...idea, page: null, keyword: null });
      expect(t.page).toBeNull();
      expect(t.keyword).toBeNull();
    });

    it("produit un résultat valide pour taskCreateSchema, pour tous les types et priorités", () => {
      for (const type of IDEA_TYPES) {
        for (const priority of IDEA_PRIORITIES) {
          expect(taskCreateSchema.safeParse(taskFromIdea({ ...idea, type, priority })).success).toBe(true);
        }
      }
      expect(taskCreateSchema.safeParse(taskFromIdea({ ...idea, title: "a".repeat(300) }, { dueDate: "2026-12-01", assignee: "Awa" })).success).toBe(true);
    });
  });

  describe("taskFromAlert", () => {
    const alert = { id: "al1", title: "Chute de position", severity: "critical" as const, subject: "k1" };

    it("déduit la priorité de la sévérité", () => {
      expect(taskFromAlert({ ...alert, severity: "critical" }).priority).toBe("URGENT");
      expect(taskFromAlert({ ...alert, severity: "warning" }).priority).toBe("NORMAL");
      expect(taskFromAlert({ ...alert, severity: "info" }).priority).toBe("LOW");
    });

    it("pose sourceKind alert, sourceId et le titre de l'alerte", () => {
      expect(taskFromAlert(alert)).toMatchObject({ title: "Chute de position", sourceKind: "alert", sourceId: "al1", type: "other", status: "TODO" });
    });

    it("rogne le titre à 200 caractères et prévoit un repli", () => {
      expect(taskFromAlert({ ...alert, title: "a".repeat(250) }).title).toHaveLength(200);
      expect(taskFromAlert({ ...alert, title: " " }).title).toBe("Alerte SEO");
    });

    it("produit un résultat valide pour taskCreateSchema", () => {
      for (const severity of ["info", "warning", "critical"] as const) {
        expect(taskCreateSchema.safeParse(taskFromAlert({ ...alert, severity })).success).toBe(true);
      }
    });
  });
});

describe("nextCompletedAt", () => {
  const now = new Date("2026-10-22T09:30:00.000Z");
  const old = "2026-10-01T08:00:00.000Z";

  it("TODO → DONE pose now", () => {
    expect(nextCompletedAt({ from: "TODO", to: "DONE", completedAt: null, now })).toBe("2026-10-22T09:30:00.000Z");
  });
  it("DOING → DONE pose now", () => {
    expect(nextCompletedAt({ from: "DOING", to: "DONE", completedAt: null, now })).toBe("2026-10-22T09:30:00.000Z");
  });
  it("DONE → DONE garde la date existante", () => {
    expect(nextCompletedAt({ from: "DONE", to: "DONE", completedAt: old, now })).toBe(old);
  });
  it("DONE → DONE sans date en pose une", () => {
    expect(nextCompletedAt({ from: "DONE", to: "DONE", completedAt: null, now })).toBe("2026-10-22T09:30:00.000Z");
  });
  it("DONE → TODO et DONE → DOING donnent null", () => {
    expect(nextCompletedAt({ from: "DONE", to: "TODO", completedAt: old, now })).toBeNull();
    expect(nextCompletedAt({ from: "DONE", to: "DOING", completedAt: old, now })).toBeNull();
  });
  it("TODO → DOING donne null", () => {
    expect(nextCompletedAt({ from: "TODO", to: "DOING", completedAt: null, now })).toBeNull();
  });
  it("un statut non terminé retire toute date résiduelle", () => {
    expect(nextCompletedAt({ from: "TODO", to: "TODO", completedAt: old, now })).toBeNull();
  });
});

describe("échéances", () => {
  const today = "2026-10-22";
  const t = (status: "TODO" | "DOING" | "DONE", dueDate: string | null) => ({ status, dueDate });

  describe("isTaskOverdue", () => {
    it("vrai quand l'échéance est dépassée", () => {
      expect(isTaskOverdue(t("TODO", "2026-10-21"), today)).toBe(true);
      expect(isTaskOverdue(t("DOING", "2025-01-01"), today)).toBe(true);
    });
    it("faux le jour même et le lendemain", () => {
      expect(isTaskOverdue(t("TODO", "2026-10-22"), today)).toBe(false);
      expect(isTaskOverdue(t("TODO", "2026-10-23"), today)).toBe(false);
    });
    it("faux sans échéance ou si la tâche est faite", () => {
      expect(isTaskOverdue(t("TODO", null), today)).toBe(false);
      expect(isTaskOverdue(t("DONE", "2026-10-01"), today)).toBe(false);
    });
  });

  describe("isTaskDueTomorrow", () => {
    it("vrai quand l'échéance est demain", () => {
      expect(isTaskDueTomorrow(t("TODO", "2026-10-23"), today)).toBe(true);
      expect(isTaskDueTomorrow(t("DOING", "2026-10-23"), today)).toBe(true);
    });
    it("faux le jour même, hier ou après-demain", () => {
      expect(isTaskDueTomorrow(t("TODO", "2026-10-22"), today)).toBe(false);
      expect(isTaskDueTomorrow(t("TODO", "2026-10-21"), today)).toBe(false);
      expect(isTaskDueTomorrow(t("TODO", "2026-10-24"), today)).toBe(false);
    });
    it("gère le changement de mois", () => {
      expect(isTaskDueTomorrow(t("TODO", "2026-03-01"), "2026-02-28")).toBe(true);
      expect(isTaskDueTomorrow(t("TODO", "2026-11-01"), "2026-10-31")).toBe(true);
    });
    it("gère le changement d'année", () => {
      expect(isTaskDueTomorrow(t("TODO", "2027-01-01"), "2026-12-31")).toBe(true);
    });
    it("gère le 29 février d'une année bissextile", () => {
      expect(isTaskDueTomorrow(t("TODO", "2028-02-29"), "2028-02-28")).toBe(true);
      expect(isTaskDueTomorrow(t("TODO", "2028-03-01"), "2028-02-29")).toBe(true);
      expect(isTaskDueTomorrow(t("TODO", "2028-03-01"), "2028-02-28")).toBe(false);
    });
    it("faux si la tâche est faite ou sans échéance", () => {
      expect(isTaskDueTomorrow(t("DONE", "2026-10-23"), today)).toBe(false);
      expect(isTaskDueTomorrow(t("TODO", null), today)).toBe(false);
    });
    it("faux si today est invalide", () => {
      expect(isTaskDueTomorrow(t("TODO", "2026-10-23"), "demain")).toBe(false);
      expect(isTaskDueTomorrow(t("TODO", "2026-02-31"), "2026-02-30")).toBe(false);
      expect(isTaskDueTomorrow(t("TODO", "2026-10-23"), "")).toBe(false);
    });
  });
});

describe("marqueurs sur les courbes", () => {
  const task = (id: string, title: string, completedAt: string | null, status: "TODO" | "DOING" | "DONE" = "DONE") => ({ id, title, status, completedAt });

  describe("taskMarker", () => {
    it("tâche faite : date au jour UTC, libellé et taskId", () => {
      expect(taskMarker(task("t1", "Corriger les titres", "2026-10-22T23:30:00.000Z"))).toEqual({
        date: "2026-10-22",
        label: "Corriger les titres",
        taskId: "t1",
      });
    });
    it("null si la tâche n'est pas faite ou n'a pas de date", () => {
      expect(taskMarker(task("t1", "x", "2026-10-22T10:00:00.000Z", "TODO"))).toBeNull();
      expect(taskMarker(task("t1", "x", "2026-10-22T10:00:00.000Z", "DOING"))).toBeNull();
      expect(taskMarker(task("t1", "x", null))).toBeNull();
    });
    it("null si la date n'est pas lisible", () => {
      expect(taskMarker(task("t1", "x", "pas une date"))).toBeNull();
      expect(taskMarker(task("t1", "x", "2026-02-30T10:00:00.000Z"))).toBeNull();
    });
    it("garde un libellé de 60 caractères tel quel", () => {
      const title = "a".repeat(60);
      expect(taskMarker(task("t1", title, "2026-10-22T10:00:00.000Z"))?.label).toBe(title);
    });
    it("tronque un libellé de plus de 60 caractères avec « … » (60 au total)", () => {
      const label = taskMarker(task("t1", "a".repeat(100), "2026-10-22T10:00:00.000Z"))?.label ?? "";
      expect(label).toHaveLength(60);
      expect(label.endsWith("…")).toBe(true);
      expect(label).toBe(`${"a".repeat(59)}…`);
    });
    it("rogne le titre avant de mesurer", () => {
      expect(taskMarker(task("t1", `  ${"a".repeat(60)}  `, "2026-10-22T10:00:00.000Z"))?.label).toBe("a".repeat(60));
    });
    it("titre blanc : « Tâche réalisée »", () => {
      expect(taskMarker(task("t1", "   ", "2026-10-22T10:00:00.000Z"))?.label).toBe("Tâche réalisée");
      expect(taskMarker(task("t1", "", "2026-10-22T10:00:00.000Z"))?.label).toBe("Tâche réalisée");
    });
  });

  describe("taskMarkers", () => {
    const tasks = [
      task("c", "Zèbre", "2026-10-20T10:00:00.000Z"),
      task("a", "Abeille", "2026-10-20T11:00:00.000Z"),
      task("b", "Mi-mois", "2026-10-10T10:00:00.000Z"),
      task("d", "À faire", "2026-10-15T10:00:00.000Z", "TODO"),
      task("e", "Sans date", null),
      task("f", "Début", "2026-10-01T00:00:00.000Z"),
      task("g", "Fin", "2026-10-31T23:59:59.000Z"),
    ];

    it("sans intervalle : toutes les tâches faites datées, triées par date puis libellé", () => {
      expect(taskMarkers(tasks).map((m) => m.taskId)).toEqual(["f", "b", "a", "c", "g"]);
    });
    it("filtre par intervalle, bornes incluses", () => {
      expect(taskMarkers(tasks, { from: "2026-10-01", to: "2026-10-31" }).map((m) => m.taskId)).toEqual(["f", "b", "a", "c", "g"]);
      expect(taskMarkers(tasks, { from: "2026-10-10", to: "2026-10-20" }).map((m) => m.taskId)).toEqual(["b", "a", "c"]);
      expect(taskMarkers(tasks, { from: "2026-10-11", to: "2026-10-19" })).toEqual([]);
    });
    it("trie les libellés selon l'ordre français (É avant F)", () => {
      const r = taskMarkers([task("1", "Fusion", "2026-10-01T00:00:00Z"), task("2", "Écrire", "2026-10-01T00:00:00Z")]);
      expect(r.map((m) => m.label)).toEqual(["Écrire", "Fusion"]);
    });
    it("ne modifie pas la liste d'entrée", () => {
      const copy = [...tasks];
      taskMarkers(tasks);
      expect(tasks).toEqual(copy);
    });
    it("renvoie une liste vide pour une entrée vide", () => {
      expect(taskMarkers([])).toEqual([]);
    });
    it("la forme est compatible avec { date: string; label: string }", () => {
      const markers: { date: string; label: string }[] = taskMarkers(tasks);
      const m: TaskMarker | null = taskMarker(tasks[0]);
      expect(markers.length).toBeGreaterThan(0);
      expect(m && Object.keys(m).sort()).toEqual(["date", "label", "taskId"]);
    });
  });
});
