import { afterEach, describe, expect, it, vi } from "vitest";
import { buildReportEmail, deliverRun, reportLink, reportPdfFilename } from "./deliver";
vi.mock("@/lib/email/send", () => ({ sendFromAccount: vi.fn() }));
import { SUMMARY_UNAVAILABLE_NOTE } from "./summary";

const period = { start: "2026-09-01", end: "2026-09-30" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("reportPdfFilename", () => {
  it("minuscules, sans accents ni espaces", () => {
    expect(reportPdfFilename("Rapport Été Mensuel", period)).toBe("rapport-rapport-ete-mensuel-2026-09-01_2026-09-30.pdf");
  });
  it("retire les caractères dangereux et les séparateurs de chemin", () => {
    const name = reportPdfFilename('../../Évil "nom"/\:*?', period);
    expect(name).toMatch(/^rapport-[a-z0-9_-]+-2026-09-01_2026-09-30\.pdf$/);
    expect(name).not.toContain("/");
  });
  it("nom vide : un nom de repli", () => {
    expect(reportPdfFilename("   ", period)).toBe("rapport-sans-nom-2026-09-01_2026-09-30.pdf");
  });
});

describe("buildReportEmail", () => {
  const base = { reportName: "Bilan", siteName: "Mon Site", period, summary: null, summaryNote: null, link: null, filename: "rapport-bilan.pdf" };

  it("objet au format attendu", () => {
    const { subject } = buildReportEmail(base);
    expect(subject.startsWith("Rapport SEO — Bilan — Mon Site (")).toBe(true);
    expect(subject.endsWith(")")).toBe(true);
  });

  it("corps avec résumé, lien et signature", () => {
    const { text } = buildReportEmail({ ...base, summary: "Ligne 1\nLigne 2", link: "https://app.test/seo/s1/rapports/r1" });
    expect(text.startsWith("Bonjour,")).toBe(true);
    expect(text).toContain("« Bilan »");
    expect(text).toContain("Mon Site");
    expect(text).toContain("Ligne 1\nLigne 2");
    expect(text).toContain("Le rapport est joint à ce message en PDF");
    expect(text).toContain("https://app.test/seo/s1/rapports/r1");
    expect(text.trimEnd().endsWith("Mission Control")).toBe(true);
    expect(text).not.toContain("Résumé automatique");
  });

  it("sans résumé : la mention fournie, sinon la mention par défaut ; sans lien : aucune ligne de lien", () => {
    expect(buildReportEmail({ ...base, summaryNote: "Résumé automatique indisponible : test." }).text).toContain("Résumé automatique indisponible : test.");
    const fallback = buildReportEmail(base).text;
    expect(fallback).toContain(SUMMARY_UNAVAILABLE_NOTE);
    expect(fallback).not.toContain("http");
  });
});

describe("reportLink", () => {
  it("sans APP_URL : null ; avec barre finale : une seule barre", () => {
    vi.stubEnv("APP_URL", "");
    expect(reportLink("s1", "r1")).toBeNull();
    vi.stubEnv("APP_URL", "https://app.test/");
    expect(reportLink("s1", "r1")).toBe("https://app.test/seo/s1/rapports/r1");
  });
});

describe("deliverRun", () => {
  const run = { periodStart: period.start, periodEnd: period.end, summary: "Résumé" };
  const report = { id: "r1", name: "Bilan", senderAccountId: "acc1", recipients: ["a@exemple.test", "b@exemple.test"] };
  const site = { id: "s1", name: "Mon Site" };

  it("envoie à tous les destinataires avec le PDF en pièce jointe", async () => {
    const send = vi.fn().mockResolvedValue({ ok: true, simulated: false, savedToSent: false });
    await deliverRun(run, report, site, Buffer.from("%PDF-test"), { send });
    const arg = send.mock.calls[0][0];
    expect(arg.accountId).toBe("acc1");
    expect(arg.to).toEqual(["a@exemple.test", "b@exemple.test"]);
    expect(arg.attachments).toHaveLength(1);
    expect(arg.attachments[0]).toMatchObject({ filename: "rapport-bilan-2026-09-01_2026-09-30.pdf", contentType: "application/pdf" });
    expect(arg.attachments[0].content.toString()).toBe("%PDF-test");
  });

  it("échec : message français sans secret (erreur inconnue masquée)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const send = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED smtp.secret.test password=hunter2"));
    const error = await deliverRun(run, report, site, Buffer.from("x"), { send }).catch((e: Error) => e);
    expect((error as Error).message).toBe("L'e-mail n'a pas pu être envoyé.");
  });

  it("refuse sans compte ou sans destinataire", async () => {
    const send = vi.fn();
    await expect(deliverRun(run, { ...report, senderAccountId: null }, site, Buffer.from("x"), { send })).rejects.toThrow();
    await expect(deliverRun(run, { ...report, recipients: [] }, site, Buffer.from("x"), { send })).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
