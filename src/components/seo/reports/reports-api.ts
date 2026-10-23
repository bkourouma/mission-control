/**
 * Accès réel aux rapports : appels des routes d'API du site (`/api/seo/[siteId]/rapports/**`) et de la liste des comptes.
 *
 * Les écrans ne connaissent pas les enveloppes du serveur : tout est converti ici vers les types de `api-types.ts`.
 * L'aperçu est la seule route qui renvoie du HTML (et non du JSON) : elle est lue par un appel direct, avec le même
 * traitement des erreurs et de la session expirée que le client d'API.
 */
import { ApiError, api } from "@/lib/api-client";
import { hardNavigate } from "@/lib/navigate";
import type { AccountDto } from "@/lib/types";
import type { ReportCreate, ReportPeriod, ReportUpdate, SeoReportDto, SeoReportRunDto } from "@/lib/seo/reports/types";
import type { ReportPreview, ReportsApi, SenderAccount } from "./api-types";

const NETWORK_MESSAGE = "Le serveur est injoignable. Vérifiez votre connexion, puis réessayez.";

/** Aperçu HTML : erreur lue dans le JSON `{ error }` du serveur ; session expirée → retour à la connexion. */
async function fetchHtml(url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    throw new ApiError(0, NETWORK_MESSAGE);
  }
  if (res.status === 401 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    hardNavigate(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    try {
      message = ((await res.json()) as { error?: string }).error ?? message;
    } catch {
      /* réponse non JSON */
    }
    throw new ApiError(res.status, message);
  }
  return res.text();
}

export function createRemoteReportsApi(siteId: string): ReportsApi {
  const base = `/api/seo/${encodeURIComponent(siteId)}/rapports`;
  const reportUrl = (reportId: string) => `${base}/${encodeURIComponent(reportId)}`;
  const runUrl = (reportId: string, runId: string) => `${reportUrl(reportId)}/runs/${encodeURIComponent(runId)}`;

  return {
    demo: false,

    async listReports(): Promise<SeoReportDto[]> {
      const body = await api<{ reports?: { report: SeoReportDto }[] }>(base);
      return Array.isArray(body?.reports) ? body.reports.map((entry) => entry.report) : [];
    },
    async getReport(reportId) {
      return (await api<{ report: SeoReportDto }>(reportUrl(reportId))).report;
    },
    async createReport(input: ReportCreate) {
      return (await api<{ report: SeoReportDto }>(base, { method: "POST", body: input })).report;
    },
    async updateReport(reportId, update: ReportUpdate) {
      return (await api<{ report: SeoReportDto }>(reportUrl(reportId), { method: "PATCH", body: update })).report;
    },
    async deleteReport(reportId) {
      await api<unknown>(reportUrl(reportId), { method: "DELETE" });
    },
    async listSenderAccounts(): Promise<SenderAccount[]> {
      const accounts = await api<AccountDto[]>("/api/accounts");
      return (Array.isArray(accounts) ? accounts : [])
        .filter((account) => account.enabled && !account.demo && account.canSend)
        .map(({ id, label, email }) => ({ id, label, email }));
    },

    async getPreview(reportId, period?: ReportPeriod): Promise<ReportPreview> {
      const query = period ? `?${new URLSearchParams({ debut: period.start, fin: period.end }).toString()}` : "";
      return { html: await fetchHtml(`${reportUrl(reportId)}/apercu${query}`) };
    },

    async listRuns(reportId) {
      return (await api<{ runs?: SeoReportRunDto[] }>(`${reportUrl(reportId)}/runs`)).runs ?? [];
    },
    async produceRun(reportId) {
      return (await api<{ run: SeoReportRunDto }>(`${reportUrl(reportId)}/runs`, { method: "POST" })).run;
    },
    async updateRunSummary(reportId, runId, summary) {
      return (await api<{ run: SeoReportRunDto }>(runUrl(reportId, runId), { method: "PATCH", body: { summary } })).run;
    },
    async sendRun(reportId, runId) {
      return (await api<{ run: SeoReportRunDto }>(`${runUrl(reportId, runId)}/envoi`, { method: "POST" })).run;
    },
    pdfHref(reportId, runId) {
      return `${runUrl(reportId, runId)}/pdf`;
    },
  };
}
