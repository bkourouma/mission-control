import { describe, expect, it } from "vitest";
import { ITEMS, item, scan } from "./fixtures";
import {
  applyView, canStartScan, DEFAULT_VIEW, duplicateHref, duplicatesLabel, filterItems, formatDateTime, formatDuration, formatRatio, itemLevel, levelOfScore,
  pollScan, progressText, scanDuration, scanProgressPercent, scanStatusMessage, sortItems, summarySentence,
} from "./logic";

describe("niveaux", () => {
  it("seuils 85 / 60", () => {
    expect(levelOfScore(100)).toBe("good");
    expect(levelOfScore(85)).toBe("good");
    expect(levelOfScore(84)).toBe("watch");
    expect(levelOfScore(60)).toBe("watch");
    expect(levelOfScore(59)).toBe("low");
    expect(levelOfScore(-5)).toBe("low");
    expect(levelOfScore(250)).toBe("good");
    expect(levelOfScore(Number.NaN)).toBe("low");
  });
  it("itemLevel : niveau fourni, sinon déduit, null si illisible", () => {
    expect(itemLevel({ score: 10, level: "good" })).toBe("good");
    expect(itemLevel({ score: 10, level: null })).toBe("low");
    expect(itemLevel({ score: null, level: null })).toBeNull();
  });
});

describe("état d'une analyse", () => {
  it("canStartScan", () => {
    expect(canStartScan(null, false)).toBe(true);
    expect(canStartScan(scan({ status: "RUNNING" }), false)).toBe(false);
    expect(canStartScan(scan({ status: "DONE" }), false)).toBe(true);
    expect(canStartScan(null, true)).toBe(false);
  });
  it("progression : lecture puis notation", () => {
    expect(scanProgressPercent(scan({ status: "RUNNING", pagesPlanned: 40, pagesRead: 0, pagesScored: 0 }))).toBe(0);
    expect(scanProgressPercent(scan({ status: "RUNNING", pagesPlanned: 40, pagesRead: 20, pagesScored: 0 }))).toBe(25);
    expect(scanProgressPercent(scan({ status: "RUNNING", pagesPlanned: 40, pagesRead: 40, pagesScored: 20 }))).toBe(75);
    expect(scanProgressPercent(scan({ status: "RUNNING", pagesPlanned: 40, pagesRead: 90, pagesScored: 90 }))).toBe(100);
    expect(scanProgressPercent(scan({ status: "RUNNING", pagesPlanned: 0 }))).toBe(0);
    expect(scanProgressPercent(scan({ status: "DONE", pagesPlanned: 40, pagesRead: 3, pagesScored: 0 }))).toBe(100);
  });
  it("texte de progression", () => {
    expect(progressText({ pagesPlanned: 40, pagesRead: 12, pagesScored: 0 })).toBe("12 pages lues sur 40");
    expect(progressText({ pagesPlanned: 40, pagesRead: 1, pagesScored: 0 })).toBe("1 page lue sur 40");
    expect(progressText({ pagesPlanned: 40, pagesRead: 40, pagesScored: 35 })).toBe("35 pages notées sur 40");
    expect(progressText({ pagesPlanned: 40, pagesRead: 40, pagesScored: 1 })).toBe("1 page notée sur 40");
  });
  it("messages d'échec et d'annulation", () => {
    expect(scanStatusMessage(scan({ status: "FAILED", error: "Site injoignable" }))).toBe("L'analyse a échoué : Site injoignable");
    expect(scanStatusMessage(scan({ status: "FAILED", error: null }))).toBe("L'analyse a échoué.");
    expect(scanStatusMessage(scan({ status: "CANCELED" }))).toContain("annulée");
    expect(scanStatusMessage(scan({ status: "DONE" }))).toBeNull();
    expect(scanStatusMessage(null)).toBeNull();
  });
});

describe("formats", () => {
  it("ratio", () => {
    expect(formatRatio(0.42)).toBe("42 %");
    expect(formatRatio(0)).toBe("0 %");
    expect(formatRatio(1.5)).toBe("100 %");
    expect(formatRatio(Number.NaN)).toBe("0 %");
  });
  it("durées", () => {
    expect(formatDuration(500)).toBe("moins d'une seconde");
    expect(formatDuration(42_000)).toBe("42 s");
    expect(formatDuration(180_000)).toBe("3 min");
    expect(formatDuration(185_000)).toBe("3 min 05 s");
    expect(formatDuration(3_720_000)).toBe("1 h 02 min");
    expect(formatDuration(Number.NaN)).toBe("moins d'une seconde");
    expect(scanDuration(scan())).toBe("3 min 05 s");
    expect(scanDuration(scan({ finishedAt: null }))).toBeNull();
    expect(scanDuration(scan({ startedAt: "illisible" }))).toBeNull();
  });
  it("dates", () => {
    expect(formatDateTime("2026-10-24T10:00:00.000Z")).toContain("2026");
    expect(formatDateTime(null)).toBe("date inconnue");
    expect(formatDateTime("x")).toBe("date inconnue");
  });
  it("doublons", () => {
    expect(duplicatesLabel(0)).toBe("Aucun doublon");
    expect(duplicatesLabel(1)).toBe("1 doublon");
    expect(duplicatesLabel(3)).toBe("3 doublons");
  });
});

describe("résumé", () => {
  it("pages analysées et doublons importants", () => {
    expect(summarySentence(ITEMS)).toBe("3 pages analysées, 1 avec des doublons importants, 1 illisible");
    expect(summarySentence([item({ score: 90 })])).toBe("1 page analysée, aucune avec des doublons importants");
    expect(summarySentence([])).toBe("0 page analysée, aucune avec des doublons importants");
  });
});

describe("filtrage et tri", () => {
  it("tri par défaut : note croissante, illisibles à la fin", () => {
    expect(applyView(ITEMS, DEFAULT_VIEW).map((i) => i.id)).toEqual(["i2", "i3", "i1", "i4"]);
  });
  it("note décroissante : les illisibles restent à la fin", () => {
    expect(sortItems(ITEMS, "score", "desc").map((i) => i.id)).toEqual(["i1", "i3", "i2", "i4"]);
  });
  it("tri par mots et par adresse", () => {
    expect(sortItems(ITEMS, "words", "asc").map((i) => i.id)).toEqual(["i4", "i2", "i3", "i1"]);
    expect(sortItems(ITEMS, "words", "desc").map((i) => i.id)).toEqual(["i1", "i3", "i2", "i4"]);
    expect(sortItems(ITEMS, "url", "asc").map((i) => i.id)).toEqual(["i1", "i4", "i2", "i3"]);
    expect(sortItems(ITEMS, "url", "desc").map((i) => i.id)).toEqual(["i3", "i2", "i4", "i1"]);
  });
  it("ne modifie pas la liste d'origine", () => {
    const copy = [...ITEMS];
    sortItems(ITEMS, "words", "desc");
    expect(ITEMS).toEqual(copy);
  });
  it("filtre par niveau et illisibles", () => {
    expect(filterItems(ITEMS, { level: "low", query: "" }).map((i) => i.id)).toEqual(["i2"]);
    expect(filterItems(ITEMS, { level: "watch", query: "" }).map((i) => i.id)).toEqual(["i3"]);
    expect(filterItems(ITEMS, { level: "good", query: "" }).map((i) => i.id)).toEqual(["i1"]);
    expect(filterItems(ITEMS, { level: "error", query: "" }).map((i) => i.id)).toEqual(["i4"]);
    expect(filterItems(ITEMS, { level: "all", query: "" })).toHaveLength(4);
  });
  it("recherche sur l'adresse et le titre, sans tenir compte de la casse ni des accents", () => {
    expect(filterItems(ITEMS, { level: "all", query: "COPIE" }).map((i) => i.id)).toEqual(["i2"]);
    expect(filterItems(ITEMS, { level: "all", query: "très" }).map((i) => i.id)).toEqual(["i2"]);
    expect(filterItems(ITEMS, { level: "all", query: "tres reprise" }).map((i) => i.id)).toEqual(["i2"]);
    expect(filterItems(ITEMS, { level: "all", query: "  moyen " }).map((i) => i.id)).toEqual(["i3"]);
    expect(filterItems(ITEMS, { level: "all", query: "introuvable" })).toEqual([]);
  });
  it("filtres combinés", () => {
    expect(filterItems(ITEMS, { level: "good", query: "copie" })).toEqual([]);
  });
});

describe("liens des doublons", () => {
  it("page : URL externe ; texte de l'éditeur : route de rédaction ; sinon rien", () => {
    expect(duplicateHref("s 1", { kind: "PAGE", url: "https://x.ci/a", documentId: null })).toEqual({ href: "https://x.ci/a", external: true });
    expect(duplicateHref("s 1", { kind: "DOCUMENT", url: null, documentId: "d/1" })).toEqual({ href: "/seo/s%201/redaction/d%2F1", external: false });
    expect(duplicateHref("s", { kind: "PAGE", url: null, documentId: null })).toBeNull();
    expect(duplicateHref("s", { kind: "DOCUMENT", url: null, documentId: null })).toBeNull();
  });
});

describe("pollScan", () => {
  const running = { scan: { status: "RUNNING" as const } };
  const done = { scan: { status: "DONE" as const } };

  it("interroge tant que le scan est en cours puis s'arrête", async () => {
    const responses = [running, running, done];
    const updates: unknown[] = [];
    const sleeps: number[] = [];
    await pollScan({
      fetchScan: async () => responses.shift()!,
      isCancelled: () => false,
      onUpdate: (r) => updates.push(r),
      onError: () => expect.unreachable(),
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(updates).toHaveLength(3);
    expect(sleeps).toEqual([2000, 2000, 2000]);
    expect(responses).toHaveLength(0);
  });

  it("n'émet plus rien après l'annulation (démontage)", async () => {
    let cancelled = false;
    const updates: unknown[] = [];
    let calls = 0;
    await pollScan({
      fetchScan: async () => {
        calls++;
        cancelled = true;
        return running;
      },
      isCancelled: () => cancelled,
      onUpdate: (r) => updates.push(r),
      onError: () => expect.unreachable(),
      sleep: async () => {},
    });
    expect(calls).toBe(1);
    expect(updates).toEqual([]);
  });

  it("n'appelle pas le serveur si annulé pendant l'attente", async () => {
    let calls = 0;
    await pollScan({
      fetchScan: async () => {
        calls++;
        return running;
      },
      isCancelled: () => true,
      onUpdate: () => {},
      onError: () => {},
      sleep: async () => {},
    });
    expect(calls).toBe(0);
  });

  it("une erreur arrête le suivi et est signalée", async () => {
    const errors: unknown[] = [];
    await pollScan({
      fetchScan: async () => {
        throw new Error("boom");
      },
      isCancelled: () => false,
      onUpdate: () => expect.unreachable(),
      onError: (e) => errors.push(e),
      sleep: async () => {},
    });
    expect(errors).toHaveLength(1);
  });
});
