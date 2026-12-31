import { describe, expect, it } from "vitest";
import { DataForSeoCapReachedError, createMemorySpendLedger, getSpendStatus, type SerpTaskInput } from "./index";
import { envelope, makeClient, mockTransport, okTask } from "./test-helpers";

const septembre = new Date("2026-09-15T12:00:00Z");
const octobre = new Date("2026-10-05T12:00:00Z");

function inputs(n: number): SerpTaskInput[] {
  return Array.from({ length: n }, (_, i) => ({ keyword: `mot ${i}`, locationCode: 2384, languageCode: "fr", device: "desktop" }));
}
const post = (body: unknown) =>
  envelope((body as unknown[]).map((_, i) => ({ id: `t${i}`, status_code: 20100, cost: 0.0066, result: null })));

describe("plafond mensuel", () => {
  it("49,995 $ dépensés : l'estimation dépasse 50 $ -> erreur AVANT tout envoi", async () => {
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 49.995, at: octobre }]);
    const t = mockTransport(() => envelope([]));
    const { client } = makeClient(t, { ledger });
    const err = await client.labs.domainRankOverview({ target: "a.com", locationCode: 1, languageCode: "fr" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoCapReachedError);
    expect(err).toMatchObject({ spentUsd: 49.995, capUsd: 50, estimatedUsd: 0.01212, month: "2026-10" });
    expect((err as Error).message).toContain("plafond mensuel");
    await expect(client.serp.postTasks(inputs(5))).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    await expect(client.keywords.overview({ keywords: ["a"], locationCode: 1, languageCode: "fr" })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(t.calls).toHaveLength(0);
  });

  it("lot réduit au nombre de tâches qui tiennent, le reste dans notPosted", async () => {
    // Reste 0,0135 $ : 2 tâches à 0,0066 $ tiennent (0,0132), pas la 3e.
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 49.9865, at: octobre }]);
    const t = mockTransport((req) => post(req.body));
    const { client } = makeClient(t, { ledger });
    const res = await client.serp.postTasks(inputs(5));
    expect(t.calls).toHaveLength(1);
    expect((t.calls[0]!.body as unknown[]).length).toBe(2);
    expect(res.posted).toHaveLength(2);
    expect(res.notPosted.map((n) => n.keyword)).toEqual(["mot 2", "mot 3", "mot 4"]);
    expect(res.capReached).toBe(true);
  });

  it("plafond atteint en cours de route : les lots suivants ne sont pas envoyés", async () => {
    // 100 tâches = 0,66 $ ; reste 0,66 $ -> le 1er lot passe en entier, le 2e est refusé.
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 49.34, at: octobre }]);
    const t = mockTransport((req) => post(req.body));
    const { client } = makeClient(t, { ledger });
    const res = await client.serp.postTasks(inputs(150));
    expect(t.calls).toHaveLength(1);
    expect(res.posted).toHaveLength(100);
    expect(res.notPosted).toHaveLength(50);
    expect(res.capReached).toBe(true);
  });

  it("plafond paramétrable par le client", async () => {
    const t = mockTransport((req) => post(req.body));
    const { client } = makeClient(t, { monthlyCapUsd: 0.01 });
    const res = await client.serp.postTasks(inputs(3));
    expect(res.posted).toHaveLength(1);
    expect(res.notPosted).toHaveLength(2);
  });

  it("le changement de mois remet le compteur à zéro", async () => {
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 50, at: septembre }]);
    const t = mockTransport((req) => post(req.body));
    const { client } = makeClient(t, { ledger });
    const res = await client.serp.postTasks(inputs(2));
    expect(res.posted).toHaveLength(2);
    const status = await getSpendStatus({ ledger, now: () => octobre });
    expect(status.month).toBe("2026-10");
    expect(status.spentUsd).toBe(0.0132);
    expect(status.paused).toBe(false);
    expect((await getSpendStatus({ ledger, now: () => septembre })).paused).toBe(true);
  });

  it("les appels gratuits ne sont pas bloqués par le plafond", async () => {
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 80, at: octobre }]);
    const t = mockTransport((req) =>
      req.path.includes("tasks_ready") ? envelope([okTask([{ id: "a" }], { cost: 0 })]) : envelope([okTask([{ location_code: 1, location_name: "A" }], { cost: 0 })]),
    );
    const { client } = makeClient(t, { ledger });
    expect(await client.serp.listReady()).toHaveLength(1);
    expect(await client.locations.list()).toHaveLength(1);
    expect(ledger.entries).toHaveLength(1);
  });

  it("sans coût dans la réponse, l'estimation est enregistrée (prudence)", async () => {
    const t = mockTransport(() => envelope([{ id: "z", status_code: 20000, result: [{ items: [] }] }]));
    const { client, ledger } = makeClient(t);
    await client.keywords.overview({ keywords: ["a", "b"], locationCode: 1, languageCode: "fr" });
    expect(ledger.entries[0]!.costUsd).toBe(0.01224);
  });
});
