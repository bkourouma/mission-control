import { describe, expect, it } from "vitest";
import type { SeoReportDto } from "@/lib/seo/reports/types";
import {
  addRecipients,
  buildUpdate,
  changePeriod,
  changeSchedule,
  draftFromReport,
  isDirty,
  nextProductionText,
  removeRecipient,
  senderOptionLabel,
  sendWarnings,
  splitAddresses,
  suggestPeriod,
  validateUpdate,
  sendEffect,
} from "./send-settings-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

const report: SeoReportDto = {
  id: "r1",
  siteId: "s1",
  name: "Mensuel",
  template: "monthly",
  blocks: [],
  schedule: "monthly",
  recipients: ["a@exemple.fr"],
  senderAccountId: "acc1",
  autoSend: true,
  periodPreset: "last_month",
  nextDueAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("destinataires", () => {
  it("découpe par lignes, virgules, points-virgules et dédoublonne", () => {
    expect(splitAddresses("A@x.fr, b@x.fr\nb@X.fr;c@x.fr  ")).toEqual(["a@x.fr", "b@x.fr", "c@x.fr"]);
  });
  it("ajoute les valides, signale les invalides par adresse", () => {
    const r = addRecipients(["a@exemple.fr"], "a@exemple.fr, nouveau@exemple.fr, pas-une-adresse");
    expect(r.recipients).toEqual(["a@exemple.fr", "nouveau@exemple.fr"]);
    expect(r.added).toBe(1);
    expect(r.errors).toEqual(["« pas-une-adresse » n'est pas une adresse e-mail valide."]);
  });
  it("20 au plus", () => {
    const current = Array.from({ length: 19 }, (_, i) => `u${i}@x.fr`);
    const r = addRecipients(current, "n1@x.fr\nn2@x.fr\nn3@x.fr");
    expect(r.recipients).toHaveLength(20);
    expect(r.errors[0]).toContain("20 destinataires au plus");
    expect(r.errors[0]).toContain("2 adresses");
  });
  it("retire une adresse", () => {
    expect(removeRecipient(["a@x.fr", "b@x.fr"], "a@x.fr")).toEqual(["b@x.fr"]);
  });
});

describe("période et rythme", () => {
  it("suggère la période du rythme sauf si choisie", () => {
    expect(suggestPeriod("weekly", "last_month", false)).toBe("last_week");
    expect(suggestPeriod("weekly", "last_28_days", true)).toBe("last_28_days");
  });
  it("changer le rythme remplace la période tant qu'elle n'est pas touchée", () => {
    let d = draftFromReport(report);
    d = changeSchedule(d, "daily");
    expect(d.periodPreset).toBe("last_day");
    d = changePeriod(d, "last_28_days");
    d = changeSchedule(d, "weekly");
    expect(d.periodPreset).toBe("last_28_days");
  });
});

describe("avertissements, échéance, enregistrement", () => {
  it("avertit sans destinataire ou sans compte quand un rythme est choisi", () => {
    const d = { ...draftFromReport(report), recipients: [], senderAccountId: null };
    expect(sendWarnings(d)).toHaveLength(2);
    expect(sendWarnings({ ...d, schedule: "none" })).toEqual([]);
    expect(sendWarnings(draftFromReport(report))).toEqual([]);
  });
  it("calcule la prochaine production", () => {
    const now = new Date(2026, 9, 1, 12, 0);
    expect(norm(nextProductionText("monthly", now))).toBe("Prochaine production : vendredi 2 octobre 2026 à 07 h 00");
    expect(nextProductionText("none", now)).toContain("Aucune production planifiée");
  });
  it("détecte les changements", () => {
    const d = draftFromReport(report);
    expect(isDirty(report, d)).toBe(false);
    expect(isDirty(report, { ...d, autoSend: false })).toBe(true);
    expect(isDirty(report, { ...d, recipients: ["b@x.fr"] })).toBe(true);
  });
  it("valide avec le schéma du contrat", () => {
    const v = validateUpdate(draftFromReport(report));
    expect(v.ok && v.update).toEqual(buildUpdate(draftFromReport(report)));
    expect(validateUpdate({ ...draftFromReport(report), recipients: ["invalide"] }).ok).toBe(false);
  });
  it("libellé de compte", () => {
    expect(senderOptionLabel({ label: "Agence", email: "a@x.fr" })).toBe("Agence (a@x.fr)");
  });
});

describe("sendEffect", () => {
  const base = { schedule: "monthly" as const, recipients: ["a@exemple.fr"], senderAccountId: "acc", autoSend: true };
  const text = (over: Partial<Parameters<typeof sendEffect>[0]>) => sendEffect({ ...base, ...over }, "Contact (c@exemple.fr)").join(" ");

  it("envoi automatique complet : à qui, depuis quel compte, sans validation", () => {
    const t = text({});
    expect(t).toContain("sans autre validation");
    expect(t).toContain("a@exemple.fr");
    expect(t).toContain("Contact (c@exemple.fr)");
    expect(t).toContain("moins de 3 jours");
  });
  it("n'annonce aucun envoi sans rythme, sans envoi automatique ou sans destinataire", () => {
    expect(text({ schedule: "none" })).toContain("Aucun nouveau rapport n'est produit. Un rapport déjà en attente peut encore partir tant que l'envoi automatique est activé.");
    expect(text({ autoSend: false })).toContain("pas envoyé tout seul");
    expect(text({ recipients: [] })).toContain("rien ne partira");
  });
});
