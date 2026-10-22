import { describe, expect, it } from "vitest";
import { AUDIT_INTERRUPTED_PREFIX, isAuditDue, localParts, mostRecentTarget, startOfLocalDay, type RecentAudit } from "./schedule";
import { auditStartOffsetMinutes } from "./types-settings";

/** Identifiant de site dont le décalage vérifie le prédicat (le hachage est déterministe). */
function siteWhere(pred: (offset: number) => boolean): string {
  for (let i = 0; i < 10_000; i++) {
    const id = `site-${i}`;
    if (pred(auditStartOffsetMinutes(id))) return id;
  }
  throw new Error("aucun identifiant trouvé");
}

const ZERO = siteWhere((o) => o === 0);
const LATE = siteWhere((o) => o >= 50);
const MID = siteWhere((o) => o >= 20 && o <= 40);
const off = (id: string) => auditStartOffsetMinutes(id) * 60_000;
const utc = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, m - 1, d, h, mi));

const daily = { frequency: "DAILY" as const, hour: 2, minute: 0, weekday: 1 };
const audit = (p: Partial<RecentAudit> & { queuedAt: Date }): RecentAudit => ({ trigger: "SCHEDULED", status: "SUCCESS", error: null, ...p });

describe("localParts et startOfLocalDay", () => {
  it("lit les composantes en UTC (Africa/Abidjan)", () => {
    expect(localParts(utc(2026, 10, 21, 15, 30))).toEqual({ year: 2026, month: 10, day: 21, hour: 15, minute: 30, weekday: 3 }); // mercredi
    expect(localParts(utc(2026, 10, 25, 23, 59)).weekday).toBe(7); // dimanche
    expect(localParts(utc(2026, 10, 19, 0, 0)).weekday).toBe(1); // lundi
  });

  it("tient compte d'un autre fuseau (Paris, New York)", () => {
    expect(localParts(utc(2026, 10, 21, 22, 30), "Europe/Paris")).toMatchObject({ day: 22, hour: 0, minute: 30 });
    expect(localParts(utc(2026, 10, 21, 3, 0), "America/New_York")).toMatchObject({ day: 20, hour: 23 });
  });

  it("donne minuit local", () => {
    expect(startOfLocalDay(utc(2026, 10, 21, 15, 30)).toISOString()).toBe("2026-10-21T00:00:00.000Z");
    expect(startOfLocalDay(utc(2026, 10, 21, 15, 30), "Europe/Paris").toISOString()).toBe("2026-10-20T22:00:00.000Z");
    expect(startOfLocalDay(utc(2026, 10, 21, 15, 30), "America/New_York").toISOString()).toBe("2026-10-21T04:00:00.000Z");
  });

  it("suit un changement d'heure (Paris, passage à l'heure d'hiver le 25 octobre 2026)", () => {
    expect(startOfLocalDay(utc(2026, 10, 25, 12, 0), "Europe/Paris").toISOString()).toBe("2026-10-24T22:00:00.000Z");
    expect(startOfLocalDay(utc(2026, 10, 26, 12, 0), "Europe/Paris").toISOString()).toBe("2026-10-25T23:00:00.000Z");
  });
});

describe("mostRecentTarget", () => {
  it("quotidien : aujourd'hui si l'heure est passée, hier sinon", () => {
    expect(mostRecentTarget({ ...daily, siteId: ZERO }, utc(2026, 10, 21, 15, 0))?.toISOString()).toBe("2026-10-21T02:00:00.000Z");
    expect(mostRecentTarget({ ...daily, siteId: ZERO }, utc(2026, 10, 21, 1, 59))?.toISOString()).toBe("2026-10-20T02:00:00.000Z");
    expect(mostRecentTarget({ ...daily, siteId: ZERO }, utc(2026, 10, 21, 2, 0))?.toISOString()).toBe("2026-10-21T02:00:00.000Z");
  });

  it("applique les minutes choisies", () => {
    expect(mostRecentTarget({ ...daily, minute: 45, siteId: ZERO }, utc(2026, 10, 21, 2, 44))?.toISOString()).toBe("2026-10-20T02:45:00.000Z");
    expect(mostRecentTarget({ ...daily, minute: 45, siteId: ZERO }, utc(2026, 10, 21, 2, 45))?.toISOString()).toBe("2026-10-21T02:45:00.000Z");
  });

  it("ajoute le décalage du site", () => {
    const t = mostRecentTarget({ ...daily, siteId: MID }, utc(2026, 10, 21, 15, 0));
    expect(t?.getTime()).toBe(utc(2026, 10, 21, 2, 0).getTime() + off(MID));
    // avant le décalage : la cible est celle de la veille
    const avant = new Date(utc(2026, 10, 21, 2, 0).getTime() + off(MID) - 60_000);
    expect(mostRecentTarget({ ...daily, siteId: MID }, avant)?.getTime()).toBe(utc(2026, 10, 20, 2, 0).getTime() + off(MID));
  });

  it("le décalage peut franchir minuit", () => {
    const input = { frequency: "DAILY" as const, hour: 23, minute: 30, weekday: 1, siteId: LATE };
    const attendu = utc(2026, 10, 21, 23, 30).getTime() + off(LATE);
    expect(attendu).toBeGreaterThanOrEqual(utc(2026, 10, 22, 0, 20).getTime());
    expect(mostRecentTarget(input, utc(2026, 10, 22, 3, 0))?.getTime()).toBe(attendu);
    // juste avant la cible : la veille
    expect(mostRecentTarget(input, new Date(attendu - 1))?.getTime()).toBe(utc(2026, 10, 20, 23, 30).getTime() + off(LATE));
  });

  it("hebdomadaire : le dernier jour choisi (mercredi 21 octobre 2026)", () => {
    const hebdo = { frequency: "WEEKLY" as const, hour: 2, minute: 0, weekday: 1, siteId: ZERO }; // lundi
    expect(mostRecentTarget(hebdo, utc(2026, 10, 21, 15, 0))?.toISOString()).toBe("2026-10-19T02:00:00.000Z");
    expect(mostRecentTarget({ ...hebdo, weekday: 3 }, utc(2026, 10, 21, 15, 0))?.toISOString()).toBe("2026-10-21T02:00:00.000Z");
    expect(mostRecentTarget({ ...hebdo, weekday: 3 }, utc(2026, 10, 21, 1, 0))?.toISOString()).toBe("2026-10-14T02:00:00.000Z");
    expect(mostRecentTarget({ ...hebdo, weekday: 7 }, utc(2026, 10, 21, 15, 0))?.toISOString()).toBe("2026-10-18T02:00:00.000Z");
  });

  it("manuel : null", () => {
    expect(mostRecentTarget({ ...daily, frequency: "MANUAL", siteId: ZERO }, utc(2026, 10, 21, 15, 0))).toBeNull();
  });

  it("fuseaux : Paris (UTC+2 en octobre) et New York (UTC-4)", () => {
    expect(mostRecentTarget({ ...daily, siteId: ZERO }, utc(2026, 10, 21, 12, 0), "Europe/Paris")?.toISOString()).toBe("2026-10-21T00:00:00.000Z");
    expect(mostRecentTarget({ ...daily, siteId: ZERO }, utc(2026, 10, 21, 12, 0), "America/New_York")?.toISOString()).toBe("2026-10-21T06:00:00.000Z");
    expect(mostRecentTarget({ ...daily, siteId: ZERO }, utc(2026, 10, 21, 5, 0), "America/New_York")?.toISOString()).toBe("2026-10-20T06:00:00.000Z");
  });
});

describe("isAuditDue", () => {
  const base = { settings: daily, siteId: ZERO };

  it("manuel : jamais dû", () => {
    const r = isAuditDue({ ...base, settings: { ...daily, frequency: "MANUAL" }, now: utc(2026, 10, 21, 15), recentAudits: [] });
    expect(r.due).toBe(false);
    expect(r.target).toBeNull();
  });

  it("site neuf créé à 15 h dont la cible du jour est passée : dû immédiatement", () => {
    const r = isAuditDue({ ...base, now: utc(2026, 10, 21, 15), recentAudits: [] });
    expect(r.due).toBe(true);
    expect(r.target?.toISOString()).toBe("2026-10-21T02:00:00.000Z");
  });

  it("pas dû avant l'heure si l'audit de la veille a eu lieu", () => {
    const r = isAuditDue({ ...base, now: utc(2026, 10, 21, 1), recentAudits: [audit({ queuedAt: utc(2026, 10, 20, 2, 5) })] });
    expect(r.due).toBe(false);
  });

  it("dû à l'heure, puis plus dès qu'il est en file", () => {
    const now = utc(2026, 10, 21, 2, 0);
    expect(isAuditDue({ ...base, now, recentAudits: [audit({ queuedAt: utc(2026, 10, 20, 2, 5) })] }).due).toBe(true);
    expect(isAuditDue({ ...base, now, recentAudits: [audit({ queuedAt: now, status: "QUEUED" })] }).due).toBe(false);
  });

  it("respecte le décalage du site", () => {
    const avant = new Date(utc(2026, 10, 21, 2, 0).getTime() + off(MID) - 60_000);
    const apres = new Date(utc(2026, 10, 21, 2, 0).getTime() + off(MID));
    const veille = [audit({ queuedAt: utc(2026, 10, 20, 3, 0) })];
    expect(isAuditDue({ settings: daily, siteId: MID, now: avant, recentAudits: veille }).due).toBe(false);
    expect(isAuditDue({ settings: daily, siteId: MID, now: apres, recentAudits: veille }).due).toBe(true);
  });

  it("rattrapage quotidien après un arrêt du worker", () => {
    // Plus d'audit depuis avant-hier, le worker repart à 17 h : l'audit manquant part.
    const r = isAuditDue({ ...base, now: utc(2026, 10, 21, 17), recentAudits: [audit({ queuedAt: utc(2026, 10, 19, 2, 5) })] });
    expect(r.due).toBe(true);
  });

  it("hebdomadaire : dû le bon jour, rattrapage jusqu'à 2 jours, puis plus", () => {
    const settings = { frequency: "WEEKLY" as const, hour: 2, minute: 0, weekday: 1 }; // lundi 19 octobre 2026
    const input = (now: Date) => isAuditDue({ settings, siteId: ZERO, now, recentAudits: [] });
    expect(input(utc(2026, 10, 19, 1, 59)).due).toBe(false); // la cible est celle du lundi précédent, manquée depuis 7 jours
    expect(input(utc(2026, 10, 19, 2, 0)).due).toBe(true);
    expect(input(utc(2026, 10, 20, 12, 0)).due).toBe(true); // mardi
    expect(input(utc(2026, 10, 21, 2, 0)).due).toBe(true); // exactement 2 jours
    expect(input(utc(2026, 10, 21, 2, 1)).due).toBe(false);
    expect(input(utc(2026, 10, 24, 12, 0)).due).toBe(false);
  });

  it("hebdomadaire : déjà fait ce lundi, plus dû le mardi", () => {
    const settings = { frequency: "WEEKLY" as const, hour: 2, minute: 0, weekday: 1 };
    const recentAudits = [audit({ queuedAt: utc(2026, 10, 19, 2, 10) })];
    expect(isAuditDue({ settings, siteId: ZERO, now: utc(2026, 10, 20, 12), recentAudits }).due).toBe(false);
  });

  it("double audit : un SUCCESS, un RUNNING ou un MANUAL réussi du jour bloquent", () => {
    const now = utc(2026, 10, 21, 15);
    for (const a of [
      audit({ queuedAt: utc(2026, 10, 21, 2, 5), status: "SUCCESS" }),
      audit({ queuedAt: utc(2026, 10, 21, 2, 5), status: "RUNNING" }),
      audit({ queuedAt: utc(2026, 10, 21, 9), status: "SUCCESS", trigger: "MANUAL" }),
      audit({ queuedAt: utc(2026, 10, 21, 9), status: "QUEUED", trigger: "MANUAL" }),
    ]) {
      expect(isAuditDue({ ...base, now, recentAudits: [a] }).due).toBe(false);
    }
  });

  it("un audit MANUAL en échec ou annulé ne bloque pas", () => {
    const now = utc(2026, 10, 21, 15);
    expect(isAuditDue({ ...base, now, recentAudits: [audit({ queuedAt: utc(2026, 10, 21, 9), status: "FAILED", trigger: "MANUAL", error: "x" })] }).due).toBe(true);
    expect(isAuditDue({ ...base, now, recentAudits: [audit({ queuedAt: utc(2026, 10, 21, 9), status: "CANCELED", trigger: "MANUAL" })] }).due).toBe(true);
  });

  it("un audit SCHEDULED en échec ou annulé bloque", () => {
    const now = utc(2026, 10, 21, 15);
    expect(isAuditDue({ ...base, now, recentAudits: [audit({ queuedAt: utc(2026, 10, 21, 2, 5), status: "FAILED", error: "Site injoignable." })] }).due).toBe(false);
    expect(isAuditDue({ ...base, now, recentAudits: [audit({ queuedAt: utc(2026, 10, 21, 2, 5), status: "CANCELED" })] }).due).toBe(false);
  });

  it("reprise automatique après « interrompu » : une fois, pas plus", () => {
    const now = utc(2026, 10, 21, 15);
    const interrompu = (h: number) => audit({ queuedAt: utc(2026, 10, 21, h), status: "FAILED", error: `${AUDIT_INTERRUPTED_PREFIX} : aucun signe de vie.` });
    const un = isAuditDue({ ...base, now, recentAudits: [interrompu(2)] });
    expect(un.due).toBe(true);
    expect(un.reason).toContain("interrompu");
    expect(isAuditDue({ ...base, now, recentAudits: [interrompu(2), interrompu(9)] }).due).toBe(false);
    // la reprise mise en file bloque à son tour
    expect(isAuditDue({ ...base, now, recentAudits: [interrompu(2), audit({ queuedAt: utc(2026, 10, 21, 9), status: "QUEUED" })] }).due).toBe(false);
  });

  it("les audits de la veille ne bloquent pas ceux d'aujourd'hui", () => {
    const r = isAuditDue({ ...base, now: utc(2026, 10, 21, 15), recentAudits: [audit({ queuedAt: utc(2026, 10, 20, 23, 59) })] });
    expect(r.due).toBe(true);
  });

  it("fuseau non UTC : le jour local de Paris commence à 22 h UTC la veille", () => {
    const settings = { frequency: "DAILY" as const, hour: 2, minute: 0, weekday: 1 };
    // Cible du 21 à 2 h Paris = 00:00Z ; un audit mis en file à 22:30Z le 20 (0 h 30 locale le 21) appartient au jour du 21.
    const now = utc(2026, 10, 21, 12);
    const recentAudits = [audit({ queuedAt: utc(2026, 10, 20, 22, 30) })];
    expect(isAuditDue({ settings, siteId: ZERO, now, recentAudits }, "Europe/Paris").due).toBe(false);
    expect(isAuditDue({ settings, siteId: ZERO, now, recentAudits }).due).toBe(true); // en UTC, c'est la veille
    expect(isAuditDue({ settings, siteId: ZERO, now: utc(2026, 10, 21, 12), recentAudits: [] }, "America/New_York").target?.toISOString()).toBe("2026-10-21T06:00:00.000Z");
  });
});
