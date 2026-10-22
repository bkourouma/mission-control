import { describe, expect, it } from "vitest";
import { FIXTURE_RUN_QUEUED, FIXTURE_RUN_RUNNING, FIXTURE_RUN_SUCCESS } from "./fixtures-settings";
import { endToast, formatRunDate, lastFailureView, pollDecision, RUN_POLL_MS, RUN_WATCH_MAX_MS, startButtonState, truncatedNote } from "./run-panel-logic";

describe("constantes", () => {
  it("3 s d'intervalle, 2 h d'arrêt de sécurité", () => {
    expect(RUN_POLL_MS).toBe(3000);
    expect(RUN_WATCH_MAX_MS).toBe(7_200_000);
  });
});

describe("startButtonState", () => {
  it("actif et sans explication par défaut", () => {
    expect(startButtonState({ archived: false, active: false, starting: false })).toEqual({ disabled: false, label: "Lancer un audit", hint: null });
  });
  it("archivé : désactivé et expliqué", () => {
    expect(startButtonState({ archived: true, active: false, starting: false })).toMatchObject({ disabled: true, hint: "Ce site est archivé : aucun audit ne peut être lancé." });
  });
  it("audit actif : désactivé et expliqué", () => {
    const s = startButtonState({ archived: false, active: true, starting: false });
    expect(s.disabled).toBe(true);
    expect(s.hint).toMatch(/en cours/);
  });
  it("envoi en cours : désactivé, libellé « Lancement… »", () => {
    expect(startButtonState({ archived: false, active: false, starting: true })).toEqual({ disabled: true, label: "Lancement…", hint: null });
  });
  it("l'archivage prime sur le reste", () => {
    expect(startButtonState({ archived: true, active: true, starting: true }).hint).toMatch(/archivé/);
  });
});

describe("endToast et pollDecision", () => {
  it("null tant que l'audit est actif", () => {
    expect(endToast(FIXTURE_RUN_QUEUED)).toBeNull();
    expect(endToast(FIXTURE_RUN_RUNNING)).toBeNull();
    expect(pollDecision(FIXTURE_RUN_QUEUED)).toBe("continue");
    expect(pollDecision(FIXTURE_RUN_RUNNING)).toBe("continue");
  });
  it("succès, échec avec cause, annulation", () => {
    expect(endToast(FIXTURE_RUN_SUCCESS)).toEqual({ kind: "success", text: "Audit terminé" });
    expect(endToast({ ...FIXTURE_RUN_SUCCESS, status: "FAILED", error: "Le site ne répond pas." })).toEqual({
      kind: "error",
      text: "L'audit a échoué : Le site ne répond pas.",
    });
    expect(endToast({ ...FIXTURE_RUN_SUCCESS, status: "FAILED", error: null })?.text).toBe("L'audit a échoué : cause inconnue");
    expect(endToast({ ...FIXTURE_RUN_SUCCESS, status: "CANCELED" })).toEqual({ kind: "info", text: "Audit annulé" });
    for (const status of ["SUCCESS", "FAILED", "CANCELED"] as const) expect(pollDecision({ ...FIXTURE_RUN_SUCCESS, status })).toBe("stop");
  });
});

describe("formatRunDate", () => {
  it("date française en UTC", () => {
    expect(formatRunDate("2026-10-21T02:05:00.000Z")).toBe("21 octobre 2026 à 02:05");
  });
  it("null si absente ou invalide", () => {
    expect(formatRunDate(null)).toBeNull();
    expect(formatRunDate("pas une date")).toBeNull();
  });
});

describe("lastFailureView", () => {
  const echec = { ...FIXTURE_RUN_SUCCESS, status: "FAILED" as const, error: "Chromium est introuvable.", finishedAt: "2026-10-20T03:00:00.000Z" };
  it("affiche l'erreur telle quelle avec la date", () => {
    expect(lastFailureView(echec)).toEqual({ error: "Chromium est introuvable.", dateText: "20 octobre 2026 à 03:00" });
  });
  it("cause absente : texte de repli", () => {
    expect(lastFailureView({ ...echec, error: null })?.error).toBe("Cause non précisée.");
  });
  it("un audit annulé ou réussi n'est pas un échec", () => {
    expect(lastFailureView({ ...echec, status: "CANCELED" })).toBeNull();
    expect(lastFailureView(FIXTURE_RUN_SUCCESS)).toBeNull();
    expect(lastFailureView(null)).toBeNull();
  });
});

describe("truncatedNote", () => {
  it("singulier, pluriel, rien", () => {
    expect(truncatedNote(0)).toBeNull();
    expect(truncatedNote(-2)).toBeNull();
    expect(truncatedNote(Number.NaN)).toBeNull();
    expect(truncatedNote(1)).toBe("1 page a un HTML plus long que la limite lue par le robot : leur contenu est analysé en partie.");
    expect(truncatedNote(3)).toMatch(/^3 pages ont un HTML plus long/);
  });
});
