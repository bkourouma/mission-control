/**
 * Accès de démonstration aux rapports : un petit magasin en mémoire (rapports, rapports produits), sans réseau. Les rapports
 * et leurs historiques sont déterministes (dates tirées de `options.now`) ; les écritures restent dans l'instance.
 * Les contrôles du serveur sont imités (limites, doublons de période, résumé d'un rapport déjà envoyé) pour que les écrans
 * affichent les mêmes messages d'erreur qu'avec les vraies routes.
 */
import { ApiError } from "@/lib/api-client";
import {
  MAX_REPORTS_PER_SITE,
  REPORT_TEMPLATES,
  nextDueAt,
  periodFor,
  reportRunKey,
  reportSummaryUpdateSchema,
  reportUpdateSchema,
  resolveReportCreate,
  type ReportCreate,
  type ReportPeriod,
  type ReportUpdate,
  type SeoReportDto,
  type SeoReportRunDto,
} from "@/lib/seo/reports/types";
import { shiftDays } from "@/lib/seo/period";
import type { ReportPreview, ReportsApi, SenderAccount } from "./api-types";
import { buildDemoPreviewHtml } from "./demo-preview";

const DAY_MS = 86_400_000;

const SENDER_ACCOUNTS: SenderAccount[] = [
  { id: "demo-account-1", label: "Gmail Pro", email: "contact@exemple.fr" },
  { id: "demo-account-2", label: "SMTP Agence", email: "rapports@agence-exemple.fr" },
];

const DEMO_SUMMARY = [
  "Les clics Search Console progressent de 12 % par rapport à la période précédente.",
  "La position moyenne gagne 0,8 place, portée par les pages du blog.",
  "Trois mots-clés entrent dans le top 10 ; un seul en sort.",
  "L'audit technique ne signale aucun nouveau problème bloquant.",
  "Priorité du mois : améliorer le taux de clic des pages en positions 4 à 10.",
].join("\n");

/** Message d'erreur de validation : le premier message français du schéma. */
function firstMessage(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? "Les informations saisies sont invalides.";
}

export function createDemoReportsApi(options: { now?: Date } = {}): ReportsApi {
  const now = options.now ?? new Date();
  let counter = 0;
  const nextId = (prefix: string) => `${prefix}-${++counter}`;
  const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY_MS).toISOString();

  const reports: SeoReportDto[] = [];
  const runs: SeoReportRunDto[] = [];

  function withDue(report: Omit<SeoReportDto, "nextDueAt">): SeoReportDto {
    const due = nextDueAt(report.schedule, now);
    return { ...report, nextDueAt: due ? due.toISOString() : null };
  }

  const monthly = REPORT_TEMPLATES.monthly;
  const gsc = REPORT_TEMPLATES.gsc;
  reports.push(
    withDue({
      id: "demo-report-monthly",
      siteId: "demo",
      name: monthly.name,
      template: "monthly",
      blocks: structuredClone(monthly.blocks),
      schedule: "monthly",
      recipients: ["direction@exemple.fr", "marketing@exemple.fr"],
      senderAccountId: SENDER_ACCOUNTS[0].id,
      autoSend: true,
      periodPreset: monthly.periodPreset,
      createdAt: iso(120),
      updatedAt: iso(30),
    }),
    withDue({
      id: "demo-report-gsc",
      siteId: "demo",
      name: gsc.name,
      template: "gsc",
      blocks: structuredClone(gsc.blocks),
      schedule: "weekly",
      recipients: ["marketing@exemple.fr"],
      senderAccountId: null,
      autoSend: false,
      periodPreset: "last_week",
      createdAt: iso(45),
      updatedAt: iso(10),
    }),
  );

  /** Période d'un rapport produit il y a `monthsAgo` mois (mois civil entier). */
  function monthPeriod(monthsAgo: number): ReportPeriod {
    const at = new Date(now.getFullYear(), now.getMonth() - monthsAgo + 1, 15);
    return periodFor("last_month", at);
  }

  function seedRun(over: Partial<SeoReportRunDto> & { reportId: string; period: ReportPeriod; createdDaysAgo: number }): void {
    const { reportId, period, createdDaysAgo, ...rest } = over;
    runs.push({
      id: nextId("demo-run"),
      reportId,
      siteId: "demo",
      periodStart: period.start,
      periodEnd: period.end,
      status: "SENT",
      summary: DEMO_SUMMARY,
      summaryEditedAt: null,
      hasPdf: true,
      pdfBytes: 184_320,
      error: null,
      sentAt: iso(createdDaysAgo),
      createdAt: iso(createdDaysAgo),
      ...rest,
    });
  }

  seedRun({ reportId: "demo-report-monthly", period: monthPeriod(2), createdDaysAgo: 55 });
  seedRun({ reportId: "demo-report-monthly", period: monthPeriod(3), createdDaysAgo: 85, summaryEditedAt: iso(84) });
  seedRun({
    reportId: "demo-report-monthly",
    period: monthPeriod(4),
    createdDaysAgo: 115,
    status: "FAILED",
    summary: null,
    hasPdf: false,
    pdfBytes: null,
    sentAt: null,
    error: "L'envoi a échoué après 3 essais : le compte expéditeur a refusé la connexion.",
  });
  const lastWeek = periodFor("last_week", now);
  seedRun({
    reportId: "demo-report-gsc",
    period: { start: shiftDays(lastWeek.start, -7), end: shiftDays(lastWeek.end, -7) },
    createdDaysAgo: 8,
    status: "READY",
    sentAt: null,
  });

  const findReport = (id: string) => {
    const report = reports.find((r) => r.id === id);
    if (!report) throw new ApiError(404, "Ce rapport est introuvable.");
    return report;
  };
  const findRun = (reportId: string, runId: string) => {
    const run = runs.find((r) => r.id === runId && r.reportId === reportId);
    if (!run) throw new ApiError(404, "Ce rapport produit est introuvable.");
    return run;
  };

  return {
    demo: true,

    async listReports() {
      return [...reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => structuredClone(r));
    },

    async getReport(reportId) {
      return structuredClone(findReport(reportId));
    },

    async createReport(input: ReportCreate) {
      if (reports.length >= MAX_REPORTS_PER_SITE) throw new ApiError(409, `Ce site a déjà ${MAX_REPORTS_PER_SITE} rapports : supprimez-en un avant d'en créer un autre.`);
      const values = resolveReportCreate(input);
      const created = withDue({ id: nextId("demo-report"), siteId: "demo", ...values, createdAt: now.toISOString(), updatedAt: now.toISOString() });
      reports.push(created);
      return structuredClone(created);
    },

    async updateReport(reportId, update: ReportUpdate) {
      const report = findReport(reportId);
      const parsed = reportUpdateSchema.safeParse(update);
      if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error));
      const next = withDue({ ...report, ...parsed.data, updatedAt: now.toISOString() });
      reports.splice(reports.indexOf(report), 1, next);
      return structuredClone(next);
    },

    async deleteReport(reportId) {
      const report = findReport(reportId);
      reports.splice(reports.indexOf(report), 1);
      for (let i = runs.length - 1; i >= 0; i--) if (runs[i].reportId === reportId) runs.splice(i, 1);
    },

    async listSenderAccounts() {
      return SENDER_ACCOUNTS.map((a) => ({ ...a }));
    },

    async getPreview(reportId, period): Promise<ReportPreview> {
      const report = findReport(reportId);
      return {
        html: buildDemoPreviewHtml({
          name: report.name,
          blocks: report.blocks,
          period: period ?? periodFor(report.periodPreset, now),
        }),
      };
    },

    async listRuns(reportId) {
      findReport(reportId);
      return runs
        .filter((r) => r.reportId === reportId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => ({ ...r }));
    },

    async produceRun(reportId) {
      const report = findReport(reportId);
      const period = periodFor(report.periodPreset, now);
      const key = reportRunKey(report.id, period);
      if (runs.some((r) => reportRunKey(r.reportId, { start: r.periodStart, end: r.periodEnd }) === key)) {
        throw new ApiError(409, "Ce rapport a déjà été produit pour cette période.");
      }
      const run: SeoReportRunDto = {
        id: nextId("demo-run"),
        reportId,
        siteId: "demo",
        periodStart: period.start,
        periodEnd: period.end,
        status: "READY",
        summary: DEMO_SUMMARY,
        summaryEditedAt: null,
        hasPdf: true,
        pdfBytes: 176_128,
        error: null,
        sentAt: null,
        createdAt: now.toISOString(),
      };
      runs.push(run);
      return { ...run };
    },

    async updateRunSummary(reportId, runId, summary) {
      const run = findRun(reportId, runId);
      if (run.status === "SENT") throw new ApiError(409, "Ce rapport est déjà envoyé : son résumé ne peut plus être modifié.");
      const parsed = reportSummaryUpdateSchema.safeParse({ summary });
      if (!parsed.success) throw new ApiError(400, firstMessage(parsed.error));
      run.summary = parsed.data.summary;
      run.summaryEditedAt = now.toISOString();
      return { ...run };
    },

    async sendRun(reportId, runId) {
      const report = findReport(reportId);
      const run = findRun(reportId, runId);
      if (run.status === "SENT") throw new ApiError(409, "Ce rapport a déjà été envoyé.");
      if (report.recipients.length === 0) throw new ApiError(400, "Aucun destinataire n'est renseigné pour ce rapport.");
      if (!report.senderAccountId) throw new ApiError(400, "Choisissez un compte expéditeur dans les réglages d'envoi du rapport.");
      run.status = "SENT";
      run.error = null;
      run.sentAt = now.toISOString();
      return { ...run };
    },

    pdfHref(reportId, runId) {
      const text = `Aperçu de démonstration (${reportId}, ${runId}) : aucun PDF réel n'est produit.`;
      return `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
    },
  };
}
