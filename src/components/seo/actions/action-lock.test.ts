import { describe, expect, it, vi } from "vitest";
import { ALREADY_SENT, createActionLock, runLocked } from "./action-lock";

describe("createActionLock", () => {
  it("un double déclenchement dans la même image n'émet qu'un appel, puis le verrou se rouvre", async () => {
    const lock = createActionLock();
    let calls = 0;
    let finish = () => {};
    const click = async () => {
      if (!lock.acquire()) return;
      calls += 1;
      try {
        await new Promise<void>((resolve) => (finish = resolve));
      } finally {
        lock.release();
      }
    };
    const first = click();
    await click();
    expect(calls).toBe(1);
    finish();
    await first;
    const again = click();
    finish();
    await again;
    expect(calls).toBe(2);
  });
  it("les lignes d'une liste se verrouillent séparément", () => {
    const lock = createActionLock();
    expect(lock.acquire("a")).toBe(true);
    expect(lock.acquire("b")).toBe(true);
    expect(lock.acquire("a")).toBe(false);
    lock.release("a");
    expect(lock.acquire("a")).toBe(true);
  });
});

describe("verrou gardé hors du composant", () => {
  it("une fenêtre rouverte pendant une demande sait qu'elle est en attente, puis qu'elle est finie", async () => {
    const lock = createActionLock();
    let finish = () => {};
    const sent = runLocked(lock, "k", () => new Promise<void>((resolve) => (finish = resolve)));
    const changes = vi.fn();
    const unsubscribe = lock.subscribe(changes); // montée après l'envoi
    expect(lock.isHeld("k")).toBe(true);
    expect(lock.isHeld("autre")).toBe(false);
    finish();
    await sent;
    expect(changes).toHaveBeenCalledTimes(1);
    expect(lock.isHeld("k")).toBe(false);
    unsubscribe();
    lock.acquire("k");
    expect(changes).toHaveBeenCalledTimes(1);
  });
});

describe("runLocked", () => {
  it("la même demande ne part pas deux fois : la seconde est refusée avec un message à afficher", async () => {
    const lock = createActionLock();
    let finish = () => {};
    const send = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const first = runLocked(lock, "envoi", send);
    await expect(runLocked(lock, "envoi", send)).rejects.toThrow(ALREADY_SENT);
    expect(send).toHaveBeenCalledTimes(1);
    finish();
    await first;
    expect(lock.acquire("envoi")).toBe(true);
  });
  it.each([
    ["réussite", async () => "ok"],
    ["échec", () => Promise.reject(new Error("refus"))],
    [
      "exception immédiate",
      () => {
        throw new Error("avant l'envoi");
      },
    ],
  ])("libère le verrou : %s", async (_cas, action) => {
    const lock = createActionLock();
    await runLocked<unknown>(lock, "a", action).catch(() => {});
    expect(lock.acquire("a")).toBe(true);
  });
  it("une demande sans réponse ne bloque que sa clé", () => {
    const lock = createActionLock();
    void runLocked(lock, "couper-les-fusions", () => new Promise(() => {}));
    expect(lock.acquire("tout-couper")).toBe(true);
  });
});
