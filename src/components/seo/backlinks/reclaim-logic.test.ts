import { describe, expect, it } from "vitest";
import { copyMessage, dataDatesText, linksSummary, pageOf, proximityLevel, proximityText, reclaimExportUrl, reclaimUrl, reclaimView, truncatedText } from "./reclaim-logic";
import { formatDay } from "./screen-logic";

describe("adresses", () => {
  it("encode l'identifiant du site", () => {
    expect(reclaimUrl("a b")).toBe("/api/seo/a%20b/backlinks/a-recuperer");
    expect(reclaimExportUrl("s1")).toBe("/api/seo/s1/backlinks/a-recuperer?format=csv");
  });
});

describe("état affiché", () => {
  it("un état par situation", () => {
    expect(reclaimView({ status: "no_snapshot", items: [] })).toBe("no_snapshot");
    expect(reclaimView({ status: "no_audit", items: [] })).toBe("no_audit");
    expect(reclaimView({ status: "ok", items: [] })).toBe("empty");
    expect(reclaimView({ status: "ok", items: [{} as never] })).toBe("list");
  });
});

describe("textes", () => {
  it("proximité en texte simple", () => {
    expect(proximityLevel(0.8)).toBe("forte");
    expect(proximityLevel(0.5)).toBe("moyenne");
    expect(proximityLevel(0.3)).toBe("faible");
    expect(proximityText({ score: 0.72, fallback: false })).toBe("72 % de proximité (forte)");
    expect(proximityText({ score: 0.1, fallback: true })).toContain("vérifiez à la main");
  });
  it("dates, liens, copie, troncature", () => {
    expect(dataDatesText({ auditDate: "2026-12-03T10:00:00.000Z", snapshotDate: "2026-12-01" }, formatDay)).toBe(
      "Données utilisées : audit du 3 décembre 2026, relevé de liens du 1 décembre 2026.",
    );
    expect(dataDatesText({ auditDate: null, snapshotDate: null }, formatDay)).toBe("");
    expect(linksSummary({ linkCount: 1, domainCount: 1 })).toBe("1 lien de 1 site");
    expect(linksSummary({ linkCount: 3, domainCount: 2 })).toBe("3 liens de 2 sites");
    expect(copyMessage("nginx", "/a", true)).toBe("Règle nginx copiée pour /a.");
    expect(copyMessage("apache", "/a", false)).toContain("La copie a échoué");
    expect(truncatedText(500, 700)).toContain("sur 700");
    expect(truncatedText(5, 5)).toBeNull();
  });
  it("pagination bornée", () => {
    const rows = Array.from({ length: 60 }, (_, i) => i);
    expect(pageOf(rows, 1).items).toHaveLength(25);
    expect(pageOf(rows, 3).items).toHaveLength(10);
    expect(pageOf(rows, 99).page).toBe(3);
    expect(pageOf(rows, Number.NaN).page).toBe(1);
  });
});
