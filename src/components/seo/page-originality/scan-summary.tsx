import { AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import type { PageOriginalityItem, PageOriginalityScan } from "@/lib/seo/page-originality/types";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { cn } from "@/lib/utils";
import { formatDateTime, itemLevel, LEVEL_LABELS, ORIGIN_LABELS, scanDuration, scanStatusMessage, STATUS_LABELS, summarySentence } from "./logic";

const STATUS_CLASSES: Record<PageOriginalityScan["status"], string> = {
  RUNNING: "border-border bg-muted text-foreground",
  DONE: "border-ok/40 bg-ok/10 text-ok",
  FAILED: "border-destructive/40 bg-destructive/10 text-destructive",
  CANCELED: "border-warning/40 bg-warning/10 text-warning",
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

export function figures(items: readonly PageOriginalityItem[]) {
  const count = (level: "low" | "watch" | "good") => items.filter((i) => !i.readError && itemLevel(i) === level).length;
  return [
    { label: LEVEL_LABELS.low, value: count("low"), Icon: AlertTriangle, tone: "text-destructive" },
    { label: LEVEL_LABELS.watch, value: count("watch"), Icon: Info, tone: "text-warning" },
    { label: LEVEL_LABELS.good, value: count("good"), Icon: CheckCircle2, tone: "text-success" },
    { label: "Illisibles", value: items.filter((i) => i.readError).length, Icon: Info, tone: "text-muted-foreground" },
  ];
}

/** Ce qu'il convient de faire ensuite, en une phrase. */
export function advice(items: readonly PageOriginalityItem[]): string {
  const [low, watch] = figures(items);
  if (low.value > 0) return "À faire en premier : réécrire ou regrouper les pages « Trop repris », détaillées ci-dessous.";
  if (watch.value > 0) return "Rien d'urgent. Quand vous avez le temps, différenciez les pages « À surveiller ».";
  return "Aucune action nécessaire sur les pages lues.";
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
      {scan.status === "DONE" && <p className="text-sm font-medium">{summarySentence(items)}</p>}

      {items.length > 0 && (
        <>
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {figures(items).map((f) => (
              <div key={f.label} className="rounded-lg bg-surface-sunken p-3">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <f.Icon className={cn("size-3.5", f.tone)} aria-hidden /> {f.label}
                </dt>
                <dd className="type-metric tabular-nums">{f.value}</dd>
              </div>
            ))}
          </dl>
          {scan.status === "DONE" && <p className="text-sm text-muted-foreground">{advice(items)}</p>}
        </>
      )}

      <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <div className="flex gap-1">
          <dt>Pages prévues :</dt>
          <dd className="font-medium tabular-nums text-foreground">{scan.pagesPlanned}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Pages lues :</dt>
          <dd className="font-medium tabular-nums text-foreground">{scan.pagesRead}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Pages notées :</dt>
          <dd className="font-medium tabular-nums text-foreground">{scan.pagesScored}</dd>
        </div>
        <div className="flex items-center gap-1">
          <dt className="flex items-center gap-1">
            Origine des pages
            <InfoTip label="origine des pages" text="D'où vient la liste des pages analysées : le dernier audit du site ou, à défaut, son sitemap (le plan du site publié pour les moteurs de recherche)." />
          </dt>
          <dd className="font-medium text-foreground">{ORIGIN_LABELS[scan.origin]}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        {scan.finishedAt ? `Terminée le ${formatDateTime(scan.finishedAt)}${duration ? ` (durée : ${duration})` : ""}` : "Pas encore terminée"}
      </p>
      {message && (
        <p role="alert" className={cn("rounded-md border p-3 text-sm", scan.status === "FAILED" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-border bg-muted/40")}>
          {message}
        </p>
      )}
    </section>
  );
}
