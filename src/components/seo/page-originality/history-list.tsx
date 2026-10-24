import { Button } from "@/components/ui/button";
import type { PageOriginalityScan } from "@/lib/seo/page-originality/types";
import { formatDateTime, ORIGIN_LABELS, progressText } from "./logic";
import { StatusBadge } from "./scan-summary";

/** Historique court des analyses (5 au plus) ; « Voir » charge l'analyse choisie. */
export function HistoryList({
  history,
  currentId,
  loadingId,
  onView,
}: {
  history: readonly PageOriginalityScan[];
  currentId: string | null;
  loadingId: string | null;
  onView: (scanId: string) => void;
}) {
  if (history.length === 0) return null;
  return (
    <section aria-labelledby="history-title" className="min-w-0 space-y-2">
      <h2 id="history-title" className="text-base font-semibold">
        Analyses récentes
      </h2>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {history.map((scan) => {
          const current = scan.id === currentId;
          return (
            <li key={scan.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3">
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {formatDateTime(scan.startedAt)} <StatusBadge status={scan.status} />
                </p>
                <p className="text-xs text-muted-foreground">
                  {progressText(scan)}
                  {" · "}pages issues du {ORIGIN_LABELS[scan.origin]}
                </p>
              </div>
              {current ? (
                <span className="text-xs text-muted-foreground">Affichée</span>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingId !== null}
                  aria-label={`Voir l'analyse du ${formatDateTime(scan.startedAt)}`}
                  onClick={() => onView(scan.id)}
                  className="min-h-11 min-w-16"
                >
                  {loadingId === scan.id ? "Chargement…" : "Voir"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
