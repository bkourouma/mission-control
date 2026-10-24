import { describe, expect, it } from "vitest";
import { pageDuplicatesSchema, pageOriginalityItemSchema, pageOriginalityOverviewSchema, pageOriginalityScanSchema } from "./schemas";
import { PAGE_SCAN_MAX_PAGES, PAGE_SCAN_MAX_SCANS } from "./types";

const SCAN = { id: "s1", status: "RUNNING", origin: "audit", pagesPlanned: 40, pagesRead: 10, pagesScored: 8, error: null, startedAt: "2026-10-24T10:00:00.000Z", finishedAt: null };
const DUP = { kind: "PAGE", url: "https://exemple.com/a", documentId: null, label: "Page A", sharedWordCount: 120, ratio: 0.4 };
const ITEM = { id: "i1", url: "https://exemple.com/b", title: "Page B", wordCount: 500, score: 72, level: "watch", duplicates: [DUP], readError: null };

describe("contrat des pages publiées", () => {
  it("fixe les limites convenues", () => {
    expect([PAGE_SCAN_MAX_PAGES, PAGE_SCAN_MAX_SCANS]).toEqual([100, 5]);
  });

  it("valide un scan, tous statuts et origines", () => {
    expect(pageOriginalityScanSchema.parse(SCAN)).toEqual(SCAN);
    for (const status of ["RUNNING", "DONE", "FAILED", "CANCELED"]) expect(pageOriginalityScanSchema.safeParse({ ...SCAN, status }).success).toBe(true);
    expect(pageOriginalityScanSchema.safeParse({ ...SCAN, status: "PAUSED" }).success).toBe(false);
    expect(pageOriginalityScanSchema.safeParse({ ...SCAN, origin: "autre" }).success).toBe(false);
  });

  it("valide les doublons (colonne JSON) : page, texte de rédaction, ratio entre 0 et 1", () => {
    expect(pageDuplicatesSchema.parse(JSON.parse("[]"))).toEqual([]);
    expect(pageDuplicatesSchema.safeParse([DUP, { ...DUP, kind: "DOCUMENT", url: null, documentId: "d1" }]).success).toBe(true);
    expect(pageDuplicatesSchema.safeParse([{ ...DUP, ratio: 1.2 }]).success).toBe(false);
    expect(pageDuplicatesSchema.safeParse([{ ...DUP, kind: "AUTRE" }]).success).toBe(false);
  });

  it("valide une page notée et une page illisible", () => {
    expect(pageOriginalityItemSchema.parse(ITEM)).toEqual(ITEM);
    const unreadable = { ...ITEM, score: null, level: null, title: null, wordCount: 0, duplicates: [], readError: "Page illisible." };
    expect(pageOriginalityItemSchema.parse(unreadable)).toEqual(unreadable);
    expect(pageOriginalityItemSchema.safeParse({ ...ITEM, score: 101 }).success).toBe(false);
    expect(pageOriginalityItemSchema.safeParse({ ...ITEM, level: "bad" }).success).toBe(false);
  });

  it("valide l'aperçu, avec ou sans scan", () => {
    expect(pageOriginalityOverviewSchema.parse({ scan: null, items: [], total: 0 })).toEqual({ scan: null, items: [], total: 0 });
    expect(pageOriginalityOverviewSchema.safeParse({ scan: SCAN, items: [ITEM], total: 1 }).success).toBe(true);
    expect(pageOriginalityOverviewSchema.safeParse({ scan: SCAN, items: [ITEM] }).success).toBe(false);
  });
});
