import { beforeEach, describe, expect, it, vi } from "vitest";

const synchroniserExecutions = vi.hoisted(() => vi.fn());
const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/superviseur/centre/journal-executions", () => ({ synchroniserExecutions }));
vi.mock("@/lib/db", () => ({ prisma: { seoCentreExecution: { findMany } } }));

import { GET } from "./route";

const get = (qs = "") => GET(new Request(`http://test/api/seo/superviseur/centre/journal${qs}`));
const ligne = {
  id: "e1",
  siteId: "s1",
  actionId: "PASSAGE_SUPERVISEUR",
  trigger: "MANUEL",
  status: "OK",
  refId: "p1",
  costUsd: null,
  message: "1 site",
  attempt: 1,
  startedAt: new Date("2026-11-30T10:00:00Z"),
  finishedAt: new Date("2026-11-30T10:00:05Z"),
};

beforeEach(() => {
  synchroniserExecutions.mockReset().mockResolvedValue({ examinees: 0, misesAJour: 0 });
  findMany.mockReset().mockResolvedValue([ligne]);
});

describe("GET /api/seo/superviseur/centre/journal", () => {
  it("aligne les exécutions en cours sur l'état réel des runs AVANT de lire le journal", async () => {
    const ordre: string[] = [];
    synchroniserExecutions.mockImplementation(async () => void ordre.push("sync"));
    findMany.mockImplementation(async () => (ordre.push("lecture"), [ligne]));
    const res = await get();
    expect(res.status).toBe(200);
    expect(ordre).toEqual(["sync", "lecture"]);
    expect((await res.json()).executions[0]).toMatchObject({ id: "e1", status: "OK", finishedAt: "2026-11-30T10:00:05.000Z" });
  });

  it("limite la synchronisation au site demandé", async () => {
    await get("?siteId=s1");
    expect(synchroniserExecutions).toHaveBeenCalledWith({ siteIds: ["s1"], limite: 200 });
  });

  it("une synchronisation en échec ne bloque pas la lecture", async () => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => undefined);
    synchroniserExecutions.mockRejectedValue(new Error("base verrouillée"));
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).executions).toHaveLength(1);
    erreur.mockRestore();
  });
});
