import { describe, expect, it } from "vitest";
import type { CannibalRow, DeclineRow } from "@/lib/seo/gsc-opportunities";
import {
  cannibalCsvLines,
  cannibalEmptyText,
  curveSentence,
  declineKeyword,
  declineThresholdsSentence,
  declineWindowsSentence,
  formatSignedDelta,
  lossesCsv,
  optimizeLink,
  reasonLabel,
  strikingEmptyText,
  yearAgoText,
} from "./logic";

describe("liens", () => {
  it("lien d'optimisation, désactivé sans page", () => {
    expect(optimizeLink("s", "https://x.com/a", "riz")).toBe("/seo/s/redaction/optimiser?url=https%3A%2F%2Fx.com%2Fa&motcle=riz");
    expect(optimizeLink("s", "https://x.com/a", null)).toBe("/seo/s/redaction/optimiser?url=https%3A%2F%2Fx.com%2Fa");
    expect(optimizeLink("s", null, "riz")).toBeNull();
    expect(optimizeLink("s", "  ", "riz")).toBeNull();
  });
});

describe("phrases", () => {
  it("courbe utilisée", () => {
    expect(curveSentence("site")).toContain("courbe de clics mesurée sur votre site");
    expect(curveSentence("standard")).toContain("courbe moyenne du marché");
  });
  it("états vides avec les seuils fournis", () => {
    expect(strikingEmptyText({ minPosition: 4, maxPosition: 20, minImpressions: 50, targetPosition: 3 })).toBe(
      "Aucune requête entre la 4e et la 20e position avec au moins 50 impressions sur cette période.",
    );
    expect(cannibalEmptyText()).toBe("Aucune requête n'est partagée par plusieurs pages sur cette période.");
  });
  it("seuils de déclin et fenêtres", () => {
    expect(declineThresholdsSentence()).toContain("20 clics");
    expect(declineThresholdsSentence()).toContain("30 %");
    const s = declineWindowsSentence({ current: { from: "2026-09-03", to: "2026-12-01" }, previous: { from: "2026-06-05", to: "2026-09-02" }, yearAgo: null });
    expect(s).toContain("3 sept. – 1 déc. 2026");
    expect(s).toContain("5 juin – 2 sept. 2026");
  });
});

describe("cannibalisation", () => {
  const row: CannibalRow = {
    query: "riz",
    clicks: 10,
    impressions: 200,
    position: 5,
    pages: [
      { page: "https://x.com/a", clicks: 3, impressions: 120, share: 0.6, position: 5.04 },
      { page: "https://x.com/b", clicks: 7, impressions: 80, share: 0.4, position: 8 },
    ],
    preferredPage: "https://x.com/b",
    preferredReason: "clicks",
  };
  it("libellés de raison", () => {
    expect(reasonLabel("clicks")).toBe("plus de clics");
    expect(reasonLabel("position")).toBe("mieux placée");
  });
  it("une ligne d'export par requête et par page", () => {
    const lines = cannibalCsvLines([row]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ query: "riz", page: "https://x.com/a", impressionsShare: 60, position: 5, preferred: "non", reason: "" });
    expect(lines[1]).toMatchObject({ page: "https://x.com/b", preferred: "oui", reason: "plus de clics", clicks: 7 });
  });
});

describe("déclin", () => {
  it("texte de l'année précédente", () => {
    expect(yearAgoText({ yearAgoClicks: null, yearAgoChange: null })).toBe("historique insuffisant");
    expect(yearAgoText({ yearAgoClicks: 0, yearAgoChange: null })).toBe("aucun clic l'an dernier");
    expect(yearAgoText({ yearAgoClicks: 100, yearAgoChange: -0.8 })).toContain("80");
  });
  it("écarts et pertes", () => {
    expect(formatSignedDelta(-40)).toBe("\u221240");
    expect(formatSignedDelta(12)).toBe("+12");
    expect(formatSignedDelta(0)).toBe("0");
    const losses = [
      { query: "a", clicks: 1, previousClicks: 9, delta: -8 },
      { query: "b", clicks: 0, previousClicks: 3, delta: -3 },
    ];
    expect(lossesCsv(losses)).toBe("a (\u22128) | b (\u22123)");
    expect(declineKeyword({ losses } as Pick<DeclineRow, "losses">)).toBe("a");
    expect(declineKeyword({ losses: [] })).toBeNull();
  });
});
