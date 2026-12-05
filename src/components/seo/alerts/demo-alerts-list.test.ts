import { describe, expect, it } from "vitest";
import { ALERT_KINDS, ALERT_SEVERITIES, ALERT_STATUSES, alertDetailSchema } from "@/lib/seo/alerts/types";
import { createDemoAlertsListApi } from "./demo-alerts-list";

const NOW = new Date("2026-10-22T12:00:00.000Z");
const make = () => createDemoAlertsListApi({ now: NOW });

describe("démonstration des alertes", () => {
  it("couvre tous les types, toutes les gravités et tous les statuts, sur 60 jours", async () => {
    const all = await make().listAlerts();
    expect(all.length).toBeGreaterThanOrEqual(14);
    expect(new Set(all.map((a) => a.kind))).toEqual(new Set(ALERT_KINDS));
    expect(new Set(all.map((a) => a.severity))).toEqual(new Set(ALERT_SEVERITIES));
    expect(new Set(all.map((a) => a.status))).toEqual(new Set(ALERT_STATUSES));
    expect(all.some((a) => a.autoResolved && a.status === "RESOLVED")).toBe(true);
    const oldest = Math.min(...all.map((a) => Date.parse(a.lastSeenAt)));
    expect(NOW.getTime() - oldest).toBeLessThanOrEqual(60 * 86_400_000);
    expect(new Set(all.map((a) => a.id)).size).toBe(all.length);
  });

  it("tous les détails respectent le schéma du contrat", async () => {
    for (const a of await make().listAlerts()) {
      expect(alertDetailSchema.safeParse(a.detail).success, a.id).toBe(true);
      expect(Date.parse(a.firstSeenAt)).toBeLessThanOrEqual(Date.parse(a.lastSeenAt));
    }
  });

  it("la variation inhabituelle annonce la bonne méthode (médiane, pas moyenne)", async () => {
    const anomalies = (await make().listAlerts()).filter((a) => a.kind === "traffic_anomaly");
    expect(anomalies.length).toBeGreaterThan(0);
    for (const a of anomalies) expect(a.detail.note ?? "").not.toMatch(/moyenne/i);
  });

  it("est reproductible pour un même instant", async () => {
    expect(await make().listAlerts()).toEqual(await make().listAlerts());
  });

  it("filtre par statut, type, gravité et période, du plus récent au plus ancien", async () => {
    const api = make();
    const open = await api.listAlerts({ status: "OPEN" });
    expect(open.length).toBeGreaterThan(0);
    expect(open.every((a) => a.status === "OPEN")).toBe(true);
    const times = open.map((a) => Date.parse(a.lastSeenAt));
    expect(times).toEqual([...times].sort((x, y) => y - x));
    expect((await api.listAlerts({ kind: "digest" })).every((a) => a.kind === "digest")).toBe(true);
    expect((await api.listAlerts({ severity: "critical" })).every((a) => a.severity === "critical")).toBe(true);
    const week = await api.listAlerts({ sinceDays: 7 });
    const all = await api.listAlerts({ sinceDays: null });
    expect(week.length).toBeGreaterThan(0);
    expect(week.length).toBeLessThan(all.length);
    expect(week.every((a) => NOW.getTime() - Date.parse(a.lastSeenAt) <= 7 * 86_400_000)).toBe(true);
  });

  it("change le statut : resolvedAt posé puis effacé, autoResolved remis à faux", async () => {
    const api = make();
    const auto = (await api.listAlerts({ status: "RESOLVED" })).find((a) => a.autoResolved)!;
    const reopened = await api.setAlertStatus(auto.id, "OPEN");
    expect(reopened).toMatchObject({ status: "OPEN", resolvedAt: null, autoResolved: false });
    const resolved = await api.setAlertStatus(auto.id, "RESOLVED");
    expect(resolved.resolvedAt).toBe(NOW.toISOString());
    expect(resolved.autoResolved).toBe(false);
    expect((await api.listAlerts({ status: "OPEN" })).some((a) => a.id === auto.id)).toBe(false);
  });

  it("états indépendants d'une instance à l'autre ; alerte inconnue refusée", async () => {
    const a = make();
    const b = make();
    const first = (await a.listAlerts({ status: "OPEN" }))[0];
    await a.setAlertStatus(first.id, "SEEN");
    expect((await b.listAlerts({ status: "OPEN" })).some((x) => x.id === first.id)).toBe(true);
    await expect(a.setAlertStatus("nope", "SEEN")).rejects.toThrow();
  });

  it("crée une tâche issue de l'alerte (priorité selon la gravité)", async () => {
    const api = make();
    const critical = (await api.listAlerts({ severity: "critical" }))[0];
    const task = await api.createTaskFromAlert(critical);
    expect(task.id).toMatch(/^demo-task-/);
    expect(task).toMatchObject({ sourceKind: "alert", sourceId: critical.id, priority: "URGENT", status: "TODO" });
  });

  it("délègue à options.createTask quand il existe", async () => {
    const calls: string[] = [];
    const api = createDemoAlertsListApi({
      now: NOW,
      createTask: async (input) => {
        calls.push(input.title);
        return {
          id: "t-ext", siteId: "s", title: input.title, description: null, type: "other", assignee: null, dueDate: null, priority: input.priority,
          status: "TODO", completedAt: null, sourceKind: "alert", sourceId: input.sourceId ?? null, page: null, keyword: null, createdAt: "", updatedAt: "",
        };
      },
    });
    const a = (await api.listAlerts())[0];
    expect((await api.createTaskFromAlert(a)).id).toBe("t-ext");
    expect(calls).toHaveLength(1);
  });
});
