import { describe, expect, it } from "vitest";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { FAKE_LOGIN, FAKE_PASSWORD, NOW, envelope, mockTransport, okTask } from "@/lib/dataforseo/test-helpers";
import type { LabsCallRequest } from "./engine-types";
import { createLabsRunner } from "./labs-runner";

const REQUEST: LabsCallRequest = {
  id: "keyword_overview",
  service: "labs_keyword_overview",
  path: "/dataforseo_labs/google/keyword_overview/live",
  body: { keywords: ["a"] },
  estimatedUsd: 0.5,
};

function setup(handler: Parameters<typeof mockTransport>[0], extra: { monthlyCapUsd?: number } = {}) {
  const transport = mockTransport(handler);
  const ledger = createMemorySpendLedger();
  const runner = createLabsRunner({ transport, ledger, now: () => NOW, ...extra });
  return { transport, ledger, runner };
}

describe("createLabsRunner", () => {
  it("envoie le corps dans un tableau et enregistre le coût réel", async () => {
    const { transport, ledger, runner } = setup(() => envelope([okTask([{ items: [1] }], { cost: 0.0132 })]));
    const res = await runner.call(REQUEST);
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0]).toMatchObject({ method: "POST", path: REQUEST.path, body: [REQUEST.body] });
    expect(res).toEqual({ result: { items: [1] }, costUsd: 0.0132, taskId: "11111111-aaaa-bbbb-cccc-000000000001" });
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ service: "labs_keyword_overview", costUsd: 0.0132 });
  });

  it("compte l'estimation quand la réponse réussie n'annonce aucun coût", async () => {
    const { ledger, runner } = setup(() => envelope([okTask([{}], { cost: undefined })]));
    const res = await runner.call(REQUEST);
    expect(res.costUsd).toBe(0.5);
    expect(ledger.entries.map((e) => e.costUsd)).toEqual([0.5]);
  });

  it("renvoie un résultat indéfini quand la tâche n'a pas de résultat", async () => {
    const { runner } = setup(() => envelope([okTask([])]));
    expect((await runner.call(REQUEST)).result).toBeUndefined();
  });

  it("refuse AVANT l'envoi quand le plafond serait dépassé", async () => {
    const { transport, ledger, runner } = setup(() => envelope([okTask([{}])]), { monthlyCapUsd: 1 });
    await ledger.record({ service: "x", costUsd: 0.6, at: NOW });
    await expect(runner.call(REQUEST)).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(transport.calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(1);
  });

  it("accepte d'atteindre exactement le plafond", async () => {
    const { runner } = setup(() => envelope([okTask([{}])]), { monthlyCapUsd: 0.5 });
    await expect(runner.call(REQUEST)).resolves.toBeDefined();
  });

  it.each([
    [401, "auth"],
    [402, "balance"],
    [429, "rate_limit"],
    [503, "unavailable"],
  ])("traduit le statut HTTP %i", async (status, code) => {
    const { runner, ledger } = setup(() => ({ status, json: { status_code: status * 100 } }));
    const err = await runner.call(REQUEST).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoApiError);
    expect((err as DataForSeoApiError).code).toBe(code);
    expect(ledger.entries).toHaveLength(0);
  });

  it("traduit une erreur réseau sans secret", async () => {
    const { runner } = setup(() => {
      throw new Error(`connect ECONNREFUSED ${FAKE_LOGIN}:${FAKE_PASSWORD}`);
    });
    const err = (await runner.call(REQUEST).catch((e: unknown) => e)) as DataForSeoApiError;
    expect(err.code).toBe("network");
    expect(err.message).not.toContain(FAKE_LOGIN);
    expect(err.message).not.toContain(FAKE_PASSWORD);
  });

  it("traduit un code de tâche en erreur et enregistre quand même un coût positif", async () => {
    const { runner, ledger } = setup(() => envelope([okTask([], { status_code: 40501, cost: 0.012 })]));
    const err = (await runner.call(REQUEST).catch((e: unknown) => e)) as DataForSeoApiError;
    expect(err.code).toBe("invalid_param");
    expect(ledger.entries.map((e) => e.costUsd)).toEqual([0.012]);
  });

  it("n'enregistre rien pour un échec de tâche sans coût", async () => {
    const { runner, ledger } = setup(() => envelope([okTask([], { status_code: 40501, cost: 0 })]));
    await expect(runner.call(REQUEST)).rejects.toBeInstanceOf(DataForSeoApiError);
    expect(ledger.entries).toHaveLength(0);
  });

  it("refuse une réponse sans tâche exploitable", async () => {
    const { runner } = setup(() => envelope([]));
    const err = (await runner.call(REQUEST).catch((e: unknown) => e)) as DataForSeoApiError;
    expect(err.code).toBe("unexpected");
  });

  it("lève DataForSeoNotConfiguredError sans identifiants ni transport, sans accès réseau", async () => {
    const runner = createLabsRunner({ ledger: createMemorySpendLedger(), env: {}, now: () => NOW });
    await expect(runner.call(REQUEST)).rejects.toBeInstanceOf(DataForSeoNotConfiguredError);
  });
});
