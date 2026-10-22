import { describe, expect, it } from "vitest";
import type { SeoReport, SeoReportRun } from "@/generated/prisma/client";
import { parseRecipients, toReportDto, toRunDto } from "./dto";
import { REPORT_MONTHLY_DAY } from "./types";

const NOW = new Date(2026, 9, 22, 12, 0, 0);

function report(over: Partial<SeoReport> = {}): SeoReport {
  return {
    id: "r1",
    siteId: "s1",
    name: "Rapport mensuel",
    template: "monthly",
    blocks: JSON.stringify([{ id: "h1", type: "heading", text: "Bonjour", level: 1 }]),
    schedule: "monthly",
    recipients: JSON.stringify(["a@example.com", "b@example.com"]),
    senderAccountId: "acc1",
    autoSend: true,
    periodPreset: "last_month",
    createdAt: new Date("2026-01-01T10:00:00Z"),
    updatedAt: new Date("2026-02-01T10:00:00Z"),
    ...over,
  } as SeoReport;
}

function run(over: Partial<SeoReportRun> = {}): SeoReportRun {
  return {
    id: "u1",
    reportId: "r1",
    siteId: "s1",
    periodStart: "2026-09-01",
    periodEnd: "2026-09-30",
    status: "READY",
    summary: "Résumé",
    summaryEditedAt: null,
    pdfPath: "/srv/data/reports/s1/u1.pdf",
    pdfBytes: 1234,
    error: null,
    sentAt: null,
    dedupKey: "report:r1:2026-09-01:2026-09-30",
    createdAt: new Date("2026-10-01T07:00:00Z"),
    ...over,
  } as SeoReportRun;
}

describe("parseRecipients", () => {
  it("lit une liste valide", () => {
    expect(parseRecipients('["a@x.fr","b@x.fr"]')).toEqual(["a@x.fr", "b@x.fr"]);
  });
  it("ne lève jamais : JSON illisible, null, vide, mauvais type", () => {
    expect(parseRecipients("{pas du json")).toEqual([]);
    expect(parseRecipients(null)).toEqual([]);
    expect(parseRecipients(undefined)).toEqual([]);
    expect(parseRecipients("")).toEqual([]);
    expect(parseRecipients('{"a":1}')).toEqual([]);
    expect(parseRecipients('"texte"')).toEqual([]);
  });
  it("écarte les éléments qui ne sont pas du texte", () => {
    expect(parseRecipients('["a@x.fr",3,null,{"x":1}]')).toEqual(["a@x.fr"]);
  });
});

describe("toReportDto", () => {
  it("convertit une ligne valide", () => {
    const dto = toReportDto(report(), NOW);
    expect(dto).toMatchObject({
      id: "r1",
      siteId: "s1",
      template: "monthly",
      schedule: "monthly",
      recipients: ["a@example.com", "b@example.com"],
      senderAccountId: "acc1",
      autoSend: true,
      periodPreset: "last_month",
      createdAt: "2026-01-01T10:00:00.000Z",
      updatedAt: "2026-02-01T10:00:00.000Z",
    });
    expect(dto.blocks).toHaveLength(1);
    expect(dto.nextDueAt).toBe(new Date(2026, 10, REPORT_MONTHLY_DAY, 7, 0, 0).toISOString());
  });
  it("replie les valeurs hors liste sur des valeurs sûres", () => {
    const dto = toReportDto(report({ template: "inconnu", schedule: "hourly", periodPreset: "last_year" }), NOW);
    expect(dto.template).toBe("custom");
    expect(dto.schedule).toBe("none");
    expect(dto.periodPreset).toBe("last_month");
    expect(dto.nextDueAt).toBeNull();
  });
  it("blocs et destinataires illisibles : listes vides, sans exception", () => {
    const dto = toReportDto(report({ blocks: "pas du json", recipients: "[" }), NOW);
    expect(dto.blocks).toEqual([]);
    expect(dto.recipients).toEqual([]);
  });
  it("sans planification, pas d'échéance", () => {
    expect(toReportDto(report({ schedule: "none" }), NOW).nextDueAt).toBeNull();
  });
});

describe("toRunDto", () => {
  it("ne contient jamais le chemin du PDF", () => {
    const dto = toRunDto(run());
    expect(dto.hasPdf).toBe(true);
    expect(dto.pdfBytes).toBe(1234);
    expect(JSON.stringify(dto)).not.toMatch(/pdfPath|\/srv\/|\.pdf/);
    expect(Object.keys(dto)).not.toContain("pdfPath");
    expect(Object.keys(dto)).not.toContain("dedupKey");
  });
  it("hasPdf est faux sans chemin ou avec un chemin vide", () => {
    expect(toRunDto(run({ pdfPath: null })).hasPdf).toBe(false);
    expect(toRunDto(run({ pdfPath: "" })).hasPdf).toBe(false);
  });
  it("statut hors liste : brouillon", () => {
    expect(toRunDto(run({ status: "WHATEVER" })).status).toBe("DRAFT");
    expect(toRunDto(run({ status: "SENT" })).status).toBe("SENT");
  });
  it("dates en ISO ou null", () => {
    const dto = toRunDto(run({ status: "SENT", sentAt: new Date("2026-10-02T08:00:00Z"), summaryEditedAt: new Date("2026-10-01T09:00:00Z") }));
    expect(dto.sentAt).toBe("2026-10-02T08:00:00.000Z");
    expect(dto.summaryEditedAt).toBe("2026-10-01T09:00:00.000Z");
    expect(dto.createdAt).toBe("2026-10-01T07:00:00.000Z");
    expect(toRunDto(run()).sentAt).toBeNull();
  });
  it("tant que le rapport n'est pas envoyé, sentAt (simple réservation d'envoi) n'est jamais exposé", () => {
    expect(toRunDto(run({ status: "READY", sentAt: new Date("2026-10-02T08:00:00Z") })).sentAt).toBeNull();
    expect(toRunDto(run({ status: "FAILED", sentAt: new Date("2026-10-02T08:00:00Z") })).sentAt).toBeNull();
  });
});
