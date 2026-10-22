import { describe, expect, it, vi } from "vitest";

// Ces tests restent purs : aucune base ne doit s'ouvrir.
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { earliestOverdueDay, MAX_OVERDUE_DAYS, taskReminderAlert } from "@/lib/seo/actions/reminders";

const base = { taskId: "t1", title: "Corriger les titres", site: "Alpha", siteId: "s1", dueDate: "2026-11-05", appUrl: "https://mc.example.com/" };

describe("taskReminderAlert", () => {
  it("fabrique le rappel de veille avec la clé du contrat", () => {
    const a = taskReminderAlert({ ...base, phase: "due-soon" });
    expect(a.key).toBe("seo:task_due_soon:t1:2026-11-05");
    expect(a.kind).toBe("seo");
    expect(a.text).toBe("📅 Plan d'actions SEO — échéance demain : « Corriger les titres » (Alpha), échéance 05/11/2026\nhttps://mc.example.com/seo/s1/actions");
  });

  it("fabrique le rappel de retard", () => {
    const a = taskReminderAlert({ ...base, phase: "overdue", appUrl: "https://mc.example.com" });
    expect(a.key).toBe("seo:task_overdue:t1:2026-11-05");
    expect(a.text).toBe("⏰ Plan d'actions SEO — tâche en retard : « Corriger les titres » (Alpha), échéance 05/11/2026\nhttps://mc.example.com/seo/s1/actions");
  });

  it("tronque les titres et noms de site trop longs", () => {
    const a = taskReminderAlert({ ...base, phase: "due-soon", title: "x".repeat(300), site: "y".repeat(200) });
    expect(a.text.length).toBeLessThan(260);
    expect(a.text).toContain("…");
  });

  it("tient en deux lignes : la phrase, puis le lien", () => {
    const a = taskReminderAlert({ ...base, phase: "overdue" });
    expect(a.text.split("\n")).toHaveLength(2);
  });
});

describe("earliestOverdueDay", () => {
  it("remonte de 7 jours sans `since`", () => {
    expect(MAX_OVERDUE_DAYS).toBe(7);
    expect(earliestOverdueDay("2026-10-21")).toBe("2026-10-14");
    expect(earliestOverdueDay("2026-03-03")).toBe("2026-02-24");
  });

  it("prend le plus tardif de la limite et du jour de `since`", () => {
    expect(earliestOverdueDay("2026-10-21", new Date(2026, 9, 19, 8))).toBe("2026-10-19");
    expect(earliestOverdueDay("2026-10-21", new Date(2026, 8, 1, 8))).toBe("2026-10-14");
    expect(earliestOverdueDay("2026-10-21", new Date(2026, 9, 14, 8))).toBe("2026-10-14");
  });
});
