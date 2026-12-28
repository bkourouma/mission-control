import { describe, expect, it } from "vitest";
import type { SeoReportRunDto } from "@/lib/seo/reports/types";
import {
  canOfferSend,
  formatPdfSize,
  formatRunDate,
  formatRunPeriod,
  isSummaryEditable,
  sendBlockReason,
  sentText,
  sortRuns,
  summaryCounter,
  summaryLines,
  upsertRun,
  validateSummaryText,
  readableError,
} from "./runs-logic";

const run = (id: string, createdAt: string, over: Partial<SeoReportRunDto> = {}): SeoReportRunDto => ({
  id,
  reportId: "r1",
  siteId: "s1",
  periodStart: "2026-09-01",
  periodEnd: "2026-09-30",
  status: "READY",
  summary: "a",
  summaryEditedAt: null,
  hasPdf: true,
  pdfBytes: 184_320,
  error: null,
  sentAt: null,
  createdAt,
  ...over,
});

describe("formatRunPeriod", () => {
  it("période en toutes lettres", () => {
    expect(formatRunPeriod("2026-09-01", "2026-09-30")).toBe("du 1 septembre au 30 septembre 2026");
  });
  it("année à cheval et jour unique", () => {
    expect(formatRunPeriod("2025-12-15", "2026-01-14")).toBe("du 15 décembre 2025 au 14 janvier 2026");
    expect(formatRunPeriod("2026-10-12", "2026-10-12")).toBe("le 12 octobre 2026");
  });
  it("date illisible", () => {
    expect(formatRunPeriod("x", "y")).toBe("Période inconnue");
  });
});

describe("dates et taille", () => {
  it("formulation des dates", () => {
    expect(formatRunDate("2026-10-12T08:00:00.000Z")).toBe("12 octobre 2026");
    expect(formatRunDate(null)).toBe("—");
    expect(sentText({ sentAt: "2026-10-12T08:00:00.000Z" })).toBe("Envoyé le 12 octobre 2026");
    expect(sentText({ sentAt: null })).toBeNull();
  });
  it("taille du PDF", () => {
    expect(formatPdfSize(184_320)).toBe("180 Ko");
    expect(formatPdfSize(10)).toBe("1 Ko");
    expect(formatPdfSize(1_300_000)).toBe("1,2 Mo");
    expect(formatPdfSize(null)).toBeNull();
  });
});

describe("règles", () => {
  it("résumé modifiable sauf si envoyé", () => {
    expect(isSummaryEditable("DRAFT")).toBe(true);
    expect(isSummaryEditable("READY")).toBe(true);
    expect(isSummaryEditable("FAILED")).toBe(true);
    expect(isSummaryEditable("SENT")).toBe(false);
    expect(canOfferSend("SENT")).toBe(false);
    expect(canOfferSend("FAILED")).toBe(true);
  });
  it("envoi possible et raisons du blocage", () => {
    const ok = { recipients: ["a@exemple.fr"], senderAccountId: "acc" };
    expect(sendBlockReason(ok, { status: "READY" })).toBeNull();
    expect(sendBlockReason({ ...ok, recipients: [] }, { status: "READY" })).toMatch(/destinataire/);
    expect(sendBlockReason({ ...ok, senderAccountId: null }, { status: "DRAFT" })).toMatch(/expéditeur/);
    expect(sendBlockReason(ok, { status: "SENT" })).toMatch(/déjà envoyé/);
  });
  it("validation du résumé", () => {
    expect(validateSummaryText("  ")).toMatch(/vide/);
    expect(validateSummaryText("x".repeat(2001))).toMatch(/trop long/);
    expect(validateSummaryText("x".repeat(2000))).toBeNull();
    expect(summaryCounter("abc")).toBe("3 / 2 000");
  });
});

describe("liste", () => {
  it("tri du plus récent au plus ancien, sans muter", () => {
    const list = [run("a", "2026-01-01T00:00:00Z"), run("b", "2026-03-01T00:00:00Z"), run("c", "2026-02-01T00:00:00Z")];
    expect(sortRuns(list).map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(list.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("remplace une ligne ou ajoute en tête", () => {
    const list = [run("a", "2026-01-01T00:00:00Z"), run("b", "2026-02-01T00:00:00Z")];
    const sent = run("a", "2026-01-01T00:00:00Z", { status: "SENT" });
    expect(upsertRun(list, sent).find((r) => r.id === "a")?.status).toBe("SENT");
    expect(upsertRun(list, run("n", "2026-05-01T00:00:00Z")).map((r) => r.id)).toEqual(["n", "b", "a"]);
  });
  it("lignes du résumé", () => {
    expect(summaryLines("a\r\nb\n")).toEqual(["a", "b"]);
  });
});

describe("readableError", () => {
  it("retire le nom de réglage technique sans perdre le reste du message", () => {
    const out = readableError("Essai 1 sur 3 : Chromium introuvable (variable AUDIT_CHROMIUM_PATH).");
    expect(out).toContain("Essai 1 sur 3 : Chromium introuvable");
    expect(out).not.toContain("AUDIT_CHROMIUM_PATH");
    expect(out).toContain("la personne qui installe l'application");
  });
});
