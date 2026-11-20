import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SeoCollectionJob } from "@/generated/prisma/client";

const mocks = vi.hoisted(() => ({
  findSite: vi.fn(),
  rows: vi.fn(),
  series: vi.fn(),
  pages: vi.fn(),
  rec: vi.fn(),
  job: vi.fn(),
  finish: vi.fn(),
  move: vi.fn(),
  fail: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    site: { findUnique: mocks.findSite },
    pageSpeedMeasure: { findMany: mocks.rows },
    seoRecommendation: { findUnique: mocks.rec },
    seoCollectionJob: { findUnique: mocks.job },
  },
}));
vi.mock("../speed/measure", () => ({ runSpeedSeries: mocks.series }));
vi.mock("../speed/pages", () => ({ chooseSpeedPages: mocks.pages }));
vi.mock("../superviseur/journal", () => ({ finishActionRun: mocks.finish }));
vi.mock("../superviseur/store", () => ({
  moveRecommendation: mocks.move,
  markFailed: mocks.fail,
}));
import { closeLinkedAction, runCollection } from "./collectes";
import { collectionMeasurementCounts } from "./collection-results";

const url = "https://example.com/";
const now = new Date("2026-11-20T12:00:00Z");
const fetchedAt = new Date(now.getTime() - 2 * 3_600_000);
const job = () =>
  ({
    id: "job",
    siteId: "site",
    kind: "SPEED",
    createdAt: now,
    payload: "{}",
  }) as SeoCollectionJob;
const rows = () =>
  ["MOBILE", "DESKTOP"].map((device, i) => ({
    id: i + 1,
    url,
    device,
    fetchedAt,
    date: now.toISOString().slice(0, 10),
    error: null,
    labScore: 90,
    labLcpMs: 1400,
    cruxLcpMs: null,
    cruxInpMs: null,
    cruxCls: null,
  }));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.clearAllMocks();
  mocks.findSite.mockResolvedValue({ id: "site", archivedAt: null });
  mocks.pages.mockResolvedValue([url]);
  mocks.rows.mockResolvedValue(rows());
  mocks.series.mockResolvedValue({
    planned: 2,
    measured: 0,
    skipped: 2,
    failed: 0,
    stoppedBy: null,
    message: null,
  });
  mocks.rec.mockResolvedValue({ status: "IN_PROGRESS" });
});
afterEach(() => vi.useRealTimers());
describe("résultat PageSpeed durable", () => {
  it("distingue le cache sans inventer de nouvel horodatage", async () => {
    const result = await runCollection(job(), new AbortController().signal);
    expect(result.stage).toBe("CACHED");
    expect(result.result).toMatchObject({
      measured: 0,
      skipped: 2,
      evidence: rows().map((r) => ({
        id: r.id,
        url,
        device: r.device,
        fetchedAt: fetchedAt.toISOString(),
      })),
    });
  });
  it("refuse un saut sans les mesures valides pour chaque appareil", async () => {
    mocks.rows.mockResolvedValue(rows().slice(0, 1));
    await expect(
      runCollection(job(), new AbortController().signal),
    ).rejects.toThrow(/preuve|incomplète/i);
  });
  it.each(["future", "yesterday", "error", "no-metric"])(
    "refuse une preuve %s malgré skipped",
    async (kind) => {
      const bad = rows();
      if (kind === "future")
        bad[0].fetchedAt = new Date(now.getTime() + 86_400_000);
      if (kind === "yesterday")
        bad[0].fetchedAt = new Date(now.getTime() - 86_400_000);
      if (kind === "error") Object.assign(bad[0], { error: "provider failed" });
      if (kind === "no-metric")
        Object.assign(bad[0], { labScore: null, labLcpMs: null });
      mocks.rows.mockResolvedValue(bad);
      await expect(
        runCollection(job(), new AbortController().signal),
      ).rejects.toThrow(/preuve.*incomplète/i);
    },
  );
  it("conserve MEASURED lorsqu'une mesure est nouvelle et l'autre en cache", async () => {
    mocks.series.mockResolvedValue({
      planned: 2,
      measured: 1,
      skipped: 1,
      failed: 0,
      stoppedBy: null,
      message: null,
    });
    expect(
      await runCollection(job(), new AbortController().signal),
    ).toMatchObject({
      status: "DONE",
      stage: "MEASURED",
      result: { measured: 1, skipped: 1, outcome: "NEW_MEASUREMENTS" },
    });
  });
  it("refuse une série partielle même si une mesure a réussi", async () => {
    mocks.series.mockResolvedValue({
      planned: 2,
      measured: 1,
      skipped: 0,
      failed: 0,
      stoppedBy: null,
      message: null,
    });
    await expect(
      runCollection(job(), new AbortController().signal),
    ).rejects.toThrow(/incomplète/);
  });
  it("ne termine pas une action liée comme mesure obtenue sur cache seul", async () => {
    const linked = {
      ...job(),
      recommendationId: "rec",
      actionRunId: "action",
      stage: "CACHED",
      status: "DONE",
      result: JSON.stringify({ measured: 0, skipped: 2 }),
    };
    mocks.job.mockResolvedValue(linked);
    await closeLinkedAction(linked, true);
    expect(mocks.finish).toHaveBeenCalledWith(
      "action",
      expect.objectContaining({ status: "CANCELLED" }),
    );
    expect(mocks.move).not.toHaveBeenCalled();
    expect(mocks.fail).toHaveBeenCalledWith(
      "rec",
      expect.stringMatching(/cache|nouvelle mesure/i),
    );
  });
  it("relit le résultat après finalisation, avant de fermer une nouvelle mesure", async () => {
    const linked = {
      ...job(),
      recommendationId: "rec",
      actionRunId: "action",
      result: null,
    };
    mocks.job.mockResolvedValue({
      ...linked,
      stage: "MEASURED",
      status: "DONE",
      result: JSON.stringify({ measured: 2 }),
    });
    await closeLinkedAction(linked, true);
    expect(mocks.finish).toHaveBeenCalledWith(
      "action",
      expect.objectContaining({ status: "SUCCEEDED" }),
    );
    expect(mocks.move).toHaveBeenCalledWith("rec", "DONE", { lastError: null });
  });
  it("neutralise aussi les anciens faux MEASURED sans nouvelle mesure", async () => {
    const linked = {
      ...job(),
      recommendationId: "rec",
      actionRunId: "action",
      stage: "MEASURED",
      status: "DONE",
      result: JSON.stringify({ measured: 0, skipped: 2 }),
    };
    mocks.job.mockResolvedValue(linked);
    await closeLinkedAction(linked, true);
    expect(mocks.finish).toHaveBeenCalledWith(
      "action",
      expect.objectContaining({ status: "CANCELLED" }),
    );
    expect(mocks.move).not.toHaveBeenCalled();
  });
  it("les KPI excluent la qualification et les anciens faux succès de vitesse", () => {
    const count = collectionMeasurementCounts([
      { kind: "SITE_QUALIFICATION", stage: "MEASURED", result: "{}" },
      {
        kind: "SPEED",
        stage: "MEASURED",
        result: '{"measured":0,"skipped":6}',
      },
      { kind: "SPEED", stage: "CACHED", result: '{"measured":0,"skipped":2}' },
      { kind: "SPEED", stage: "MEASURED", result: '{"measured":2}' },
      { kind: "PAGE_PROBE", stage: "MEASURED", result: "{}" },
    ]);
    expect(count).toEqual({ measurementsObtained: 2, cachedCollections: 2 });
  });
});
