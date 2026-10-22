import { describe, expect, it } from "vitest";
import { MAX_PROBE_PAGES, buildPageErrorCandidates, classifyProbe, nextProbeState, selectProbePages } from "./probe";
import type { OpenAlertRef } from "./eval-types";
import { pageErrorKey } from "./types";

const site = { domain: "exemple.com" };
const NOW = new Date("2026-10-22T10:00:00Z");

describe("selectProbePages", () => {
  it("met l'accueil en premier, complète les adresses relatives et retire les doublons", () => {
    const pages = selectProbePages(site, ["/services", "https://www.exemple.com/services/", "https://exemple.com/", "/blog#haut", null, "  "]);
    expect(pages).toEqual(["https://exemple.com/", "https://exemple.com/services", "https://exemple.com/blog"]);
  });

  it("garde le domaine avec ou sans www et écarte les autres domaines et protocoles", () => {
    const pages = selectProbePages(site, ["https://www.exemple.com/a", "https://autre.com/b", "https://exemple.com.evil.net/c", "mailto:x@exemple.com", "ftp://exemple.com/d", "http://exemple.com/e"]);
    expect(pages).toEqual(["https://exemple.com/", "https://www.exemple.com/a", "http://exemple.com/e"]);
  });

  it("limite la liste à 20 pages, accueil compris", () => {
    const many = Array.from({ length: 50 }, (_, i) => `/p${i}`);
    const pages = selectProbePages(site, many);
    expect(pages).toHaveLength(MAX_PROBE_PAGES);
    expect(pages[0]).toBe("https://exemple.com/");
    expect(pages[19]).toBe("https://exemple.com/p18");
  });

  it("renvoie seulement l'accueil sans mot-clé", () => {
    expect(selectProbePages(site, [])).toEqual(["https://exemple.com/"]);
  });

  it("utilise l'adresse de base fournie", () => {
    expect(selectProbePages(site, ["/a"], { baseUrl: "http://exemple.com:8080" })).toEqual(["http://exemple.com:8080/", "http://exemple.com:8080/a"]);
  });
});

describe("classifyProbe", () => {
  it("classe les codes", () => {
    expect(classifyProbe(200)).toBe("ok");
    expect(classifyProbe(301)).toBe("ok");
    expect(classifyProbe(399)).toBe("ok");
    expect(classifyProbe(404)).toBe("error");
    expect(classifyProbe(503)).toBe("error");
    expect(classifyProbe(null)).toBe("network");
    expect(classifyProbe(undefined)).toBe("network");
    expect(classifyProbe(0)).toBe("network");
  });
});

describe("nextProbeState", () => {
  it("remet à zéro sur 2xx/3xx", () => {
    expect(nextProbeState({ failures: 3 }, { status: 200 })).toEqual({ failures: 0, lastStatus: 200, lastError: null });
    expect(nextProbeState({ failures: 1 }, { status: 302 }).failures).toBe(0);
  });
  it("incrémente sur 4xx/5xx", () => {
    expect(nextProbeState(null, { status: 503 }).failures).toBe(1);
    expect(nextProbeState({ failures: 1 }, { status: 404 })).toEqual({ failures: 2, lastStatus: 404, lastError: null });
  });
  it("garde l'état précédent sur une panne réseau", () => {
    expect(nextProbeState({ failures: 1 }, { status: null, error: "délai dépassé" })).toEqual({ failures: 1, lastStatus: null, lastError: "délai dépassé" });
    expect(nextProbeState({ failures: 0 }, { status: null }).failures).toBe(0);
  });
});

describe("buildPageErrorCandidates", () => {
  const home = "https://exemple.com/";
  const base = { siteId: "s1", homeUrl: home, openAlerts: [] as OpenAlertRef[], now: NOW };

  it("ne lève rien avant 2 échecs", () => {
    const r = buildPageErrorCandidates({ ...base, probes: [{ url: home, lastStatus: 503, failures: 1 }] });
    expect(r.candidates).toEqual([]);
  });

  it("lève une alerte critique pour l'accueil, avec une clé datée du jour", () => {
    const r = buildPageErrorCandidates({ ...base, probes: [{ url: home, lastStatus: 503, failures: 2 }] });
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0];
    expect(c.severity).toBe("critical");
    expect(c.dedupKey).toBe(pageErrorKey({ siteId: "s1", url: home, since: "2026-10-22" }));
    expect(c.title).toBe("Page en erreur : / (HTTP 503)");
    expect(c.detail).toMatchObject({ after: 503, unit: "HTTP", page: home });
  });

  it("alerte en gravité warning pour une autre page", () => {
    const url = "https://exemple.com/services";
    const r = buildPageErrorCandidates({ ...base, probes: [{ url, lastStatus: 404, failures: 3, previousOkStatus: 200 }] });
    expect(r.candidates[0].severity).toBe("warning");
    expect(r.candidates[0].title).toBe("Page en erreur : /services (HTTP 404)");
    expect(r.candidates[0].detail.before).toBe(200);
  });

  it("le titre ne contient jamais la query string (il part sur WhatsApp)", () => {
    const url = "https://exemple.com/compte?token=abc123&session=xyz";
    const r = buildPageErrorCandidates({ ...base, probes: [{ url, lastStatus: 500, failures: 2 }] });
    expect(r.candidates[0].title).toBe("Page en erreur : /compte (HTTP 500)");
    expect(r.candidates[0].title).not.toMatch(/token|abc123|[?]/);
  });

  it("réutilise la clé de l'alerte ouverte (pas de nouvelle alerte le lendemain)", () => {
    const old = pageErrorKey({ siteId: "s1", url: home, since: "2026-10-20" });
    const open: OpenAlertRef = { dedupKey: old, kind: "page_error", subject: home, detail: { before: 200 }, ruleId: null };
    const r = buildPageErrorCandidates({ ...base, openAlerts: [open], probes: [{ url: home, lastStatus: 500, failures: 9 }] });
    expect(r.candidates[0].dedupKey).toBe(old);
    expect(r.candidates[0].detail.before).toBe(200);
  });

  it("réutilise la clé d'une alerte résolue à la main si la panne dure, pas si elle est ancienne", () => {
    const old = pageErrorKey({ siteId: "s1", url: home, since: "2026-10-20" });
    const probes = [{ url: home, lastStatus: 500, failures: 9 }];
    const fresh = buildPageErrorCandidates({ ...base, probes, manualResolved: [{ subject: home, dedupKey: old, lastSeenAt: new Date(NOW.getTime() - 40 * 60_000) }] });
    expect(fresh.candidates[0].dedupKey).toBe(old);
    const stale = buildPageErrorCandidates({ ...base, probes, manualResolved: [{ subject: home, dedupKey: old, lastSeenAt: new Date(NOW.getTime() - 24 * 3600_000) }] });
    expect(stale.candidates[0].dedupKey).not.toBe(old);
  });

  it("garde l'alerte ouverte pendant une panne réseau", () => {
    const key = pageErrorKey({ siteId: "s1", url: home, since: "2026-10-22" });
    const open: OpenAlertRef = { dedupKey: key, kind: "page_error", subject: home, detail: {}, ruleId: null };
    const r = buildPageErrorCandidates({ ...base, openAlerts: [open], probes: [{ url: home, lastStatus: null, failures: 2 }] });
    expect(r.candidates).toEqual([]);
    expect(r.keepKeys).toEqual([key]);
  });
});
