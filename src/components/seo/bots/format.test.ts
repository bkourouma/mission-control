import { describe, expect, it } from "vitest";
import { adminRequest, nextStep, formatDay, groupedDaysNote, pageUrl, statusLabel, statusTone } from "./format";

describe("format de l'écran Robots", () => {
  it("classe les statuts", () => {
    expect(statusTone(200)).toBe("ok");
    expect(statusTone(301)).toBe("redirect");
    expect(statusTone(404)).toBe("client");
    expect(statusTone(503)).toBe("server");
    expect(statusLabel(404)).toBe("Page introuvable");
    expect(statusLabel(500)).toBe("Erreur du serveur");
  });
  it("formate un jour et une adresse", () => {
    expect(formatDay("2026-12-05")).toBe("05/12/2026");
    expect(formatDay(null)).toBe("—");
    expect(pageUrl("exemple.com", "/tarifs")).toBe("https://exemple.com/tarifs");
    expect(pageUrl("https://exemple.com/", "/a")).toBe("https://exemple.com/a");
    expect(pageUrl(null, "/a")).toBeNull();
  });
  it("phrase des jours regroupés : absente à 0, accordée au singulier et au pluriel", () => {
    expect(groupedDaysNote(0)).toBeNull();
    expect(groupedDaysNote(-2)).toBeNull();
    expect(groupedDaysNote(Number.NaN)).toBeNull();
    expect(groupedDaysNote(1)).toBe("Sur 1 jour de la période, les passages ont dépassé le nombre de pages suivies en détail : une page de cette liste a pu être lue ce jour-là.");
    expect(groupedDaysNote(3)).toBe("Sur 3 jours de la période, les passages ont dépassé le nombre de pages suivies en détail : une page de cette liste a pu être lue ces jours-là.");
  });
});

describe("nextStep et adminRequest", () => {
  it("priorité : pas de données, erreurs, pages ignorées, rien", () => {
    expect(nextStep({ hasData: false, errorHits: 0, missedPages: 0 })).toContain("administre");
    expect(nextStep({ hasData: true, errorHits: 2, missedPages: 3 })).toContain("erreur");
    expect(nextStep({ hasData: true, errorHits: 0, missedPages: 3 })).toContain("robots d'IA");
    expect(nextStep({ hasData: true, errorHits: 0, missedPages: 0 })).toContain("Rien d'urgent");
  });
  it("le message à l'administrateur ne contient ni commande ni variable", () => {
    const m = adminRequest("exemple.ci", "abc");
    expect(m).toContain("exemple.ci");
    expect(m).not.toMatch(/INGEST|MC_|node |\.mjs/);
  });
});
