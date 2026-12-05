import { describe, expect, it } from "vitest";
import { classifyVerdict, homeKnownExcluded, INDEXATION_STALE_DAYS, parseInspection, summarizeIndexation } from "./status";

const NOW = new Date("2026-12-05T14:00:00.000Z");

/** Résultat d'inspection tel que relevé en production le 2026-12-05 (verdict affiché « Exclue de l'index »). */
const CONSTAT = {
  url: "https://exemple.ci/",
  observedAt: "2026-12-05T12:32:38.000Z",
  version: "GOOGLE_INDEXED_SNAPSHOT",
  verdict: "Exclue de l’index",
  coverageState: "Explorée, actuellement non indexée",
  robotsTxtState: "ALLOWED",
  indexingState: "INDEXING_ALLOWED",
  lastCrawlTime: "2026-10-16T10:39:15Z",
  pageFetchState: "SUCCESSFUL",
  googleCanonical: "https://exemple.ci/",
  userCanonical: "https://exemple.ci/",
};
/** Même résultat tel qu'il est réellement enregistré (verdict brut de Google). */
const STORED = { ...CONSTAT, verdict: "NEUTRAL" };

const row = (data: unknown, finishedAt: string | null = "2026-12-05T12:32:40.000Z") => ({ result: JSON.stringify(data), finishedAt });

describe("classifyVerdict", () => {
  it("classe les codes de Google et les libellés français de l'écran", () => {
    expect(classifyVerdict("PASS")).toBe("indexed");
    expect(classifyVerdict("PARTIAL")).toBe("indexed");
    expect(classifyVerdict("NEUTRAL")).toBe("excluded");
    expect(classifyVerdict("FAIL")).toBe("excluded");
    expect(classifyVerdict("Exclue de l’index")).toBe("excluded");
    expect(classifyVerdict("Indexée")).toBe("indexed");
    expect(classifyVerdict("VERDICT_UNSPECIFIED")).toBe("unknown");
    expect(classifyVerdict(null)).toBe("unknown");
  });
});

describe("parseInspection", () => {
  it("décode le résultat du constat", () => {
    const s = parseInspection(row(CONSTAT), "exemple.ci", NOW);
    expect(s).toMatchObject({ path: "/", coverageState: "Explorée, actuellement non indexée", lastCrawlTime: "2026-10-16T10:39:15.000Z" });
  });
  it("ignore un autre site, une autre version, un JSON illisible ou une date future", () => {
    expect(parseInspection(row({ ...CONSTAT, url: "https://autre.ci/" }), "exemple.ci", NOW)).toBeNull();
    expect(parseInspection(row({ ...CONSTAT, version: "AUTRE" }), "exemple.ci", NOW)).toBeNull();
    expect(parseInspection({ result: "{pas du json", finishedAt: null }, "exemple.ci", NOW)).toBeNull();
    expect(parseInspection(row(CONSTAT, "2027-01-01T00:00:00.000Z"), "exemple.ci", NOW)).toBeNull();
  });
  it("reconnaît l'accueil avec ou sans « www. »", () => {
    expect(parseInspection(row({ ...CONSTAT, url: "https://www.exemple.ci" }), "exemple.ci", NOW)?.path).toBe("/");
  });
});

describe("summarizeIndexation", () => {
  const base = { siteId: "s1", domain: "exemple.ci", now: NOW };

  it("exclue : raison de Google et date du dernier passage, à partir du JSON du constat", () => {
    for (const data of [CONSTAT, STORED]) {
      const status = summarizeIndexation({ ...base, inspections: [row(data)] });
      expect(status.state).toBe("excluded");
      expect(status.home).toMatchObject({
        isHome: true,
        state: "excluded",
        lastKnown: "excluded",
        reason: "Explorée, actuellement non indexée",
        lastCrawlAt: "2026-10-16T10:39:15.000Z",
        inspectedAt: "2026-12-05T12:32:40.000Z",
        ageDays: 0,
        canonicalMismatch: false,
      });
      expect(status.excluded.map((p) => p.path)).toEqual(["/"]);
      expect(homeKnownExcluded(status)).toBe(true);
    }
  });

  it("indexée", () => {
    const status = summarizeIndexation({ ...base, inspections: [row({ ...STORED, verdict: "PASS", coverageState: "Envoyée et indexée" })] });
    expect(status.state).toBe("indexed");
    expect(status.home.state).toBe("indexed");
    expect(status.excluded).toEqual([]);
    expect(homeKnownExcluded(status)).toBe(false);
  });

  it("inconnue : jamais inspectée", () => {
    const status = summarizeIndexation({ ...base, inspections: [] });
    expect(status.state).toBe("unknown");
    expect(status.home).toMatchObject({ state: "unknown", lastKnown: null, inspectedAt: null, url: "https://exemple.ci/" });
  });

  it("périmée : inspection trop ancienne, le dernier verdict connu est gardé", () => {
    const old = new Date(NOW.getTime() - (INDEXATION_STALE_DAYS + 1) * 86_400_000).toISOString();
    const status = summarizeIndexation({ ...base, inspections: [row(STORED, old)] });
    expect(status.home).toMatchObject({ state: "stale", lastKnown: "excluded", ageDays: INDEXATION_STALE_DAYS + 1 });
    expect(status.state).toBe("stale");
    expect(status.excluded).toEqual([]);
    expect(homeKnownExcluded(status)).toBe(true);
  });

  it("retient la plus récente inspection d'une même page", () => {
    const status = summarizeIndexation({
      ...base,
      inspections: [row(STORED, "2026-12-01T00:00:00.000Z"), row({ ...STORED, verdict: "PASS" }, "2026-12-04T00:00:00.000Z")],
    });
    expect(status.home.state).toBe("indexed");
  });

  it("pages importantes : l'accueil d'abord, une page cible exclue rend le site « exclu »", () => {
    const status = summarizeIndexation({
      ...base,
      importantUrls: ["https://exemple.ci/", "/formations/", "https://ailleurs.ci/x", null],
      inspections: [row({ ...STORED, verdict: "PASS" }), row({ ...STORED, url: "https://exemple.ci/formations" })],
    });
    expect(status.pages.map((p) => p.path)).toEqual(["/", "/formations"]);
    expect(status.home.state).toBe("indexed");
    expect(status.state).toBe("excluded");
    expect(status.excluded.map((p) => p.path)).toEqual(["/formations"]);
  });

  it("signale une adresse de référence différente choisie par Google", () => {
    const status = summarizeIndexation({ ...base, inspections: [row({ ...STORED, googleCanonical: "https://autre-site.ci/" })] });
    expect(status.home.canonicalMismatch).toBe(true);
  });
});
