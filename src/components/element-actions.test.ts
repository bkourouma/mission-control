import { describe, expect, it, vi } from "vitest";
import { createElementRegistry } from "./element-actions";

function deferred() {
  let resolve: () => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<void>((ok, ko) => {
    resolve = ok;
    reject = ko;
  });
  return { promise, resolve, reject };
}

describe("createElementRegistry", () => {
  it("un seul lancement par élément tant que le premier court ; les autres éléments restent libres", async () => {
    const registry = createElementRegistry();
    const request = deferred();
    const action = vi.fn(() => request.promise);
    const first = registry.run("card:1", action);
    await expect(registry.run("card:1", action)).rejects.toThrow("déjà en cours");
    expect(action).toHaveBeenCalledTimes(1);
    expect(registry.isRunning("card:1")).toBe(true);
    expect(registry.isRunning("card:2")).toBe(false);
    request.resolve();
    await first;
    expect(registry.isRunning("card:1")).toBe(false);
  });

  it("échec : verrou rendu, abonnés prévenus au début et à la fin", async () => {
    const registry = createElementRegistry();
    const seen: boolean[] = [];
    const off = registry.subscribe(() => seen.push(registry.isRunning("card:1")));
    await expect(registry.run("card:1", () => Promise.reject(new Error("refus")))).rejects.toThrow("refus");
    expect(seen).toEqual([true, false]);
    off();
    await registry.run("card:1", async () => {});
    expect(seen).toHaveLength(2);
  });

  it("ne quitte que la fiche affichée de l'élément concerné", () => {
    const registry = createElementRegistry();
    const first = vi.fn();
    const other = vi.fn();
    const hide = registry.show("card:1", first);
    registry.show("card:2", other);
    hide();
    registry.leave("card:1");
    expect(first).not.toHaveBeenCalled();
    expect(other).not.toHaveBeenCalled();
    const reopened = vi.fn();
    registry.show("card:1", reopened);
    hide(); // retrait tardif de l'ancienne fiche : sans effet sur la nouvelle
    registry.leave("card:1");
    expect(reopened).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });
});
