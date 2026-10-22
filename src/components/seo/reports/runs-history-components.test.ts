import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ReportRunStatus, SeoReportDto, SeoReportRunDto } from "@/lib/seo/reports/types";
import { createDemoReportsApi } from "./reports-demo";
import { RunCard, RunsHistory } from "./runs-history";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const api = createDemoReportsApi({ now: new Date("2026-10-22T10:00:00Z") });

const report = (over: Partial<SeoReportDto> = {}): SeoReportDto => ({
  id: "r1",
  siteId: "s1",
  name: "Mensuel",
  template: "monthly",
  blocks: [],
  schedule: "monthly",
  recipients: ["direction@exemple.fr"],
  senderAccountId: "acc",
  autoSend: true,
  periodPreset: "last_month",
  nextDueAt: null,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});

const run = (status: ReportRunStatus, over: Partial<SeoReportRunDto> = {}): SeoReportRunDto => ({
  id: "run1",
  reportId: "r1",
  siteId: "s1",
  periodStart: "2026-09-01",
  periodEnd: "2026-09-30",
  status,
  summary: "Ligne 1\nLigne 2 <b>x</b>",
  summaryEditedAt: null,
  hasPdf: true,
  pdfBytes: 184_320,
  error: null,
  sentAt: status === "SENT" ? "2026-10-02T07:00:00Z" : null,
  createdAt: "2026-10-02T07:00:00Z",
  ...over,
});

const card = (r: SeoReportRunDto, rep = report()) => html(createElement(RunCard, { report: rep, run: r, api, onChange: () => {} }));

describe("RunsHistory", () => {
  it("premier rendu : chargement accessible et bouton de production", () => {
    const h = html(createElement(RunsHistory, { report: report({ id: "demo-report-monthly" }), api }));
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Produire maintenant");
  });
});

describe("RunCard", () => {
  it.each([
    ["DRAFT", "Brouillon"],
    ["READY", "Prêt"],
    ["FAILED", "Échec"],
  ] as const)("%s : libellé, PDF, envoi et résumé modifiable", (status, label) => {
    const h = card(run(status));
    expect(h).toContain(label);
    expect(h).toContain("du 1 septembre au 30 septembre 2026");
    expect(h).toContain("180 Ko");
    expect(h).toContain("Télécharger le PDF");
    expect(h).toContain("download");
    expect(h).toContain(">Envoyer<");
    expect(h).toContain("Modifier le résumé");
  });

  it("SENT : pas d'envoi, résumé figé, date d'envoi", () => {
    const h = card(run("SENT"));
    expect(h).toContain("Envoyé");
    expect(h).not.toContain(">Envoyer<");
    expect(h).not.toContain("Modifier le résumé");
    expect(h).toContain("Le résumé n&#x27;est plus modifiable : le rapport est envoyé.");
    expect(h).toContain("Envoyé le 2 octobre 2026");
  });

  it("échappe le résumé et conserve les lignes", () => {
    const h = card(run("READY"));
    expect(h).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(h).not.toContain("<b>x</b>");
    expect(h).toContain("whitespace-pre-line");
  });

  it("échec : message d'erreur en note ; sans PDF : « Pas de PDF »", () => {
    const h = card(run("FAILED", { error: "Connexion refusée.", hasPdf: false, pdfBytes: null }));
    expect(h).toContain('role="note"');
    expect(h).toContain("Connexion refusée.");
    expect(h).toContain("Pas de PDF");
    expect(h).not.toContain("Télécharger le PDF");
  });

  it("sans résumé et mention « modifié à la main »", () => {
    expect(card(run("DRAFT", { summary: null }))).toContain("Aucun résumé (l&#x27;IA n&#x27;était pas disponible).");
    expect(card(run("READY", { summaryEditedAt: "2026-10-03T00:00:00Z" }))).toContain("modifié à la main");
  });

  it("envoi désactivé avec explication sans destinataire ou sans expéditeur", () => {
    const noRecipient = card(run("READY"), report({ recipients: [] }));
    expect(noRecipient).toMatch(/<button[^>]*disabled[^>]*>Envoyer</);
    expect(noRecipient).toContain("destinataire");
    expect(card(run("READY"), report({ senderAccountId: null }))).toContain("compte expéditeur");
  });
});
