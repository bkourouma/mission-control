import { describe, expect, it } from "vitest";
import type { CollectionStatus } from "@/lib/seo/rank-collect";
import type { StoredFailure } from "@/lib/seo/rank-events";
import { LOST_MESSAGE, resolveRuns, resolveWeekly } from "@/lib/seo/rank-releve-state";
import type { StoredRankEvent } from "@/lib/seo/rank-releve-types";

const T0 = new Date("2026-10-21T10:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000).toISOString();
const tag = (k: string) => `acc:${k}:d:2384:2026-10-19:od`;
const queries = new Map([
  ["k1", "audit seo"],
  ["k2", "agence web"],
  ["k3", "mot trois"],
]);

type Req = Extract<StoredRankEvent, { type: "request" }>;
const request = (id: number, minutes: number, keys: string[]): Req => ({
  id,
  type: "request",
  siteId: "s",
  at: at(minutes),
  device: "desktop",
  tags: keys.map(tag),
  estimatedUsd: keys.length * 0.006,
});
const done = (id: number, minutes: number, k: string): StoredRankEvent => ({ id, type: "done", siteId: "s", at: at(minutes), tag: tag(k), checkedAt: at(minutes - 1) });
const failure = (id: number, minutes: number, k: string, message: string, source: "ingest" | "post" | "expired" = "post"): StoredRankEvent => ({
  id,
  type: "failure",
  siteId: "s",
  at: at(minutes),
  tag: tag(k),
  source,
  message,
  onDemand: true,
});
const resolve = (requests: Req[], events: StoredRankEvent[], pending: string[], nowMin: number) =>
  resolveRuns({ requests, events, pendingTags: new Set(pending.map(tag)), queries, now: new Date(at(nowMin)) });

describe("resolveRuns", () => {
  it("tous terminés : success, message de synthèse et date de fin", () => {
    const [run] = resolve([request(1, 0, ["k1", "k2", "k3"])], [done(2, 3, "k1"), done(3, 4, "k2"), done(4, 5, "k3")], [], 10);
    expect(run).toMatchObject({ id: "1", status: "success", finishedAt: at(5), message: "3 relevés sur 3 terminés", device: "desktop" });
    expect(run!.items.map((i) => [i.query, i.state, i.checkedAt])).toEqual([
      ["audit seo", "done", at(2)],
      ["agence web", "done", at(3)],
      ["mot trois", "done", at(4)],
    ]);
  });

  it("un mot-clé : singulier", () => {
    expect(resolve([request(1, 0, ["k1"])], [done(2, 3, "k1")], [], 10)[0]!.message).toBe("1 relevé sur 1 terminé");
  });

  it("marqueur présent : en cours, avec la dernière tentative en échec d'ingestion", () => {
    const [run] = resolve([request(1, 0, ["k1", "k2", "k3"])], [done(2, 3, "k1"), failure(3, 4, "k2", "Le résultat n'a pas pu être lu.", "ingest")], ["k2", "k3"], 5);
    expect(run).toMatchObject({ status: "running", finishedAt: null, message: "en cours : 1 sur 3 terminé" });
    expect(run!.items[1]).toMatchObject({ state: "running", message: "Dernière tentative en échec : Le résultat n'a pas pu être lu. Nouvelle tentative automatique." });
    expect(run!.items[2]).toMatchObject({ state: "running", message: null });
  });

  it("marqueur présent après un échec d'envoi : le message est conservé tel quel", () => {
    const [run] = resolve([request(1, 0, ["k1"])], [failure(2, 0, "k1", "Création incertaine : retrouvée au prochain passage.")], ["k1"], 1);
    expect(run!.items[0]).toMatchObject({ state: "running", message: "Création incertaine : retrouvée au prochain passage." });
  });

  it("échec sans marqueur ni résultat : failed avec le message", () => {
    const [run] = resolve([request(1, 0, ["k1"])], [failure(2, 0, "k1", "Plafond atteint.")], [], 10);
    expect(run).toMatchObject({ status: "failed", message: "échec : Plafond atteint", finishedAt: at(0) });
    expect(run!.items[0]).toMatchObject({ state: "failed", message: "Plafond atteint." });
  });

  it("un résultat plus récent que l'échec l'emporte", () => {
    const [run] = resolve([request(1, 0, ["k1"])], [failure(2, 1, "k1", "Lecture impossible.", "ingest"), done(3, 4, "k1")], [], 10);
    expect(run!.items[0]!.state).toBe("done");
    expect(run!.status).toBe("success");
  });

  it("mélange : partial", () => {
    const [run] = resolve([request(1, 0, ["k1", "k2", "k3"])], [done(2, 3, "k1"), done(3, 3, "k3"), failure(4, 4, "k2", "Refusé par DataForSEO.")], [], 10);
    expect(run).toMatchObject({ status: "partial", message: "partiel : 2 sur 3 terminés, échec : Refusé par DataForSEO", finishedAt: at(4) });
  });

  it("ni marqueur ni événement : en cours moins de 2 minutes, puis perdu", () => {
    const req = request(1, 0, ["k1"]);
    expect(resolve([req], [], [], 1)[0]).toMatchObject({ status: "running", finishedAt: null });
    const lost = resolve([req], [], [], 5)[0]!;
    expect(lost).toMatchObject({ status: "failed", message: `échec : ${LOST_MESSAGE.replace(/\.$/, "")}` });
    expect(lost.items[0]).toMatchObject({ state: "failed", message: LOST_MESSAGE });
    expect(lost.finishedAt).not.toBeNull();
  });

  it("deux demandes de la même étiquette : chaque résultat va à sa demande", () => {
    const first = request(1, 0, ["k1"]);
    const second = request(5, 100, ["k1"]);
    const runs = resolve([second, first], [done(2, 3, "k1"), done(6, 104, "k1")], [], 200);
    expect(runs.map((r) => [r.id, r.items[0]!.checkedAt, r.finishedAt])).toEqual([
      ["5", at(103), at(104)],
      ["1", at(2), at(3)],
    ]);
    // La seconde demande n'a pas encore de résultat : celui de la première ne lui est pas attribué (ici : perdue, pas « terminée »).
    const lateRuns = resolve([second, first], [done(2, 3, "k1")], [], 200);
    expect(lateRuns[0]!.items[0]).toMatchObject({ state: "failed", checkedAt: null });
    expect(lateRuns[1]!.items[0]).toMatchObject({ state: "done", checkedAt: at(2) });
  });

  it("mot-clé supprimé : intitulé de repli", () => {
    const [run] = resolve([request(1, 0, ["zz"])], [done(2, 1, "zz")], [], 10);
    expect(run!.items[0]!.query).toBe("Mot-clé supprimé");
  });
});

const status = (over: Partial<CollectionStatus> = {}): CollectionStatus => ({
  configured: true,
  state: "collecting",
  message: "Relevé en cours.",
  weekStart: "2026-10-19",
  spend: { month: "2026-10", spentUsd: 0, capUsd: 50, remainingUsd: 50, paused: false, configured: true },
  expected: 10,
  collected: 4,
  pending: 2,
  missing: 4,
  skippedNoLocation: 0,
  lastCheckedAt: at(0),
  lastFailure: null,
  ...over,
});
const weeklyFailure = (id: number, minutes: number, k: string | null): StoredFailure => ({
  id,
  type: "failure",
  siteId: "s",
  at: at(minutes),
  tag: k ? `acc:${k}:d:2384:2026-10-19` : null,
  source: "ingest",
  message: `Échec ${id}.`,
  onDemand: false,
});

describe("resolveWeekly", () => {
  it("idle : non configuré ou rien d'attendu", () => {
    expect(resolveWeekly({ status: status({ configured: false }), failures: [], queries }).status).toBe("idle");
    expect(resolveWeekly({ status: status({ expected: 0, collected: 0, pending: 0, missing: 0 }), failures: [], queries }).status).toBe("idle");
  });

  it("success : plus rien à relever ni en attente", () => {
    expect(resolveWeekly({ status: status({ collected: 10, pending: 0, missing: 0 }), failures: [], queries }).status).toBe("success");
  });

  it("relevés illisibles : jamais « success », même si plus rien n'est attendu", () => {
    const weekly = (collected: number, unreadable: number) => resolveWeekly({ status: status({ collected, unreadable, pending: 0, missing: 0 }), failures: [], queries }).status;
    expect(weekly(7, 3)).toBe("partial");
    expect(weekly(0, 10)).toBe("failed");
  });

  it("failed / partial / running selon les échecs ouverts et les relevés collectés", () => {
    expect(resolveWeekly({ status: status({ collected: 0, pending: 0, missing: 10 }), failures: [weeklyFailure(1, 0, "k1")], queries }).status).toBe("failed");
    expect(resolveWeekly({ status: status(), failures: [weeklyFailure(1, 0, "k1")], queries }).status).toBe("partial");
    expect(resolveWeekly({ status: status(), failures: [], queries }).status).toBe("running");
  });

  it("échecs : 5 au plus, intitulé du mot-clé si connu, message de la collecte repris", () => {
    const failures = Array.from({ length: 7 }, (_, i) => weeklyFailure(i + 1, -i, i === 0 ? "k1" : i === 1 ? "inconnu" : null));
    const weekly = resolveWeekly({ status: status(), failures, queries });
    expect(weekly.failures).toHaveLength(5);
    expect(weekly.failures[0]).toEqual({ at: at(0), query: "audit seo", message: "Échec 1." });
    expect(weekly.failures[1]!.query).toBeNull();
    expect(weekly.failures[2]!.query).toBeNull();
    expect(weekly).toMatchObject({ message: "Relevé en cours.", expected: 10, collected: 4, pending: 2, missing: 4, weekStart: "2026-10-19", lastCheckedAt: at(0) });
  });
});
