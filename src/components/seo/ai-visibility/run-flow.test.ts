import { describe, expect, it, vi } from "vitest";
import type { VisibilityRunDto } from "@/lib/seo/ai-visibility/api-types";
import { demoActiveRun, demoQuote } from "./demo";
import { initialRunFlow, pollRun, runFlowReducer, type RunFlowState } from "./run-flow";

const running = demoActiveRun("RUNNING");
const done: VisibilityRunDto = { ...running, state: "DONE", succeeded: 12 };

describe("runFlowReducer", () => {
  it("état initial : un relevé en cours reprend le suivi, un relevé interrompu non", () => {
    expect(initialRunFlow(running)).toEqual({ phase: "running", run: running });
    expect(initialRunFlow(demoActiveRun("STOPPED"))).toEqual({ phase: "idle" });
    expect(initialRunFlow(null)).toEqual({ phase: "idle" });
  });

  it("parcours normal : devis → confirmation → démarrage → progression → terminé", () => {
    let s: RunFlowState = { phase: "idle" };
    s = runFlowReducer(s, { type: "ask" });
    expect(s.phase).toBe("quoting");
    s = runFlowReducer(s, { type: "quoted", quote: demoQuote() });
    expect(s.phase).toBe("confirm");
    s = runFlowReducer(s, { type: "confirm" });
    expect(s.phase).toBe("starting");
    s = runFlowReducer(s, { type: "started", run: running });
    expect(s).toEqual({ phase: "running", run: running });
    s = runFlowReducer(s, { type: "progress", run: { ...running, succeeded: 9 } });
    expect(s).toMatchObject({ phase: "running", run: { succeeded: 9 } });
    s = runFlowReducer(s, { type: "progress", run: done });
    expect(s).toEqual({ phase: "done", run: done });
  });

  it("coût changé : retour au devis avec explication, puis nouvelle confirmation", () => {
    let s: RunFlowState = { phase: "starting" };
    s = runFlowReducer(s, { type: "costChanged", message: "Le coût a changé." });
    expect(s).toEqual({ phase: "quoting", notice: "Le coût a changé." });
    s = runFlowReducer(s, { type: "quoted", quote: demoQuote() });
    expect(s).toMatchObject({ phase: "confirm", notice: "Le coût a changé." });
  });

  it("annulation avant lancement ; actions hors étape ignorées (même objet)", () => {
    const confirm = runFlowReducer(runFlowReducer({ phase: "idle" }, { type: "ask" }), { type: "quoted", quote: demoQuote() });
    expect(runFlowReducer(confirm, { type: "cancel" })).toEqual({ phase: "idle" });
    const idle: RunFlowState = { phase: "idle" };
    expect(runFlowReducer(idle, { type: "confirm" })).toBe(idle);
    expect(runFlowReducer(idle, { type: "started", run: running })).toBe(idle);
    const starting: RunFlowState = { phase: "starting" };
    expect(runFlowReducer(starting, { type: "cancel" })).toBe(starting);
  });

  it("reprise d'un relevé interrompu, suivi arrêté, échec", () => {
    expect(runFlowReducer({ phase: "idle" }, { type: "resume" })).toEqual({ phase: "starting" });
    const r: RunFlowState = { phase: "running", run: running };
    expect(runFlowReducer(r, { type: "stalled" })).toEqual({ phase: "stalled", run: running });
    expect(runFlowReducer(r, { type: "failed", message: "Oups" })).toEqual({ phase: "error", message: "Oups" });
  });
});

describe("annulation d'un relevé", () => {
  const stopped: VisibilityRunDto = { ...running, state: "STOPPED", cancellable: false };
  it("running/stalled → cancelled, puis reprise ou nouveau devis possibles", () => {
    for (const s of [{ phase: "running", run: running }, { phase: "stalled", run: running }] as RunFlowState[]) {
      expect(runFlowReducer(s, { type: "cancelled", run: stopped })).toEqual({ phase: "cancelled", run: stopped });
    }
    const c: RunFlowState = { phase: "cancelled", run: stopped };
    expect(runFlowReducer(c, { type: "resume" })).toEqual({ phase: "starting" });
    expect(runFlowReducer(c, { type: "ask" })).toEqual({ phase: "quoting" });
  });
  it("suivi ayant déjà vu l'arrêt du même relevé : accepté ; autre relevé ou autre étape : ignoré", () => {
    expect(runFlowReducer({ phase: "done", run: stopped }, { type: "cancelled", run: stopped })).toEqual({ phase: "cancelled", run: stopped });
    const other: RunFlowState = { phase: "done", run: { ...stopped, id: "autre" } };
    expect(runFlowReducer(other, { type: "cancelled", run: stopped })).toBe(other);
    const idle: RunFlowState = { phase: "idle" };
    expect(runFlowReducer(idle, { type: "cancelled", run: stopped })).toBe(idle);
  });
});

describe("pollRun", () => {
  const base = { runId: "run-3", sleep: async () => undefined };

  it("s'arrête dès que le relevé n'est plus en cours", async () => {
    const runStatus = vi.fn().mockResolvedValueOnce({ run: running }).mockResolvedValueOnce({ run: done });
    const onUpdate = vi.fn();
    const onStalled = vi.fn();
    await pollRun({ ...base, runStatus, onUpdate, onStalled, onError: vi.fn(), isCancelled: () => false });
    expect(runStatus).toHaveBeenCalledTimes(2);
    expect(onUpdate).toHaveBeenLastCalledWith(done);
    expect(onStalled).not.toHaveBeenCalled();
  });

  it("75 interrogations au plus, toutes les 4 s, puis signale l'arrêt", async () => {
    const runStatus = vi.fn().mockResolvedValue({ run: running });
    const sleep = vi.fn(async () => undefined);
    const onStalled = vi.fn();
    await pollRun({ runId: "r", runStatus, sleep, onUpdate: vi.fn(), onStalled, onError: vi.fn(), isCancelled: () => false });
    expect(runStatus).toHaveBeenCalledTimes(75);
    expect(sleep).toHaveBeenCalledWith(4000);
    expect(onStalled).toHaveBeenCalledTimes(1);
  });

  it("s'arrête à la première erreur et la signale", async () => {
    const err = new Error("réseau");
    const runStatus = vi.fn().mockRejectedValue(err);
    const onError = vi.fn();
    await pollRun({ ...base, runStatus, onUpdate: vi.fn(), onStalled: vi.fn(), onError, isCancelled: () => false });
    expect(runStatus).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(err);
  });

  it("annulée (écran démonté) : n'appelle plus rien", async () => {
    const runStatus = vi.fn().mockResolvedValue({ run: running });
    const onUpdate = vi.fn();
    const onStalled = vi.fn();
    await pollRun({ ...base, runStatus, onUpdate, onStalled, onError: vi.fn(), isCancelled: () => true });
    expect(runStatus).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onStalled).not.toHaveBeenCalled();
  });
});
