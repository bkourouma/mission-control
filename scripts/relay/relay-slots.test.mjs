import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_PARALLEL, HARD_MAX_PARALLEL, parseMaxParallel, pickRunnable } from "./slots.mjs";

describe("parseMaxParallel", () => {
  it("défaut 2 et bornes 1..8", () => {
    expect(DEFAULT_MAX_PARALLEL).toBe(2);
    expect(HARD_MAX_PARALLEL).toBe(8);
    expect(parseMaxParallel(undefined)).toBe(2);
    expect(parseMaxParallel("")).toBe(2);
    expect(parseMaxParallel("1")).toBe(1);
    expect(parseMaxParallel("5")).toBe(5);
    expect(parseMaxParallel(" 8 ")).toBe(8);
    expect(parseMaxParallel("12")).toBe(8);
  });
  it("valeurs invalides => 2", () => {
    for (const v of ["abc", "0", "-2", "2.5", "NaN", null, "1e3"]) expect(parseMaxParallel(v)).toBe(2);
  });
});

const c = (id, repo, createdAt, worktree) => ({ id, repo, createdAt, ...(worktree ? { worktree } : {}) });

describe("pickRunnable", () => {
  it("démarre les plus anciens d'abord, dans la limite des emplacements", () => {
    const r = pickRunnable([c("c", "o/c", "2026-10-27T10:03:00Z"), c("a", "o/a", "2026-10-27T10:01:00Z"), c("b", "o/b", "2026-10-27T10:02:00Z")], { maxParallel: 2 });
    expect(r.start.map((x) => x.id)).toEqual(["a", "b"]);
    expect(r.skipped).toEqual([{ id: "c", reason: "slots" }]);
  });
  it("respecte maxParallel - running", () => {
    const r = pickRunnable([c("a", "o/a", 1), c("b", "o/b", 2)], { maxParallel: 3, running: [{ id: "x", repo: "o/x" }, { id: "y", repo: "o/y" }] });
    expect(r.start.map((x) => x.id)).toEqual(["a"]);
    expect(r.skipped).toEqual([{ id: "b", reason: "slots" }]);
    expect(pickRunnable([c("a", "o/a", 1)], { maxParallel: 1, running: [{ id: "x", repo: "o/x" }] }).start).toEqual([]);
  });
  it("jamais deux candidats du même dépôt : le plus ancien seul", () => {
    const r = pickRunnable([c("new", "o/a", 20), c("old", "o/a", 10)], {});
    expect(r.start.map((x) => x.id)).toEqual(["old"]);
    expect(r.skipped).toEqual([{ id: "new", reason: "repo-duplicate" }]);
  });
  it("jamais un dépôt déjà en cours ou verrouillé", () => {
    const r = pickRunnable([c("a", "o/a", 1), c("b", "o/b", 2), c("d", "o/d", 3)], { running: [{ id: "x", repo: "o/a" }], lockedRepos: ["o/b"] });
    expect(r.start.map((x) => x.id)).toEqual(["d"]);
    expect(r.skipped).toEqual([{ id: "a", reason: "repo-locked" }, { id: "b", reason: "repo-locked" }]);
  });
  it("deux dépôts différents démarrent ensemble", () => {
    const r = pickRunnable([c("a", "o/a", 1), c("b", "o/b", 2)], {});
    expect(r.start.map((x) => x.id)).toEqual(["a", "b"]);
    expect(r.skipped).toEqual([]);
  });
  it("même worktree jamais deux fois", () => {
    const r = pickRunnable([c("a", "o/a", 1, "k1"), c("b", "o/b", 2, "k1"), c("d", "o/d", 3, "k2")], { running: [{ id: "x", repo: "o/x", worktree: "k2" }] });
    expect(r.start.map((x) => x.id)).toEqual(["a"]);
    expect(r.skipped).toEqual([{ id: "b", reason: "worktree-busy" }, { id: "d", reason: "worktree-busy" }]);
  });
  it("aucun candidat, aucun emplacement, dates en millisecondes", () => {
    expect(pickRunnable([])).toEqual({ start: [], skipped: [] });
    expect(pickRunnable([c("a", "o/a", 1)], { maxParallel: 0 }).skipped).toEqual([{ id: "a", reason: "slots" }]);
    expect(pickRunnable([c("b", "o/b", 2000), c("a", "o/a", 1000)]).start.map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("ne modifie pas les entrées", () => {
    const list = [c("b", "o/b", 2), c("a", "o/a", 1)];
    pickRunnable(list);
    expect(list.map((x) => x.id)).toEqual(["b", "a"]);
  });
});
