import { describe, expect, it } from "vitest";
import { MAX_RUN_ATTEMPTS, RETRY_DELAYS_MS, SEND_LOCK_TTL_MS, attemptsOf, dueReference, isManualRunKey, isRetryDue, lastFailureAt, manualRunKey, nextFailure } from "./run-state";
import { dueRunFor, reportRunKey } from "./types";

describe("attemptsOf", () => {
  it("vaut 0 sans erreur", () => {
    expect(attemptsOf(null)).toBe(0);
    expect(attemptsOf(undefined)).toBe(0);
    expect(attemptsOf("")).toBe(0);
  });
  it("lit le numéro d'essai ou d'échec", () => {
    expect(attemptsOf("Essai 2 sur 3 : x")).toBe(2);
    expect(attemptsOf("Échec après 3 essais : x")).toBe(3);
    expect(attemptsOf("Échec après 1 essai : x")).toBe(1);
  });
  it("ignore un message libre", () => {
    expect(attemptsOf("Essai 2 sur 3 sans séparateur")).toBe(0);
    expect(attemptsOf("Autre message")).toBe(0);
  });
});

const AT = new Date(Date.UTC(2026, 9, 22, 14, 5, 40));

describe("nextFailure", () => {
  it("premier et deuxième essais : nouvelle tentative", () => {
    const first = nextFailure(null, "SMTP refusé", AT);
    expect(first).toEqual({ status: "retry", error: "Essai 1 sur 3 (22/10/2026 14:05 UTC) : SMTP refusé", attempts: 1 });
    const second = nextFailure(first.error, "SMTP refusé", AT);
    expect(second).toEqual({ status: "retry", error: "Essai 2 sur 3 (22/10/2026 14:05 UTC) : SMTP refusé", attempts: 2 });
  });
  it("troisième essai : échec définitif", () => {
    const third = nextFailure("Essai 2 sur 3 : avant", "encore");
    expect(third).toEqual({ status: "failed", error: "Échec après 3 essais : encore", attempts: 3 });
    expect(third.attempts).toBe(MAX_RUN_ATTEMPTS);
  });
  it("après un échec déjà acté, reste en échec", () => {
    expect(nextFailure("Échec après 3 essais : a", "b").status).toBe("failed");
  });
  it("un message très long est tronqué à 300 caractères, sur une ligne", () => {
    const out = nextFailure(null, `ligne1\nligne2   ${"x".repeat(1000)}`, AT);
    const body = out.error.replace("Essai 1 sur 3 (22/10/2026 14:05 UTC) : ", "");
    expect(body.length).toBe(300);
    expect(body.endsWith("…")).toBe(true);
    expect(out.error).not.toContain("\n");
    expect(body.startsWith("ligne1 ligne2 x")).toBe(true);
  });
  it("un message de exactement 300 caractères n'est pas tronqué", () => {
    const msg = "y".repeat(300);
    expect(nextFailure(null, msg, AT).error).toBe(`Essai 1 sur 3 (22/10/2026 14:05 UTC) : ${msg}`);
  });
});

describe("clés manuelles", () => {
  const period = { start: "2026-09-01", end: "2026-09-30" };
  it("la clé manuelle est distincte de la clé planifiée et reconnue", () => {
    const manual = manualRunKey("r1", period, "abc");
    expect(manual).not.toBe(reportRunKey("r1", period));
    expect(manual.startsWith(reportRunKey("r1", period))).toBe(true);
    expect(isManualRunKey(manual)).toBe(true);
    expect(isManualRunKey(reportRunKey("r1", period))).toBe(false);
  });
  it("deux demandes manuelles ont deux clés", () => {
    expect(manualRunKey("r1", period, "a")).not.toBe(manualRunKey("r1", period, "b"));
  });
});

describe("dueReference", () => {
  it("prend la plus récente de la création et de la modification", () => {
    const a = new Date("2026-01-01T00:00:00Z");
    const b = new Date("2026-02-01T00:00:00Z");
    expect(dueReference({ createdAt: a, updatedAt: b })).toBe(b);
    expect(dueReference({ createdAt: b, updatedAt: a })).toBe(b);
    expect(dueReference({ createdAt: a, updatedAt: a })).toBe(a);
  });
  it("passer en mensuel ne déclenche pas tout de suite l'échéance passée", () => {
    const now = new Date(2026, 9, 22, 12, 0, 0); // 22 octobre 2026
    const updatedAt = new Date(2026, 9, 20, 9, 0, 0);
    const report = { id: "r1", schedule: "monthly" as const, periodPreset: "last_month" as const };
    const reference = dueReference({ createdAt: new Date(2026, 0, 1), updatedAt });
    expect(dueRunFor({ ...report, createdAt: reference }, now)).toBeNull();
    // Avec la date de création brute, l'échéance passée serait produite tout de suite.
    expect(dueRunFor({ ...report, createdAt: new Date(2026, 0, 1) }, now)).not.toBeNull();
  });
});

describe("espacement des essais", () => {
  const err1 = nextFailure(null, "panne", AT).error;
  const err2 = nextFailure(err1, "panne", AT).error;
  const at = (minutes: number) => new Date(Date.UTC(2026, 9, 22, 14, 5 + minutes)); // 14:05:00 + minutes

  it("relit la date du dernier échec, à la minute", () => {
    expect(lastFailureAt(err1)?.toISOString()).toBe("2026-10-22T14:05:00.000Z");
    expect(lastFailureAt("Essai 1 sur 3 : sans date")).toBeNull();
    expect(lastFailureAt(null)).toBeNull();
    expect(lastFailureAt("Échec après 3 essais : x")).toBeNull();
  });
  it("attend 5 minutes après le premier échec", () => {
    expect(RETRY_DELAYS_MS[0]).toBe(5 * 60_000);
    expect(isRetryDue(err1, at(4))).toBe(false);
    expect(isRetryDue(err1, at(5))).toBe(true);
  });
  it("attend 30 minutes après le deuxième échec", () => {
    expect(RETRY_DELAYS_MS[1]).toBe(30 * 60_000);
    expect(isRetryDue(err2, at(29))).toBe(false);
    expect(isRetryDue(err2, at(30))).toBe(true);
  });
  it("réessaie tout de suite sans échec enregistré, ou pour un message sans date (d'avant)", () => {
    expect(isRetryDue(null, AT)).toBe(true);
    expect(isRetryDue("", AT)).toBe(true);
    expect(isRetryDue("Essai 1 sur 3 : sans date", AT)).toBe(true);
    expect(isRetryDue("Une erreur libre", AT)).toBe(true);
  });
  it("la réservation d'un envoi dure 10 minutes", () => {
    expect(SEND_LOCK_TTL_MS).toBe(10 * 60_000);
  });
});
