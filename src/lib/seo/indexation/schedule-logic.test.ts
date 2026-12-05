import { describe, expect, it } from "vitest";
import {
  FAILURE_RETRY_HOURS,
  INSPECTION_REFRESH_DAYS,
  MAX_INSPECTIONS_PER_PASS,
  MAX_INSPECTIONS_PER_WEEK,
  inspectionBaseUrl,
  nextInspectionAt,
  planInspections,
  type InspectionJobRef,
} from "./schedule-logic";
import type { PageIndexationStatus } from "./status";

const NOW = new Date("2026-12-05T14:00:00.000Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;
const ACTIVE = ["QUEUED", "RUNNING", "WAITING"] as const;
const BASE = "https://exemple.com/";

function page(path: string, inspectedDaysAgo: number | null): PageIndexationStatus {
  const inspectedAt = inspectedDaysAgo === null ? null : new Date(NOW.getTime() - inspectedDaysAgo * DAY).toISOString();
  return {
    url: `https://www.exemple.com${path}`,
    path,
    isHome: path === "/",
    state: inspectedAt ? "indexed" : "unknown",
    lastKnown: inspectedAt ? "indexed" : null,
    inspectedAt,
    ageDays: inspectedDaysAgo,
    verdict: inspectedAt ? "PASS" : null,
    reason: null,
    lastCrawlAt: null,
    googleCanonical: null,
    userCanonical: null,
    canonicalMismatch: null,
    robotsTxtState: null,
    indexingState: null,
    pageFetchState: null,
  } as PageIndexationStatus;
}

function job(url: string, status: string, createdHoursAgo: number, finishedHoursAgo: number | null = null): InspectionJobRef {
  return {
    url,
    status,
    createdAt: new Date(NOW.getTime() - createdHoursAgo * HOUR),
    finishedAt: finishedHoursAgo === null ? null : new Date(NOW.getTime() - finishedHoursAgo * HOUR),
  };
}

function plan(pages: PageIndexationStatus[], jobs: InspectionJobRef[] = []) {
  return planInspections({ status: { domain: "exemple.com", pages }, baseUrl: BASE, jobs, activeStatuses: ACTIVE, now: NOW });
}

describe("bornes de l'inspection automatique", () => {
  it("restent très loin du quota Google de 2 000 inspections par jour et par propriété", () => {
    expect(INSPECTION_REFRESH_DAYS).toBe(7);
    expect(MAX_INSPECTIONS_PER_PASS).toBe(5);
    expect(MAX_INSPECTIONS_PER_WEEK).toBe(21);
    expect(FAILURE_RETRY_HOURS).toBe(24);
    // Pire cas : 21 inspections le même jour, soit à peine 1 % du quota quotidien.
    expect(MAX_INSPECTIONS_PER_WEEK / 2000).toBeLessThan(0.011);
  });
});

describe("planInspections", () => {
  it("revérifie l'accueil d'abord, puis les pages importantes dues", () => {
    const out = plan([page("/", 8), page("/tarifs", null), page("/contact", 3), page("/blog", 30)]);
    expect(out).toEqual(["https://www.exemple.com/", "https://exemple.com/tarifs", "https://www.exemple.com/blog"]);
  });

  it("garde l'adresse déjà inspectée (même forme acceptée par la propriété) et construit les autres sous l'adresse de base", () => {
    expect(plan([page("/", null)])).toEqual(["https://exemple.com/"]);
    expect(plan([page("/", 10)])).toEqual(["https://www.exemple.com/"]);
  });

  it("ne revérifie pas une page inspectée il y a 7 jours ou moins", () => {
    expect(plan([page("/", 7), page("/a", 1)])).toEqual([]);
    expect(plan([page("/", 7.01)])).toEqual(["https://www.exemple.com/"]);
  });

  it("met au plus 5 pages en file par passage", () => {
    const pages = [page("/", null), ...Array.from({ length: 9 }, (_, i) => page(`/p${i}`, null))];
    const out = plan(pages);
    expect(out).toHaveLength(MAX_INSPECTIONS_PER_PASS);
    expect(out[0]).toBe("https://exemple.com/");
  });

  it("ne dépasse jamais 21 inspections sur 7 jours glissants, manuelles comprises", () => {
    const pages = [page("/", null), page("/a", null), page("/b", null)];
    const old = (n: number, hoursAgo: number) => Array.from({ length: n }, (_, i) => job(`https://exemple.com/x${i}`, "DONE", hoursAgo, hoursAgo));
    expect(plan(pages, old(19, 48))).toHaveLength(2);
    expect(plan(pages, old(21, 48))).toEqual([]);
    expect(plan(pages, old(30, 48))).toEqual([]);
    // Les tâches de plus de 7 jours ne comptent plus.
    expect(plan(pages, old(21, 7 * 24 + 1))).toHaveLength(3);
  });

  it("ne met jamais en file une page qui a déjà une tâche en attente ou en cours", () => {
    const pages = [page("/", null), page("/a", null)];
    for (const status of ACTIVE) {
      expect(plan(pages, [job("https://www.exemple.com/", status, 1)])).toEqual(["https://exemple.com/a"]);
    }
    // Une tâche terminée ne bloque pas.
    expect(plan(pages, [job("https://exemple.com/", "DONE", 1, 1)])).toEqual(["https://exemple.com/", "https://exemple.com/a"]);
  });

  it("attend 24 heures après un échec avant de retenter la même page", () => {
    const pages = [page("/", 9)];
    expect(plan(pages, [job("https://exemple.com/", "FAILED", 30, 23)])).toEqual([]);
    expect(plan(pages, [job("https://exemple.com/", "FAILED", 30, 25)])).toEqual(["https://www.exemple.com/"]);
    // Sans date de fin, la date de création fait foi.
    expect(plan(pages, [job("https://exemple.com/", "FAILED", 2)])).toEqual([]);
  });

  it("ignore une tâche dont l'adresse est illisible ou d'un autre site", () => {
    const pages = [page("/", null)];
    expect(plan(pages, [{ url: null, status: "QUEUED", createdAt: NOW, finishedAt: null }, job("https://autre.com/", "QUEUED", 1)])).toEqual([
      "https://exemple.com/",
    ]);
  });
});

describe("inspectionBaseUrl", () => {
  it("propriété de domaine : accueil en HTTPS", () => {
    expect(inspectionBaseUrl({ domain: "Exemple.com", gscProperty: "sc-domain:exemple.com" })).toBe("https://exemple.com/");
  });

  it("propriété « préfixe d'URL » en HTTPS du même site : son origine", () => {
    expect(inspectionBaseUrl({ domain: "exemple.com", gscProperty: "https://www.exemple.com/" })).toBe("https://www.exemple.com/");
  });

  it("propriété absente, en HTTP, d'un autre site ou illisible : ignorée", () => {
    expect(inspectionBaseUrl({ domain: "exemple.com", gscProperty: null })).toBeNull();
    expect(inspectionBaseUrl({ domain: "exemple.com", gscProperty: "  " })).toBeNull();
    expect(inspectionBaseUrl({ domain: "exemple.com", gscProperty: "http://exemple.com/" })).toBeNull();
    expect(inspectionBaseUrl({ domain: "exemple.com", gscProperty: "https://autre.com/" })).toBeNull();
    expect(inspectionBaseUrl({ domain: "exemple.com", gscProperty: "pas une adresse" })).toBeNull();
  });
});

describe("nextInspectionAt", () => {
  it("7 jours après la dernière inspection", () => {
    expect(nextInspectionAt("2026-12-03T10:00:00.000Z", NOW)).toBe("2026-12-10T10:00:00.000Z");
  });

  it("dès maintenant si jamais inspectée ou si le délai est passé", () => {
    expect(nextInspectionAt(null, NOW)).toBe(NOW.toISOString());
    expect(nextInspectionAt("2026-11-01T10:00:00.000Z", NOW)).toBe(NOW.toISOString());
  });
});
