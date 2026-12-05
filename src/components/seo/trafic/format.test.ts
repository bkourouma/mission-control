import { describe, expect, it } from "vitest";
import { ga4EndNote, gscEndNote } from "@/components/seo/trafic/format";

const period = { current: { from: "2026-11-01", to: "2026-11-30" } } as never;

describe("ga4EndNote", () => {
  it("phrase quand GA4 s'arrête avant la fin de la période", () => {
    expect(ga4EndNote({ period, lastDays: { clicks: "2026-11-30", ga4: "2026-11-28" } })).toBe(
      "Données GA4 jusqu'au 28 nov. 2026 : aucune donnée plus récente n'a été importée.",
    );
  });
  it("rien quand GA4 est à jour, sans donnée ou inconnu", () => {
    expect(ga4EndNote({ period, lastDays: { clicks: null, ga4: "2026-11-30" } })).toBeNull();
    expect(ga4EndNote({ period, lastDays: { clicks: null, ga4: null } })).toBeNull();
    expect(ga4EndNote({ period })).toBeNull();
    expect(ga4EndNote(null)).toBeNull();
  });
});

describe("gscEndNote", () => {
  it("phrase quand Search Console s'arrête avant la fin de la période, sans toucher à GA4", () => {
    const report = { period, lastDays: { clicks: "2026-11-12", ga4: "2026-11-30" } };
    expect(gscEndNote(report)).toBe("Données Search Console jusqu'au 12 nov. 2026 : aucune donnée plus récente n'a été importée.");
    expect(ga4EndNote(report)).toBeNull();
  });
  it("rien quand Search Console est à jour ou sans donnée", () => {
    expect(gscEndNote({ period, lastDays: { clicks: "2026-11-30", ga4: null } })).toBeNull();
    expect(gscEndNote({ period, lastDays: { clicks: null, ga4: null } })).toBeNull();
    expect(gscEndNote(null)).toBeNull();
  });
});
