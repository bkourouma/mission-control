import { describe, expect, it } from "vitest";
import { snapshotIdsToPrune } from "./retention";

describe("snapshotIdsToPrune", () => {
  const make = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `s${i}`, date: new Date(Date.UTC(2026, 0, 1 + i)) }));

  it("ne supprime rien sous la limite", () => {
    expect(snapshotIdsToPrune(make(12))).toEqual([]);
    expect(snapshotIdsToPrune([])).toEqual([]);
  });

  it("supprime les plus anciens", () => {
    expect(snapshotIdsToPrune(make(14))).toEqual(["s1", "s0"]);
    expect(snapshotIdsToPrune(make(5), 3)).toEqual(["s1", "s0"]);
  });

  it("accepte des dates en texte, est stable à date égale (id) et ne modifie pas l'entrée", () => {
    const input = [
      { id: "b", date: "2026-01-01T00:00:00Z" },
      { id: "a", date: "2026-01-01T00:00:00Z" },
      { id: "c", date: "2026-02-01T00:00:00Z" },
    ];
    const copy = JSON.parse(JSON.stringify(input));
    expect(snapshotIdsToPrune(input, 2)).toEqual(["b"]);
    expect(input).toEqual(copy);
  });
});
