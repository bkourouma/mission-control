import { describe, expect, it } from "vitest";
import { nextOutboxState, OUTBOX_BATCH_SIZE, OUTBOX_MAX_ATTEMPTS } from "@/lib/alerts/outbox";
import { outboxAckSchema } from "@/lib/schemas";

describe("contrat de la file d'envoi : accusé (POST /api/ingest/outbox)", () => {
  it("{id, ok:true} est accepté", () => {
    expect(outboxAckSchema.parse({ id: "m1", ok: true })).toEqual({ id: "m1", ok: true });
  });
  it("{id, ok:false, error} est accepté ; l'erreur est bornée et jamais vide", () => {
    expect(outboxAckSchema.parse({ id: "m1", ok: false, error: "timeout" })).toEqual({ id: "m1", ok: false, error: "timeout" });
    const long = outboxAckSchema.parse({ id: "m1", ok: false, error: "x".repeat(5000) });
    expect(long.ok === false && long.error.length).toBe(500);
    expect(outboxAckSchema.parse({ id: "m1", ok: false })).toMatchObject({ error: "Échec non précisé." });
    expect(outboxAckSchema.parse({ id: "m1", ok: false, error: "   " })).toMatchObject({ error: "Échec non précisé." });
  });
  it("refuse un corps invalide : id manquant ou vide, ok absent ou non booléen", () => {
    for (const bad of [{}, { ok: true }, { id: "", ok: true }, { id: "m1" }, { id: "m1", ok: "oui" }, { id: 12, ok: true }, null, "m1"]) {
      expect(outboxAckSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe("nextOutboxState", () => {
  it("ok:true : traité, tentatives et erreur précédente conservées / effacées", () => {
    expect(nextOutboxState({ attempts: 0 }, { ok: true })).toEqual({ attempts: 0, handled: true, lastError: null });
    expect(nextOutboxState({ attempts: 3 }, { ok: true })).toEqual({ attempts: 3, handled: true, lastError: null });
  });
  it("ok:false : le message reste en attente, la tentative est comptée", () => {
    expect(nextOutboxState({ attempts: 0 }, { ok: false, error: "timeout" })).toEqual({ attempts: 1, handled: false, lastError: "timeout" });
    expect(nextOutboxState({ attempts: 3 }, { ok: false, error: "503" })).toEqual({ attempts: 4, handled: false, lastError: "503" });
  });
  it("abandon (handled=true + erreur) à la 5ᵉ défaillance", () => {
    expect(OUTBOX_MAX_ATTEMPTS).toBe(5);
    expect(nextOutboxState({ attempts: 4 }, { ok: false, error: "refusé" })).toEqual({ attempts: 5, handled: true, lastError: "refusé" });
  });
  it("simulation : 4 échecs puis le 5ᵉ abandonne", () => {
    let state = { attempts: 0, handled: false, lastError: null as string | null };
    for (let i = 1; i <= 5; i++) {
      state = nextOutboxState(state, { ok: false, error: `essai ${i}` });
      expect(state.handled).toBe(i === 5);
    }
    expect(state).toEqual({ attempts: 5, handled: true, lastError: "essai 5" });
  });
  it("une page de GET est de 10 messages", () => {
    expect(OUTBOX_BATCH_SIZE).toBe(10);
  });
});
