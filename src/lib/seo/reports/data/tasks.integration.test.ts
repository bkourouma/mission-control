import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataBlock } from "../types";
import type { TaskItem } from "./tasks";
import type { ResolveContext, ResolvedBlock } from "./types";

/**
 * Blocs « Plan d'actions » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : septembre 2026 ; précédente : 2 août → 31 août. Les instants sont à midi (heure locale).
 */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./tasks");
let kit: typeof import("./common");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12, 0, 0);
const ctxOf = (siteId: string, now = at(10, 5)): ResolveContext => ({ siteId, period: PERIOD, now });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-tasks-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./tasks");
  kit = await import("./common");
  for (const id of ["A", "B", "C"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
  const task = (siteId: string, o: { title?: string; type: string; priority: string; status: string; createdAt: Date; completedAt?: Date; dueDate?: string; assignee?: string }) =>
    db.prisma.seoTask.create({ data: { siteId, title: o.title ?? "Titre confidentiel", type: o.type, priority: o.priority, status: o.status, createdAt: o.createdAt, completedAt: o.completedAt ?? null, dueDate: o.dueDate ?? null, assignee: o.assignee ?? null } });
  await task("A", { type: "content", priority: "HIGH", status: "TODO", createdAt: at(9, 5), dueDate: "2026-09-20", assignee: "Awa" });
  await task("A", { type: "technical", priority: "NORMAL", status: "DONE", createdAt: at(9, 8), completedAt: at(9, 15), dueDate: "2026-09-12" });
  await task("A", { type: "content", priority: "URGENT", status: "DONE", createdAt: at(8, 20), completedAt: at(10, 2), dueDate: "2026-09-10" });
  await task("A", { type: "ux", priority: "LOW", status: "TODO", createdAt: at(8, 10), dueDate: "2026-08-20", assignee: "   " });
  await task("A", { type: "strategy", priority: "NORMAL", status: "TODO", createdAt: at(9, 25) });
  await task("A", { type: "links", priority: "NORMAL", status: "TODO", createdAt: at(10, 3), dueDate: "2026-09-01" }); // créée après la période
  for (let i = 0; i < 4; i++) await task("B", { type: "content", priority: "HIGH", status: "TODO", createdAt: at(9, 3 + i), dueDate: "2026-09-04" });
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const metric = (measure: string, compare = true): DataBlock => ({ type: "metric", id: "m", source: "tasks", period: "report", measure, compare });
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("tâches : nombres", () => {
  it("créées, faites, en retard avec comparaison", async () => {
    const count = asType(await mod.resolveTasksBlock(metric("count"), ctxOf("A")), "metric");
    expect([count.value, count.previous, count.change?.good]).toEqual([3, 2, true]);
    const done = asType(await mod.resolveTasksBlock(metric("done"), ctxOf("A")), "metric");
    expect([done.value, done.previous]).toEqual([1, 0]); // la tâche terminée le 2 octobre n'est pas faite en septembre
    const overdue = asType(await mod.resolveTasksBlock(metric("overdue"), ctxOf("A")), "metric");
    // Fin septembre : la tâche du 20 sept., celle du 10 sept. (terminée plus tard) et celle du 20 août.
    expect([overdue.value, overdue.previous, overdue.change?.good]).toEqual([3, 1, false]);
  });

  it("période pas encore finie : le retard se mesure à aujourd'hui", async () => {
    const now = at(9, 15);
    const overdue = asType(await mod.resolveTasksBlock(metric("overdue", false), ctxOf("A", now)), "metric");
    expect(overdue.value).toBe(2); // échéances du 10 sept. et du 20 août, pas celle du 20 sept.
  });

  it("aucune tâche : zéros réels", async () => {
    const m = asType(await mod.resolveTasksBlock(metric("count"), ctxOf("C")), "metric");
    expect([m.value, m.previous, m.note]).toEqual([0, 0, null]);
  });
});

describe("tâches : courbe, tableau, barres, anneau", () => {
  it("courbe : réalisations par jour avec la période précédente", async () => {
    const block: DataBlock = { type: "line", id: "l", source: "tasks", period: "report", measures: ["done", "overdue"], compare: true };
    const line = asType(await mod.resolveTasksBlock(block, ctxOf("A")), "line");
    const [done, overdue] = line.series;
    expect(done.points).toHaveLength(30);
    expect(done.points.find((p) => p.date === "2026-09-15")?.value).toBe(1);
    expect(done.points.find((p) => p.date === "2026-09-16")?.value).toBe(0);
    expect(done.previousPoints).toHaveLength(30);
    expect(overdue.points.find((p) => p.date === "2026-09-30")?.value).toBe(3);
    expect(overdue.points.find((p) => p.date === "2026-09-15")?.value).toBe(2);
  });

  it("tableau par priorité, trié et limité, libellés du contrat", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "tasks", period: "report", dimension: "priority", measures: ["count", "overdue"], sortBy: "overdue", sortDir: "desc", limit: 2 };
    const t = asType(await mod.resolveTasksBlock(block, ctxOf("A")), "table");
    expect(t.rows).toEqual([
      { label: "Basse", values: [0, 1] },
      { label: "Haute", values: [1, 1] },
    ]);
  });

  it("responsable : « Non attribuée » pour une valeur vide", async () => {
    const block: DataBlock = { type: "bar", id: "b", source: "tasks", period: "report", measure: "count", dimension: "assignee", limit: 5 };
    const bar = asType(await mod.resolveTasksBlock(block, ctxOf("A")), "bar");
    expect(bar.items).toEqual([
      { label: "Non attribuée", value: 2 },
      { label: "Awa", value: 1 },
    ]);
  });

  it("anneau par statut avec « Autres »", async () => {
    const status: DataBlock = { type: "donut", id: "d", source: "tasks", period: "report", measure: "count", dimension: "status", limit: 6 };
    const d = asType(await mod.resolveTasksBlock(status, ctxOf("A")), "donut");
    expect(d.items).toEqual([
      { label: "À faire", value: 2 },
      { label: "Fait", value: 1 },
    ]);
    expect(d.total).toBe(3);
    const type: DataBlock = { type: "donut", id: "d", source: "tasks", period: "report", measure: "count", dimension: "type", limit: 2 };
    const t = asType(await mod.resolveTasksBlock(type, ctxOf("A")), "donut");
    expect(t.items.map((i) => i.label)).toEqual(["Contenu", "Autres"]);
    expect(t.items[1].value).toBe(2);
  });

  it("état sans donnée : forme complète et note", async () => {
    const table = asType(await mod.resolveTasksBlock({ type: "table", id: "t", source: "tasks", period: "report", dimension: "status", measures: ["count"], sortDir: "desc", limit: 5 }, ctxOf("C")), "table");
    expect(table.rows).toEqual([]);
    expect(table.note).toBe("Aucune tâche sur cette période.");
    const line = asType(await mod.resolveTasksBlock({ type: "line", id: "l", source: "tasks", period: "report", measures: ["count"], compare: false }, ctxOf("C")), "line");
    expect(line.note).toBe("Aucune tâche sur cette période.");
  });

  it("isolation par site, et aucun titre de tâche dans le résultat", async () => {
    const a = asType(await mod.resolveTasksBlock(metric("count"), ctxOf("A")), "metric");
    const b = asType(await mod.resolveTasksBlock(metric("count"), ctxOf("B")), "metric");
    expect([a.value, b.value]).toEqual([3, 4]);
    const t = await mod.resolveTasksBlock({ type: "table", id: "t", source: "tasks", period: "report", dimension: "type", measures: ["count"], sortDir: "desc", limit: 20 }, ctxOf("A"));
    expect(JSON.stringify(t)).not.toContain("confidentiel");
  });
});

describe("tâches : fonction pure", () => {
  const item = (o: Partial<TaskItem>): TaskItem => ({ type: "other", assignee: null, priority: "NORMAL", status: "TODO", dueDate: "2026-09-10", createdAt: at(9, 2), completedAt: null, ...o });
  const w = () => kit.windowOf(PERIOD);

  it("statut DONE sans date de réalisation : ni faite ni en retard", () => {
    const items = [item({ status: "DONE" })];
    expect(mod.taskMeasure("done", items, w(), "2026-10-05")).toBe(0);
    expect(mod.taskMeasure("overdue", items, w(), "2026-10-05")).toBe(0);
  });

  it("échéance égale à la limite : pas en retard", () => {
    expect(mod.taskMeasure("overdue", [item({ dueDate: "2026-09-30" })], w(), "2026-10-05")).toBe(0);
    expect(mod.taskMeasure("overdue", [item({ dueDate: "2026-09-29" })], w(), "2026-10-05")).toBe(1);
  });

  it("tâche sans échéance ou créée après la fin : jamais en retard", () => {
    expect(mod.taskMeasure("overdue", [item({ dueDate: null })], w(), "2026-10-05")).toBe(0);
    expect(mod.taskMeasure("overdue", [item({ createdAt: at(10, 2), dueDate: "2026-09-01" })], w(), "2026-10-05")).toBe(0);
  });
});
