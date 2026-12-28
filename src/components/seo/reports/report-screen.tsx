"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui/tabs";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { REPORT_SCHEDULE_LABELS, REPORT_TEMPLATE_LABELS, type SeoReportDto } from "@/lib/seo/reports/types";
import { createReportsApi } from "./api-source";
import type { ReportsApi, ReportsScreenContext } from "./api-types";
import { ReportEditor } from "./report-editor";
import type { ReportTab } from "./report-tabs";
import { ReportPreviewPanel } from "./report-preview-panel";
import { RunsHistory } from "./runs-history";
import { SendSettings } from "./send-settings";

const ITEMS: Array<TabItem<ReportTab>> = [
  { value: "contenu", label: "Contenu" },
  { value: "apercu", label: "Aperçu" },
  { value: "envoi", label: "Envoi" },
  { value: "historique", label: "Historique" },
];

/** Résultat d'une lecture, rattaché au rapport et à la tentative demandés : un résultat périmé compte comme « en chargement ». */
type Loaded = { key: string; state: "error"; message: string } | { key: string; state: "ready"; report: SeoReportDto };

/** Page d'un rapport : contenu par blocs, aperçu, réglages d'envoi et historique des rapports produits. */
export function ReportScreen({ context, reportId, api, initialTab }: { context: ReportsScreenContext; reportId: string; api?: ReportsApi; initialTab?: ReportTab }) {
  const defaultApi = useMemo(() => createReportsApi(context.siteId), [context.siteId]);
  const reports = api ?? defaultApi;
  const base = useTabIds();
  const [tab, setTab] = useState<ReportTab>(initialTab ?? "contenu");
  const [result, setResult] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${reportId}:${attempt}`;

  useEffect(() => {
    let cancelled = false;
    reports.getReport(reportId).then(
      (report) => {
        if (!cancelled) setResult({ key, state: "ready", report });
      },
      (error: unknown) => {
        if (!cancelled) setResult({ key, state: "error", message: messageEchec(error, "Le rapport n'a pas pu être chargé.") });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reports, reportId, key]);

  const onSaved = useCallback((report: SeoReportDto) => setResult({ key, state: "ready", report }), [key]);
  const loaded = result && result.key === key ? result : null;
  const listHref = `/seo/${encodeURIComponent(context.siteId)}/rapports`;

  const back = (
    <Link href={listHref} className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
      <ArrowLeft className="size-4" aria-hidden />
      Tous les rapports
    </Link>
  );

  if (!loaded) {
    return (
      <div className="min-w-0 space-y-4" role="status" aria-busy="true">
        <span className="sr-only">Chargement du rapport…</span>
        {back}
        <Skeleton className="h-10 w-2/3 rounded-lg" />
        <Skeleton className="h-12 w-full rounded-lg" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (loaded.state === "error") {
    return (
      <div className="min-w-0 space-y-4">
        {back}
        <ErrorState title="Le rapport n'a pas pu être chargé" description={loaded.message} onRetry={() => setAttempt((n) => n + 1)} />
      </div>
    );
  }

  const report = loaded.report;
  return (
    <div className="min-w-0 space-y-4">
      {back}
      {reports.demo && <DemoBanner what="Ce rapport, son aperçu et son historique sont fictifs : rien n'est enregistré, produit ni envoyé." />}
      <SectionHeader as="h2" title={report.name} description={`${REPORT_TEMPLATE_LABELS[report.template]} · ${REPORT_SCHEDULE_LABELS[report.schedule]}`} />
      <Tabs base={base} label="Sections du rapport" items={ITEMS} value={tab} onChange={setTab} />
      <div {...tabPanelProps(base, tab)} className="min-w-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {tab === "contenu" && <ReportEditor report={report} api={reports} onSaved={onSaved} />}
        {tab === "apercu" && <ReportPreviewPanel report={report} api={reports} />}
        {tab === "envoi" && <SendSettings report={report} api={reports} onSaved={onSaved} />}
        {tab === "historique" && <RunsHistory report={report} api={reports} />}
      </div>
    </div>
  );
}
