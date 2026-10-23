import { beforeEach, describe, expect, it, vi } from "vitest";

const loadTaskMarkers = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/seo/actions/markers", () => ({ loadTaskMarkers: (...a: unknown[]) => loadTaskMarkers(...a), MAX_MARKER_RANGE_DAYS: 800 }));

import { safeTaskMarkers } from "./dashboard";
import { toOpenAlertItem } from "./dashboard-logic";

const row = (over: Partial<Parameters<typeof toOpenAlertItem>[0]> = {}) => ({
  id: "a1",
  kind: "traffic_drop",
  title: "Baisse du trafic",
  severity: "critical",
  lastSeenAt: "2026-10-20T08:00:00.000Z",
  ...over,
});

describe("toOpenAlertItem", () => {
  it("garde une ligne valide telle quelle", () => {
    expect(toOpenAlertItem(row())).toEqual(row());
  });
  it("ramène un type inconnu à custom et une gravité inconnue à warning", () => {
    expect(toOpenAlertItem(row({ kind: "inconnu", severity: "grave" }))).toMatchObject({ kind: "custom", severity: "warning" });
  });
  it("ne lève pas sur un titre vide ou une date invalide", () => {
    const item = toOpenAlertItem(row({ title: "  ", lastSeenAt: "x" }));
    expect(item.title).toBe("Alerte");
    expect(item.lastSeenAt).toBe("1970-01-01T00:00:00.000Z");
  });
});

describe("safeTaskMarkers", () => {
  beforeEach(() => {
    loadTaskMarkers.mockReset();
  });
  it("transmet le site et l'intervalle, renvoie les repères", async () => {
    loadTaskMarkers.mockResolvedValue([{ date: "2026-10-01", label: "x" }]);
    expect(await safeTaskMarkers("s1", { from: "2026-09-01", to: "2026-10-01" })).toEqual([{ date: "2026-10-01", label: "x" }]);
    expect(loadTaskMarkers).toHaveBeenCalledWith("s1", "2026-09-01", "2026-10-01");
  });
  it("rogne un intervalle de plus de 800 jours au lieu d'échouer", async () => {
    loadTaskMarkers.mockResolvedValue([]);
    await safeTaskMarkers("s1", { from: "2020-01-01", to: "2026-10-01" });
    const [, from, to] = loadTaskMarkers.mock.calls[0];
    expect(to).toBe("2026-10-01");
    expect((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1).toBe(800);
  });
  it("un échec de lecture est journalisé et donne une liste vide", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    loadTaskMarkers.mockImplementation(async () => {
      throw new Error("base illisible");
    });
    expect(await safeTaskMarkers("s1", { from: "2026-09-01", to: "2026-10-01" })).toEqual([]);
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
