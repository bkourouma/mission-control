import { describe, expect, it, vi } from "vitest";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { runOnDemandTick, type OnDemandTickDeps } from "@/lib/seo/rank-on-demand";

const CLIENT = {} as DataForSeoClient;

function setup(over: Partial<OnDemandTickDeps> = {}, busy = false) {
  const state = { busy, history: [] as boolean[] };
  const deps: OnDemandTickDeps = {
    isBusy: () => state.busy,
    setBusy: (b) => {
      state.busy = b;
      state.history.push(b);
    },
    getClient: vi.fn(() => CLIENT),
    countPending: vi.fn(async () => 0),
    ingestPending: vi.fn(async () => ({ ingested: 0, ingestErrors: 0 })),
    log: vi.fn(),
    ...over,
  };
  return { deps, state };
}

describe("runOnDemandTick", () => {
  it("rien en attente : aucun appel réseau, verrou intact", async () => {
    const { deps, state } = setup();
    await runOnDemandTick(deps);
    expect(deps.countPending).toHaveBeenCalledTimes(1);
    expect(deps.ingestPending).not.toHaveBeenCalled();
    expect(state.history).toEqual([]);
  });

  it("sans client : sortie immédiate, même pas de comptage", async () => {
    const { deps } = setup({ getClient: () => null });
    await runOnDemandTick(deps);
    expect(deps.countPending).not.toHaveBeenCalled();
    expect(deps.ingestPending).not.toHaveBeenCalled();
  });

  it("rankBusy : sortie sans rien lire", async () => {
    const { deps, state } = setup({}, true);
    await runOnDemandTick(deps);
    expect(deps.countPending).not.toHaveBeenCalled();
    expect(deps.ingestPending).not.toHaveBeenCalled();
    expect(state.busy).toBe(true);
  });

  it("verrou pris pendant le comptage : sortie sans ingestion", async () => {
    const holder = setup();
    holder.deps.countPending = vi.fn(async () => {
      holder.state.busy = true;
      return 2;
    });
    await runOnDemandTick(holder.deps);
    expect(holder.deps.ingestPending).not.toHaveBeenCalled();
    expect(holder.state.history).toEqual([]);
  });

  it("comptage en erreur : journalisé, pas d'ingestion", async () => {
    const { deps } = setup({ countPending: vi.fn(async () => { throw new Error("base indisponible"); }) });
    await runOnDemandTick(deps);
    expect(deps.log).toHaveBeenCalledWith("✗ relevé de position à la demande : base indisponible");
    expect(deps.ingestPending).not.toHaveBeenCalled();
  });

  it("en attente : ingestPending appelé avec le client, verrou pris puis libéré, résultats journalisés", async () => {
    const { deps, state } = setup({
      countPending: vi.fn(async () => 2),
      ingestPending: vi.fn(async () => ({ ingested: 2, ingestErrors: 1, error: "Liste illisible." })),
    });
    await runOnDemandTick(deps);
    expect(deps.ingestPending).toHaveBeenCalledWith({ client: CLIENT });
    expect(state.history).toEqual([true, false]);
    expect(state.busy).toBe(false);
    expect(deps.log).toHaveBeenCalledTimes(3);
    expect(deps.log).toHaveBeenCalledWith("🔎 2 relevé(s) à la demande enregistré(s)");
  });

  it("ingestPending en erreur : verrou libéré quand même, erreur journalisée", async () => {
    const { deps, state } = setup({
      countPending: vi.fn(async () => 1),
      ingestPending: vi.fn(async () => { throw new Error("coupure"); }),
    });
    await expect(runOnDemandTick(deps)).resolves.toBeUndefined();
    expect(state.history).toEqual([true, false]);
    expect(deps.log).toHaveBeenCalledWith("✗ relevé de position à la demande : coupure");
  });
});
