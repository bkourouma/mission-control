import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_CLOSE_DELAY_MS, createConfirmController, IDLE, type ConfirmState } from "./confirm-controller";

type Result = { ok: true } | { ok: false; message: string };
const KO: Result = { ok: false, message: "Échec du retrait" };

function setup() {
  let state: ConfirmState = IDLE;
  const onChange = vi.fn((next: ConfirmState) => (state = next));
  const onLostError = vi.fn();
  const close = vi.fn();
  const controller = createConfirmController({ onChange, onLostError });
  let resolve: (result: Result) => void = () => {};
  const run = vi.fn(() => new Promise<Result>((done) => (resolve = done)));
  return {
    controller,
    onChange,
    onLostError,
    close,
    run,
    state: () => state,
    confirm: () => controller.confirm(run, close),
    finish: (result: Result) => resolve(result),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createConfirmController", () => {
  it("requête sans réponse : fermeture refusée 10 s, puis acceptée sans rappeler l'action", () => {
    const t = setup();
    void t.confirm();
    expect(t.state()).toMatchObject({ pending: true, locked: true, closable: false });
    vi.advanceTimersByTime(CONFIRM_CLOSE_DELAY_MS - 1);
    expect(t.controller.dismiss()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(t.state()).toMatchObject({ pending: true, locked: true, closable: true });
    expect(t.controller.dismiss()).toBe(true);
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(CONFIRM_CLOSE_DELAY_MS).toBe(10_000);
  });

  it("rejet, boîte ouverte : message dans la boîte, réessai possible, pas de toast", async () => {
    const t = setup();
    const done = t.confirm();
    t.finish(KO);
    await done;
    expect(t.state()).toEqual({ ...IDLE, error: "Échec du retrait" });
    expect(t.onLostError).not.toHaveBeenCalled();
    expect(t.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(2);
    expect(t.state().error).toBeNull();
  });

  it("double déclenchement : un seul appel, y compris après la réussite et avant la fermeture complète", async () => {
    const t = setup();
    const done = t.confirm();
    void t.confirm();
    t.finish({ ok: true });
    await done;
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(1);
    expect(t.close).toHaveBeenCalledTimes(1);
    t.controller.reset(); // fermeture complète
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(2);
  });

  it("réouverture pendant la requête : verrouillée, « Fermer » disponible ; la réussite libère sans refermer", async () => {
    const t = setup();
    const done = t.confirm();
    t.controller.closed(); // fermée par le parent, avant le délai
    t.controller.reset(); // fermeture complète
    t.controller.opened(); // réouverture
    expect(t.state()).toMatchObject({ pending: true, locked: true, closable: true });
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(1);
    t.finish({ ok: true });
    await done;
    expect(t.close).not.toHaveBeenCalled();
    expect(t.state()).toEqual(IDLE);
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(2);
  });

  it.each(["restée fermée", "rouverte"])("rejet après fermeture, boîte %s : toast, rien dans la boîte", async (etat) => {
    const t = setup();
    const done = t.confirm();
    vi.advanceTimersByTime(CONFIRM_CLOSE_DELAY_MS);
    t.controller.dismiss();
    if (etat === "rouverte") t.controller.opened();
    t.finish(KO);
    await done;
    expect(t.onLostError.mock.calls).toEqual([["Échec du retrait"]]);
    // Restée fermée : la confirmation demeure verrouillée jusqu'à la fermeture complète.
    expect(t.state()).toEqual({ ...IDLE, locked: etat !== "rouverte" });
  });

  it.each([{ ok: true } as Result, KO])("fermée par le parent, réponse pendant l'animation : la confirmation ne redevient pas cliquable (%o)", async (result) => {
    const t = setup();
    const done = t.confirm();
    t.controller.closed();
    t.finish(result);
    await done;
    expect(t.state()).toEqual({ ...IDLE, locked: true });
    void t.confirm();
    expect(t.run).toHaveBeenCalledTimes(1);
    t.controller.reset(); // fermeture complète
    expect(t.state()).toEqual(IDLE);
  });

  it("réponse après la fermeture complète : la réouverture repart de zéro", async () => {
    const t = setup();
    const done = t.confirm();
    t.controller.closed();
    t.controller.reset();
    t.finish({ ok: true });
    await done;
    expect(t.state().locked).toBe(true);
    t.controller.opened();
    expect(t.state()).toEqual(IDLE);
  });

  it("démontage : plus de minuterie ni de mise à jour ; l'échec est signalé, la réussite ne ferme rien", async () => {
    for (const result of [KO, { ok: true } as Result]) {
      const t = setup();
      const done = t.confirm();
      t.controller.detach();
      expect(vi.getTimerCount()).toBe(0);
      t.onChange.mockClear();
      t.finish(result);
      await done;
      expect(t.onChange).not.toHaveBeenCalled();
      expect(t.close).not.toHaveBeenCalled();
      expect(t.onLostError).toHaveBeenCalledTimes(result.ok ? 0 : 1);
    }
  });

  it("remontage pendant la requête : le délai repart", () => {
    const t = setup();
    void t.confirm();
    t.controller.detach();
    t.controller.attach();
    vi.advanceTimersByTime(CONFIRM_CLOSE_DELAY_MS);
    expect(t.state().closable).toBe(true);
  });
});
