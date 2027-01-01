import { describe, expect, it } from "vitest";
import type { ReleveRun } from "@/lib/seo/rank-releve-types";
import {
  NOT_CONFIGURED_MESSAGE,
  unitCostLine,
  unitCostUsd,
  estimateLine,
  finishedRunIds,
  formatDateTimeFr,
  formatUsd,
  formatUsdCompact,
  isActive,
  keywordLastCheckedLabel,
  refusalLabel,
  relativeDays,
  runStatusLabel,
  runStatusShort,
  selectionLimitMessage,
  toggleSelection,
  weeklyStatusLabel,
} from "./releve-logic";

const N = " ";

function run(over: Partial<ReleveRun> = {}): ReleveRun {
  return {
    id: "1",
    requestedAt: "2026-11-18T13:00:00Z",
    device: "mobile",
    estimatedUsd: 0.018,
    status: "running",
    finishedAt: null,
    items: [],
    message: "",
    ...over,
  };
}
const item = (state: "running" | "done" | "failed", message: string | null = null) => ({ keywordId: "k", query: "q", state, checkedAt: null, message });
const weekly = (status: "idle" | "running" | "success" | "partial" | "failed") => ({
  status,
  weekStart: "2026-11-16",
  expected: 0,
  collected: 0,
  pending: 0,
  missing: 0,
  lastCheckedAt: null,
  failures: [],
  message: "",
});

describe("formatUsd", () => {
  it("garde jusqu'à 3 décimales et au moins 2", () => {
    expect(formatUsd(0.018)).toBe(`0,018${N}$`);
    expect(formatUsd(42.31)).toBe(`42,31${N}$`);
    expect(formatUsd(50)).toBe(`50,00${N}$`);
    expect(formatUsd(0.006)).toBe(`0,006${N}$`);
    expect(formatUsd(Number.NaN)).toBe("montant inconnu");
  });
  it("version compacte sans ,00", () => {
    expect(formatUsdCompact(50)).toBe(`50${N}$`);
    expect(formatUsdCompact(42.31)).toBe(`42,31${N}$`);
  });
});

describe("formatDateTimeFr", () => {
  it("formate en Europe/Paris", () => {
    expect(formatDateTimeFr("2026-11-18T13:32:00Z")).toBe("18 nov. à 14:32");
    expect(formatDateTimeFr("2026-07-01T10:05:00Z")).toBe("1 juil. à 12:05");
  });
  it("rend vide une date invalide", () => {
    expect(formatDateTimeFr("pas une date")).toBe("");
  });
});

describe("relativeDays", () => {
  const now = new Date("2026-11-18T12:00:00Z");
  it("compte les jours écoulés", () => {
    expect(relativeDays("2026-11-18T08:00:00Z", now)).toBe("aujourd'hui");
    expect(relativeDays("2026-11-15T08:00:00Z", now)).toBe("il y a 3 j");
    expect(relativeDays("oups", now)).toBe("");
  });
});

describe("toggleSelection", () => {
  it("ajoute, retire et respecte la limite", () => {
    expect(toggleSelection(["a"], "b", 10)).toEqual(["a", "b"]);
    expect(toggleSelection(["a", "b"], "a", 10)).toEqual(["b"]);
    expect(toggleSelection(["a", "b"], "c", 2)).toEqual(["a", "b"]);
    expect(toggleSelection(["a", "b"], "a", 2)).toEqual(["b"]);
  });
});

describe("refusalLabel", () => {
  it("traduit chaque raison", () => {
    expect(refusalLabel("cap")).toBe("plafond mensuel");
    expect(refusalLabel("already_pending")).toBe("déjà en cours");
    expect(refusalLabel("recent")).toBe("relevé il y a moins d'1 h");
    expect(refusalLabel("no_location")).toBe("pays inconnu");
    expect(refusalLabel("not_found")).toBe("mot-clé introuvable");
  });
});

describe("runStatusLabel / runStatusShort", () => {
  it("décrit chaque état", () => {
    expect(runStatusLabel(run())).toBe("en cours…");
    expect(runStatusLabel(run({ status: "success", finishedAt: "2026-11-18T13:32:00Z" }))).toBe("terminé le 18 nov. à 14:32");
    expect(runStatusLabel(run({ status: "success", finishedAt: "2026-11-18T13:32:00Z", items: [item("done", "Chute à vérifier au prochain relevé hebdomadaire ; la position de la semaine est conservée."), item("done")] }))).toBe("terminé le 18 nov. à 14:32 · Chute à vérifier au prochain relevé hebdomadaire ; la position de la semaine est conservée.");
    expect(runStatusLabel(run({ status: "failed", message: "Erreur générale", items: [item("failed", "Délai dépassé")] }))).toBe("échec : Délai dépassé");
    expect(runStatusLabel(run({ status: "failed", message: "Erreur générale" }))).toBe("échec : Erreur générale");
    expect(runStatusLabel(run({ status: "partial", items: [item("done"), item("done"), item("failed", "Refusé")] }))).toBe("partiel : 2 sur 3, échec : Refusé");
    expect(runStatusShort("partial")).toBe("partiel");
    expect(runStatusShort("running")).toBe("en cours");
  });
});

describe("weeklyStatusLabel", () => {
  it("traduit les statuts", () => {
    expect(weeklyStatusLabel("success")).toBe("à jour");
    expect(weeklyStatusLabel("running")).toBe("en cours");
    expect(weeklyStatusLabel("partial")).toBe("partiel");
    expect(weeklyStatusLabel("failed")).toBe("échec");
    expect(weeklyStatusLabel("idle")).toBe("inactif");
  });
});

describe("isActive", () => {
  it("détecte une demande ou le relevé hebdomadaire en cours", () => {
    expect(isActive(null)).toBe(false);
    expect(isActive({ runs: [], weekly: weekly("success") })).toBe(false);
    expect(isActive({ runs: [], weekly: weekly("running") })).toBe(true);
    expect(isActive({ runs: [run({ status: "success" }), run({ id: "2" })], weekly: weekly("idle") })).toBe(true);
  });
});

describe("keywordLastCheckedLabel", () => {
  const option = { lastCheckedAt: { mobile: "2026-11-18T13:32:00Z", desktop: null } };
  it("indique la date de l'appareil choisi ou « jamais relevé »", () => {
    expect(keywordLastCheckedLabel(option, "mobile")).toBe("relevé le 18 nov. à 14:32");
    expect(keywordLastCheckedLabel(option, "desktop")).toBe("jamais relevé");
  });
});

describe("finishedRunIds", () => {
  it("liste les demandes qui ne sont plus en cours", () => {
    const prev = [run({ id: "1" }), run({ id: "2" }), run({ id: "3", status: "success" })];
    const next = [run({ id: "1" }), run({ id: "2", status: "failed" }), run({ id: "3", status: "success" })];
    expect(finishedRunIds(prev, next)).toEqual(["2"]);
    expect(finishedRunIds(prev, [])).toEqual(["1", "2"]);
  });
});

describe("selectionLimitMessage / estimateLine", () => {
  it("compose les messages", () => {
    expect(selectionLimitMessage(10)).toContain("10 mots-clés au plus");
    expect(estimateLine(3, 0.018, 42.31, 50)).toBe(`3 mots-clés · coût estimé 0,018${N}$ · budget restant 42,31${N}$ sur 50${N}$`);
    expect(estimateLine(1, 0.006, 1, 50)).toContain("1 mot-clé ·");
  });
});

describe("coût unitaire toujours affiché (DataForSEO non configuré)", () => {
  it("retombe sur l'estimation partagée sans état serveur", () => {
    expect(unitCostUsd(undefined)).toBe(0.0066);
    expect(unitCostUsd(0)).toBe(0.0066);
    expect(unitCostUsd(0.006)).toBe(0.006);
  });
  it("ligne avec ou sans budget", () => {
    expect(unitCostLine(0.006)).toBe("Coût d'un relevé : 0,006 $.");
    expect(unitCostLine(0.006, 42.31)).toContain("budget restant 42,31");
  });
  it("message d'indisponibilité", () => {
    expect(NOT_CONFIGURED_MESSAGE).toBe("Le service de relevé de positions n'est pas encore relié : demandez à l'administrateur de le faire.");
  });
});
