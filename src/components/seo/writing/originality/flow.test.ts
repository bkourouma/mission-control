import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { DataForSeoNotConfiguredError, translateApiError } from "@/lib/dataforseo/errors";
import { QUOTE } from "./fixtures";
import {
  askBlockedReason, canAsk, classifyOriginalityError, initialFlow, maxCostFor, originalityFlowReducer as reduce,
  type PanelError, type RunFlowState,
} from "./flow";

const ERR: PanelError = { kind: "other", title: "Analyse impossible", message: "x", settingsAnchor: null };

describe("réducteur", () => {
  it("déroulement nominal", () => {
    let s: RunFlowState = initialFlow;
    s = reduce(s, { type: "ask" });
    expect(s).toEqual({ phase: "quoting" });
    s = reduce(s, { type: "quoted", quote: QUOTE });
    expect(s).toEqual({ phase: "confirm", quote: QUOTE, notice: undefined });
    s = reduce(s, { type: "confirm" });
    expect(s).toEqual({ phase: "running" });
    s = reduce(s, { type: "started" });
    expect(s).toEqual({ phase: "idle" });
  });
  it("conflit : retour au devis avec message, puis nouveau devis", () => {
    const s = reduce({ phase: "running" }, { type: "conflict", message: "Devis changé" });
    expect(s).toEqual({ phase: "quoting", notice: "Devis changé" });
    expect(reduce(s, { type: "quoted", quote: QUOTE })).toMatchObject({ phase: "confirm", notice: "Devis changé" });
  });
  it("échec, fermeture, nouvelle demande depuis l'erreur", () => {
    const e = reduce({ phase: "running" }, { type: "failed", error: ERR });
    expect(e).toEqual({ phase: "error", error: ERR });
    expect(reduce({ phase: "quoting" }, { type: "failed", error: ERR }).phase).toBe("error");
    expect(reduce(e, { type: "dismiss" })).toEqual({ phase: "idle" });
    expect(reduce(e, { type: "ask" })).toEqual({ phase: "quoting" });
  });
  it("annulation", () => {
    expect(reduce({ phase: "quoting" }, { type: "cancel" })).toEqual({ phase: "idle" });
    expect(reduce({ phase: "confirm", quote: QUOTE }, { type: "cancel" })).toEqual({ phase: "idle" });
  });
  it("ignore les actions hors étape (même objet)", () => {
    const states: RunFlowState[] = [
      { phase: "idle" }, { phase: "quoting" }, { phase: "confirm", quote: QUOTE }, { phase: "running" }, { phase: "error", error: ERR },
    ];
    const cases: [RunFlowState, Parameters<typeof reduce>[1]][] = [
      [states[1], { type: "ask" }], [states[2], { type: "ask" }], [states[3], { type: "ask" }],
      [states[0], { type: "quoted", quote: QUOTE }], [states[3], { type: "quoted", quote: QUOTE }],
      [states[0], { type: "confirm" }], [states[1], { type: "confirm" }], [states[3], { type: "confirm" }],
      [states[0], { type: "started" }], [states[2], { type: "started" }],
      [states[0], { type: "conflict", message: "m" }], [states[2], { type: "conflict", message: "m" }],
      [states[0], { type: "failed", error: ERR }], [states[2], { type: "failed", error: ERR }], [states[4], { type: "failed", error: ERR }],
      [states[0], { type: "cancel" }], [states[3], { type: "cancel" }], [states[4], { type: "cancel" }],
      [states[0], { type: "dismiss" }], [states[1], { type: "dismiss" }], [states[3], { type: "dismiss" }],
    ];
    for (const [state, action] of cases) expect(reduce(state, action)).toBe(state);
  });
});

describe("classifyOriginalityError", () => {
  it("402", () => {
    const e = classifyOriginalityError(new ApiError(402, "Plafond atteint ce mois-ci."));
    expect(e).toEqual({ kind: "cap_reached", title: "Plafond DataForSEO atteint", message: "Plafond atteint ce mois-ci.", settingsAnchor: "releves" });
  });
  it("503 : message par défaut ou du serveur", () => {
    const d = classifyOriginalityError(new ApiError(503, new DataForSeoNotConfiguredError().message));
    expect(d.kind).toBe("not_configured");
    expect(d.title).toBe("DataForSEO non configuré");
    expect(d.message).toBe("DataForSEO n'est pas configuré : l'analyse ne peut pas lire les pages concurrentes. Prévenez la personne qui administre le tableau de bord.");
    expect(d.settingsAnchor).toBe("releves");
    expect(classifyOriginalityError(new ApiError(503, "Identifiants absents.", "not_configured")).message).toBe("Identifiants absents.");
    // Sans code ni phrase reconnue, aucune cause n'est avancée.
    expect(classifyOriginalityError(new ApiError(503, "upstream connect error"))).toMatchObject({ kind: "other", message: "Une erreur est survenue. Réessayez dans un instant." });
  });
  it("503 sans message (intermédiaire) : panne, pas un réglage manquant", () => {
    expect(classifyOriginalityError(new ApiError(503, "Erreur 503"))).toEqual({
      kind: "other",
      title: "Analyse impossible",
      message: "Le service est momentanément indisponible. Réessayez dans quelques minutes.",
      settingsAnchor: null,
    });
  });
  it("402 pour un solde épuisé : pas le plafond de l'application", () => {
    const e = classifyOriginalityError(new ApiError(402, translateApiError(402).message));
    expect(e).toMatchObject({ kind: "other", title: "Crédit du service épuisé", settingsAnchor: null });
  });
  it("409", () => {
    const d = classifyOriginalityError(new ApiError(409, "Erreur 409"));
    expect(d).toMatchObject({ kind: "conflict", title: "Devis à relire", settingsAnchor: null });
    expect(d.message).toBe("Le devis a changé ou une analyse est déjà en cours. Relisez le devis puis confirmez à nouveau.");
    expect(classifyOriginalityError(new ApiError(409, "Le coût a augmenté.")).message).toBe("Le coût a augmenté.");
  });
  it("autres erreurs", () => {
    expect(classifyOriginalityError(new ApiError(500, "Boum"))).toEqual({ kind: "other", title: "Analyse impossible", message: "Boum", settingsAnchor: null });
    const n = classifyOriginalityError("bizarre");
    expect(n.kind).toBe("other");
    expect(n.message).not.toBe("");
  });
});

describe("maxCostFor", () => {
  it("arrondit à 6 décimales, jamais négatif", () => {
    expect(maxCostFor({ ...QUOTE, estimatedCostUsd: 0.0020004999 })).toBe(0.002);
    expect(maxCostFor({ ...QUOTE, estimatedCostUsd: 0.1234567 })).toBe(0.123457);
    expect(maxCostFor({ ...QUOTE, estimatedCostUsd: -2 })).toBe(0);
    expect(maxCostFor({ ...QUOTE, estimatedCostUsd: Number.NaN })).toBe(0);
    expect(maxCostFor({ ...QUOTE, estimatedCostUsd: 0 })).toBe(0);
  });
});

describe("canAsk et askBlockedReason", () => {
  it("canAsk", () => {
    const ok = { disabled: false, dirty: false };
    expect(canAsk({ phase: "idle" }, ok)).toBe(true);
    expect(canAsk({ phase: "error", error: ERR }, ok)).toBe(true);
    expect(canAsk({ phase: "running" }, ok)).toBe(false);
    expect(canAsk({ phase: "confirm", quote: QUOTE }, ok)).toBe(false);
    expect(canAsk({ phase: "idle" }, { disabled: true, dirty: false })).toBe(false);
    expect(canAsk({ phase: "idle" }, { disabled: false, dirty: true })).toBe(false);
  });
  it("askBlockedReason", () => {
    expect(askBlockedReason({ disabled: false, dirty: false, empty: false })).toBeNull();
    expect(askBlockedReason({ disabled: false, dirty: true, empty: true })).toContain("Enregistrez vos modifications");
    expect(askBlockedReason({ disabled: true, dirty: false, empty: true })).toBe("Une génération ou un enregistrement est en cours : patientez.");
    expect(askBlockedReason({ disabled: false, dirty: false, empty: true })).toBe("Rédigez d'abord du texte à analyser.");
  });
});
