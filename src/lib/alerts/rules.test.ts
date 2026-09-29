import { describe, expect, it } from "vitest";
import { cardBlockedAlert, cardOverdueAlert, composeDigest, emailAlert, inQuietHours, isValidTime, taskErrorAlert, vpsOfflineAlert } from "@/lib/alerts/rules";

const at = (h: number, m = 0) => new Date(2026, 5, 15, h, m); // 15 juin 2026, heure locale

describe("inQuietHours", () => {
  it("plage qui passe minuit (22:00 → 07:00)", () => {
    expect(inQuietHours(at(23, 30), "22:00", "07:00")).toBe(true);
    expect(inQuietHours(at(3), "22:00", "07:00")).toBe(true);
    expect(inQuietHours(at(22, 0), "22:00", "07:00")).toBe(true); // début inclus
    expect(inQuietHours(at(7, 0), "22:00", "07:00")).toBe(false); // fin exclue
    expect(inQuietHours(at(12), "22:00", "07:00")).toBe(false);
  });
  it("plage dans la même journée (13:00 → 14:30)", () => {
    expect(inQuietHours(at(13, 45), "13:00", "14:30")).toBe(true);
    expect(inQuietHours(at(14, 30), "13:00", "14:30")).toBe(false);
    expect(inQuietHours(at(9), "13:00", "14:30")).toBe(false);
  });
  it("début = fin : aucune plage", () => {
    expect(inQuietHours(at(3), "08:00", "08:00")).toBe(false);
  });
  it("valide le format HH:MM", () => {
    expect(isValidTime("07:00")).toBe(true);
    expect(isValidTime("24:00")).toBe(false);
    expect(isValidTime("7:00")).toBe(false);
  });
});

describe("rédaction des alertes", () => {
  it("email urgent : expéditeur, objet, résumé, compte et lien direct", () => {
    const a = emailAlert({ id: "e1", priority: "URGENT", from: "Awa Diallo", subject: "URGENT : devis", summary: "Le client attend.", account: "Gmail Pro", appUrl: "https://mc.exemple.com/" });
    expect(a.key).toBe("email:e1");
    expect(a.text).toContain("🔴 Email URGENT — Awa Diallo");
    expect(a.text).toContain("« URGENT : devis »");
    expect(a.text).toContain("(Gmail Pro) https://mc.exemple.com/inbox?open=e1");
  });
  it("email important (HIGH) a son propre en-tête", () => {
    expect(emailAlert({ id: "e2", priority: "HIGH", from: "x", subject: "s", summary: "", account: "a", appUrl: "http://l" }).text).toContain("🟠 Email important");
  });
  it("la clé d'une tâche bloquée change avec le motif (nouveau motif = nouvelle alerte)", () => {
    const base = { id: "c1", title: "Paiement", project: "Boutique", appUrl: "http://l", projectId: "p1" };
    expect(cardBlockedAlert({ ...base, blocker: "API" }).key).not.toBe(cardBlockedAlert({ ...base, blocker: "Contrat" }).key);
    expect(cardBlockedAlert({ ...base, blocker: "API" }).text).toContain("Motif : API");
  });
  it("tâche en retard : date au format français, clé par échéance", () => {
    const a = cardOverdueAlert({ id: "c2", title: "Livrer", project: "P", dueDay: "2026-06-10", appUrl: "http://l", projectId: "p1" });
    expect(a.text).toContain("échéance 10/06/2026");
    expect(a.key).toBe("card-overdue:c2:2026-06-10");
  });
  it("échec OpenClaw et VPS hors ligne", () => {
    expect(taskErrorAlert({ id: "t1", name: "Relances", message: "429" }).text).toBe("❌ OpenClaw — échec : Relances\n429");
    expect(vpsOfflineAlert({ heartbeatId: "h1", silentMinutes: 12 }).text).toContain("depuis 12 min");
  });
  it("tronque les textes trop longs", () => {
    const a = emailAlert({ id: "e3", priority: "URGENT", from: "x", subject: "s".repeat(300), summary: "r".repeat(500), account: "a", appUrl: "http://l" });
    expect(a.text.length).toBeLessThan(450);
  });
});

describe("composeDigest", () => {
  const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, kind: "email" as const, text: `ligne ${i}\nsuite` }));
  it("une alerte seule est envoyée telle quelle", () => {
    expect(composeDigest(mk(1), "http://l")).toBe("ligne 0\nsuite");
  });
  it("plusieurs alertes : un seul message avec un titre et une ligne chacune", () => {
    const t = composeDigest(mk(3), "https://mc.exemple.com/");
    expect(t).toContain("⚠️ 3 alertes — Mission Control");
    expect(t).toContain("• ligne 0\n• ligne 1\n• ligne 2");
    expect(t).not.toContain("suite");
    expect(t.endsWith("https://mc.exemple.com/")).toBe(true);
  });
  it("au-delà de 8 : « … et N autres »", () => {
    const t = composeDigest(mk(11), "http://l");
    expect(t).toContain("• ligne 7");
    expect(t).not.toContain("• ligne 8");
    expect(t).toContain("… et 3 autres");
  });
});
