import { describe, expect, it, vi } from "vitest";

const groupBy = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { seoAlert: { groupBy: (...a: unknown[]) => groupBy(...a), count: vi.fn(), findMany: vi.fn() } } }));

import { loadOpenAlertCounts, toOpenAlertItem } from "./dashboard-alerts";

const row = (over: Partial<Parameters<typeof toOpenAlertItem>[0]> = {}) => ({
  id: "a1",
  kind: "traffic_drop",
  title: "Baisse du trafic",
  severity: "critical",
  lastSeenAt: new Date("2026-10-20T08:00:00Z"),
  ...over,
});

describe("toOpenAlertItem", () => {
  it("garde une ligne valide telle quelle", () => {
    expect(toOpenAlertItem(row())).toEqual({ id: "a1", kind: "traffic_drop", title: "Baisse du trafic", severity: "critical", lastSeenAt: "2026-10-20T08:00:00.000Z" });
  });
  it("ramène un type inconnu à custom et une gravité inconnue à warning", () => {
    expect(toOpenAlertItem(row({ kind: "inconnu", severity: "grave" }))).toMatchObject({ kind: "custom", severity: "warning" });
  });
  it("ne lève pas sur un titre vide ou une date invalide", () => {
    const item = toOpenAlertItem(row({ title: "  ", lastSeenAt: new Date("x") }));
    expect(item.title).toBe("Alerte");
    expect(item.lastSeenAt).toBe("1970-01-01T00:00:00.000Z");
  });
});

describe("loadOpenAlertCounts", () => {
  it("liste vide : aucune requête", async () => {
    groupBy.mockClear();
    expect((await loadOpenAlertCounts([])).size).toBe(0);
    expect(groupBy).not.toHaveBeenCalled();
  });
  it("une requête, ids dédoublonnés, 0 par défaut", async () => {
    groupBy.mockClear();
    groupBy.mockResolvedValue([{ siteId: "a", _count: { _all: 3 } }]);
    const map = await loadOpenAlertCounts(["a", "b", "a", ""]);
    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0].where.siteId.in).toEqual(["a", "b"]);
    expect([...map.entries()]).toEqual([
      ["a", 3],
      ["b", 0],
    ]);
  });
});
