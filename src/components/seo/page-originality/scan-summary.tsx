import { AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import type { PageOriginalityItem, PageOriginalityScan } from "@/lib/seo/page-originality/types";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { cn } from "@/lib/utils";
import { formatDateTime, ORIGIN_LABELS, scanDuration, scanStatusMessage, STATUS_LABELS, summarySentence } from "./logic";

const STATUS_CLASSES: Record<PageOriginalityScan["status"], string> = {
  RUNNING: "border-border bg-muted text-foreground",
  DONE: "border-ok/40 bg-ok/10 text-ok",
  FAILED: "border-destructive/40 bg-destructive/10 text-destructive",
  CANCELED: "border-amber-500/40 bg-amber-500/10 text-amber-500",
};

function StatusIcon({ status }: { status: PageOriginalityScan["status"] }) {
  if (status === "DONE") return <CheckCircle2 className="size-3.5" aria-hidden />;
  if (status === "RUNNING") return <Loader2 className="size-3.5 animate-spin" aria-hidden />;
  if (status === "FAILED") return <AlertTriangle className="size-3.5" aria-hidden />;
  return <Info className="size-3.5" aria-hidden />;
}

export function StatusBadge({ status }: { status: PageOriginalityScan["status"] }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium", STATUS_CLASSES[status])}>
      <StatusIcon status={status} /> {STATUS_LABELS[status]}
    </span>
  );
}

/** En-tête de résumé de l'analyse affichée : statut, origine, dates, compteurs et phrase de synthèse. */
export function ScanSummary({ scan, items }: { scan: PageOriginalityScan; items: readonly PageOriginalityItem[] }) {
  const message = scanStatusMessage(scan);
  const duration = scanDuration(scan);
  return (
    <section aria-labelledby="summary-title" className="relative min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="summary-title" className="text-base font-semibold">
          Analyse du {formatDateTime(scan.startedAt)}
        </h2>
        <StatusBadge status={scan.status} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Pages prévues</dt>
          <dd className="font-medium tabular-nums">{scan.pagesPlanned}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Pages lues</dt>
          <dd className="font-medium tabular-nums">{scan.pagesRead}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Pages notées</dt>
          <dd className="font-medium tabular-nums">{scan.pagesScored}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            Origine des pages
            <InfoTip label="origine des pages" text="D'où vient la liste des pages analysées : le dernier audit du site ou, à défaut, son sitemap (le plan du site publié pour les moteurs de recherche)." />
          </dt>
          <dd className="font-medium">{ORIGIN_LABELS[scan.origin]}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        {scan.finishedAt ? `Terminée le ${formatDateTime(scan.finishedAt)}${duration ? ` (durée : ${duration})` : ""}` : "Pas encore terminée"}
      </p>
      {scan.status === "DONE" && <p className="text-sm font-medium">{summarySentence(items)}</p>}
      {message && (
        <p role="alert" className={cn("rounded-md border p-3 text-sm", scan.status === "FAILED" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-border bg-muted/40")}>
          {message}
        </p>
      )}
    </section>
  );
}
