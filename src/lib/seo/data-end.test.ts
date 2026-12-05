import { describe, expect, it } from "vitest";
import { dataEndNote, periodDataEnd, resolveDataPeriod, resolveMixedSourcePeriod, shiftWindowsToDataEnd, sourceStoppedNote } from "@/lib/seo/data-end";
import { daysBetween, resolvePeriod } from "@/lib/seo/period";

const TODAY = "2026-12-05";

describe("periodDataEnd", () => {
  it("ramène la fin au dernier jour importé quand il est plus ancien", () => {
    expect(periodDataEnd("2026-12-03", "2026-12-02")).toEqual({ nominalEnd: "2026-12-03", latest: "2026-12-02", end: "2026-12-02", capped: true, cappedDays: 1 });
  });
  it("garde la fin théorique sans donnée ou avec des données à jour", () => {
    expect(periodDataEnd("2026-12-03", null)).toMatchObject({ end: "2026-12-03", capped: false, cappedDays: 0 });
    expect(periodDataEnd("2026-12-03", "2026-12-03")).toMatchObject({ end: "2026-12-03", capped: false });
    expect(periodDataEnd("2026-12-03", "2026-12-04")).toMatchObject({ end: "2026-12-03", capped: false });
  });
});

describe("resolveDataPeriod", () => {
  it("données jusqu'à J-3 : la période finit à J-3, période précédente de même longueur et adjacente", () => {
    const { period, dataEnd } = resolveDataPeriod({ key: "28d", compare: true, today: TODAY, lagDays: 2, latest: "2026-12-02" });
    expect(dataEnd.capped).toBe(true);
    expect(period.current).toEqual({ from: "2026-11-05", to: "2026-12-02" });
    expect(period.previous).toEqual({ from: "2026-10-08", to: "2026-11-04" });
    expect(period.days).toBe(28);
    expect(daysBetween(period.previous!.from, period.previous!.to)).toBe(28);
  });

  it("non-régression : données à jour, période identique à resolvePeriod", () => {
    for (const key of ["7d", "28d", "3m", "12m", "all"] as const) {
      const input = { key, compare: true, today: TODAY, lagDays: 2, earliest: "2025-08-01" };
      expect(resolveDataPeriod({ ...input, latest: "2026-12-03" }).period).toEqual(resolvePeriod(input));
      expect(resolveDataPeriod({ ...input, latest: null }).period).toEqual(resolvePeriod(input));
    }
  });

  it("données anciennes (30 jours) : la période se décale et n'est pas vide", () => {
    const { period, dataEnd } = resolveDataPeriod({ key: "7d", compare: false, today: TODAY, lagDays: 2, latest: "2026-11-03" });
    expect(period.current).toEqual({ from: "2026-10-28", to: "2026-11-03" });
    expect(dataEnd.cappedDays).toBe(30);
  });
});

describe("dataEndNote", () => {
  it("rien à dire quand la période n'est pas ramenée", () => {
    expect(dataEndNote(periodDataEnd("2026-12-03", "2026-12-03"))).toBeNull();
  });
  it("retard de publication puis données anciennes", () => {
    expect(dataEndNote(periodDataEnd("2026-12-03", "2026-12-02"))).toBe("Données jusqu'au 2 déc. 2026 : Google livre ses chiffres avec quelques jours de retard.");
    expect(dataEndNote(periodDataEnd("2026-12-03", "2026-11-03"))).toBe("Données jusqu'au 3 nov. 2026 : aucune donnée plus récente n'a été importée.");
  });
});

describe("resolveMixedSourcePeriod", () => {
  const input = { key: "28d" as const, compare: true, today: TODAY, lagDays: 2 };
  // Fin théorique : 3 déc. 2026.

  it("3 jours de décalage : période décalée, phrase de retard, pas de coupure", () => {
    const r = resolveMixedSourcePeriod({ ...input, latest: "2026-11-30" });
    expect(r.stale).toBe(false);
    expect(r.period.current.to).toBe("2026-11-30");
    expect(r.dataEnd).toMatchObject({ capped: true, cappedDays: 3 });
    expect(dataEndNote(r.dataEnd)).toBe("Données jusqu'au 30 nov. 2026 : Google livre ses chiffres avec quelques jours de retard.");
  });

  it("4 jours de décalage : fin théorique conservée, aucune phrase de retard, dernier jour gardé", () => {
    const r = resolveMixedSourcePeriod({ ...input, latest: "2026-11-29" });
    expect(r.stale).toBe(true);
    expect(r.period).toEqual(resolvePeriod(input));
    expect(r.period.current.to).toBe("2026-12-03");
    expect(r.dataEnd).toMatchObject({ capped: false, latest: "2026-11-29" });
    expect(dataEndNote(r.dataEnd)).toBeNull();
    expect(sourceStoppedNote("Search Console", r.dataEnd.latest!)).toBe("Données Search Console jusqu'au 29 nov. 2026 : aucune donnée plus récente n'a été importée.");
  });

  it("non-régression : données à jour ou absentes, identique à resolvePeriod", () => {
    for (const latest of ["2026-12-03", "2026-12-04", null]) {
      const r = resolveMixedSourcePeriod({ ...input, latest });
      expect(r.stale).toBe(false);
      expect(r.period).toEqual(resolvePeriod(input));
      expect(r.dataEnd.capped).toBe(false);
    }
  });
});

describe("shiftWindowsToDataEnd", () => {
  const current = { from: "2026-11-01", to: "2026-11-30" };
  const previous = { from: "2026-10-02", to: "2026-10-31" };

  it("non-régression : données à jour ou absentes, fenêtres identiques", () => {
    for (const latest of ["2026-11-30", "2026-12-02", null, undefined]) {
      const r = shiftWindowsToDataEnd(current, previous, latest);
      expect(r.current).toBe(current);
      expect(r.previous).toBe(previous);
      expect(r.stale).toBe(false);
      expect(r.dataEnd.capped).toBe(false);
    }
  });

  it("retard de 2 jours : les deux fenêtres reculent de 2 jours, même longueur", () => {
    const r = shiftWindowsToDataEnd(current, previous, "2026-11-28");
    expect(r.current).toEqual({ from: "2026-10-30", to: "2026-11-28" });
    expect(r.previous).toEqual({ from: "2026-09-30", to: "2026-10-29" });
    expect(r.stale).toBe(false);
    expect(r.dataEnd).toMatchObject({ capped: true, cappedDays: 2, latest: "2026-11-28" });
    expect(daysBetween(r.current.from, r.current.to)).toBe(30);
    expect(daysBetween(r.previous!.from, r.previous!.to)).toBe(30);
    expect(dataEndNote(r.dataEnd)).toBe("Données jusqu'au 28 nov. 2026 : Google livre ses chiffres avec quelques jours de retard.");
  });

  it("retard de 3 jours : encore décalé ; sans fenêtre précédente, previous reste null", () => {
    const r = shiftWindowsToDataEnd(current, null, "2026-11-27");
    expect(r.current).toEqual({ from: "2026-10-29", to: "2026-11-27" });
    expect(r.previous).toBeNull();
    expect(r.stale).toBe(false);
  });

  it("données arrêtées depuis 10 jours : fenêtres inchangées, stale, dernier jour conservé, aucune phrase de retard", () => {
    const r = shiftWindowsToDataEnd(current, previous, "2026-11-20");
    expect(r.current).toBe(current);
    expect(r.previous).toBe(previous);
    expect(r.stale).toBe(true);
    expect(r.dataEnd).toMatchObject({ capped: false, latest: "2026-11-20", end: "2026-11-30" });
    expect(dataEndNote(r.dataEnd)).toBeNull();
  });
});

describe("dataEndNote : libellé de source facultatif", () => {
  const late = periodDataEnd("2026-11-30", "2026-11-28");
  const stopped = periodDataEnd("2026-11-30", "2026-11-20");

  it("sans libellé, la phrase des écrans est inchangée", () => {
    expect(dataEndNote(late)).toBe("Données jusqu'au 28 nov. 2026 : Google livre ses chiffres avec quelques jours de retard.");
    expect(dataEndNote(late, "GA4")).toBe("Données jusqu'au 28 nov. 2026 : GA4 livre ses chiffres avec quelques jours de retard.");
  });

  it("avec libellé, la source est nommée après « Données »", () => {
    expect(dataEndNote(late, "Google", "Search Console")).toBe("Données Search Console jusqu'au 28 nov. 2026 : Google livre ses chiffres avec quelques jours de retard.");
    expect(dataEndNote(stopped, "Google", "Google Analytics 4")).toBe("Données Google Analytics 4 jusqu'au 20 nov. 2026 : aucune donnée plus récente n'a été importée.");
  });
});
