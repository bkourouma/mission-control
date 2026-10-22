import { describe, expect, it } from "vitest";
import { HISTORY_FAILING, HISTORY_OK, point } from "./fixtures-measure";
import { describeOutcome, isDurableFailure, MAX_POLL_MS, SUMMARY_POLL_MS } from "./measure-logic";

describe("isDurableFailure", () => {
  it("faux avec 2 points en erreur", () => expect(isDurableFailure(HISTORY_FAILING.slice(0, 2))).toBe(false));
  it("vrai avec 3 points en erreur", () => expect(isDurableFailure(HISTORY_FAILING)).toBe(true));
  it("faux si une erreur est interrompue par un succès", () => {
    expect(isDurableFailure([point("1", "x"), point("2"), point("3", "x")])).toBe(false);
  });
  it("seuls les derniers points comptent", () => {
    expect(isDurableFailure([point("0"), ...HISTORY_FAILING])).toBe(true);
    expect(isDurableFailure([...HISTORY_FAILING, point("4")])).toBe(false);
  });
  it("faux sans erreur ou sans historique", () => {
    expect(isDurableFailure(HISTORY_OK)).toBe(false);
    expect(isDurableFailure([])).toBe(false);
  });
  it("seuil personnalisé", () => expect(isDurableFailure(HISTORY_FAILING.slice(0, 2), 2)).toBe(true));
});

describe("describeOutcome", () => {
  it("started", () => {
    expect(describeOutcome({ kind: "started", planned: 6, alreadyMeasured: 2, forceLimit: null })).toEqual({
      tone: "success",
      text: "Mesure lancée : 6 pages en cours de mesure. 2 déjà mesurées aujourd'hui.",
    });
  });
  it("started au singulier et sans déjà mesurées", () => {
    expect(describeOutcome({ kind: "started", planned: 1, alreadyMeasured: 0, forceLimit: null }).text).toBe("Mesure lancée : 1 page en cours de mesure.");
    expect(describeOutcome({ kind: "started", planned: 3, alreadyMeasured: 1, forceLimit: null }).text).toContain("1 déjà mesurée aujourd'hui.");
  });
  it("nothing", () => {
    expect(describeOutcome({ kind: "nothing", message: "m", alreadyMeasured: 3, forceLimit: null })).toEqual({
      tone: "info",
      text: "Toutes les pages ont déjà été mesurées aujourd'hui.",
    });
  });
  it("running", () => expect(describeOutcome({ kind: "running", message: "m" })).toEqual({ tone: "info", text: "Une mesure est déjà en cours." }));
  it("limit", () => {
    expect(describeOutcome({ kind: "limit", message: "Limite atteinte." })).toEqual({ tone: "warning", text: "Limite atteinte." });
    expect(describeOutcome({ kind: "limit", message: "" }).text).toContain("10 mesures forcées");
  });
  it("error", () => {
    expect(describeOutcome({ kind: "error", message: "Oups." })).toEqual({ tone: "error", text: "Oups." });
    expect(describeOutcome({ kind: "error", message: "" }).tone).toBe("error");
  });
  it("textes distincts", () => {
    const textes = [
      describeOutcome({ kind: "started", planned: 1, alreadyMeasured: 0, forceLimit: null }).text,
      describeOutcome({ kind: "nothing", message: "", alreadyMeasured: 0, forceLimit: null }).text,
      describeOutcome({ kind: "running", message: "" }).text,
      describeOutcome({ kind: "limit", message: "" }).text,
      describeOutcome({ kind: "error", message: "" }).text,
    ];
    expect(new Set(textes).size).toBe(5);
  });
});

describe("constantes", () => {
  it("valeurs", () => {
    expect(SUMMARY_POLL_MS).toBe(5000);
    expect(MAX_POLL_MS).toBe(900_000);
  });
});
