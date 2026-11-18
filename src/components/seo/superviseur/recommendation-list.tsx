import { AlertTriangle, Clock, Hand } from "lucide-react";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { MANUAL_LABEL, rowWaitLabel } from "./attente-logic";
import { ActionButtons } from "./action-buttons";
import { PriorityBadge, StatusBadge } from "./badges";
import { metaItems, truncateUrl } from "./detail-logic";
import { hasTrackingLinks, isNoChangeReason } from "./logic";
import { TrackingLinks } from "./tracking-links";
import type { RecommendationDto } from "./types";

export interface RecommendationListProps {
  items: RecommendationDto[];
  total: number;
  loading: boolean;
  error: string | null;
  busyIds: ReadonlySet<string>;
  selectedId: string | null;
  filtered: boolean;
  onSelect: (id: string) => void;
  onApply: (rec: RecommendationDto) => void;
  onDismiss: (rec: RecommendationDto) => void;
  onReopen: (rec: RecommendationDto) => void;
  onDone: (rec: RecommendationDto) => void;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  /** Raisons d'attente des recommandations approuvées (facultatif). */
  attente?: AttenteDto | null;
  /** Instant de référence des dates relatives. */
  now?: Date;
}

function RecommendationCard({ rec, props }: { rec: RecommendationDto; props: RecommendationListProps }) {
  const selected = props.selectedId === rec.id;
  const waitLabel = rowWaitLabel(rec, props.attente ?? null);
  return (
    <li
      data-selected={selected ? "true" : undefined}
      className={cn("min-w-0 space-y-2 rounded-xl border bg-card p-3 sm:p-4", selected ? "border-primary ring-1 ring-primary/40" : "border-border")}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="min-w-0 break-words text-sm font-medium text-muted-foreground">{rec.site?.name ?? rec.siteId}</span>
        <StatusBadge status={rec.status} />
        <PriorityBadge priority={rec.priority} />
      </div>
      <h3 className="text-base font-semibold leading-snug">
        <button
          type="button"
          aria-current={selected ? "true" : undefined}
          onClick={() => props.onSelect(rec.id)}
          className="min-h-8 w-full rounded-md text-left break-words underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10"
        >
          {rec.title}
        </button>
      </h3>
      {waitLabel &&
        (waitLabel === MANUAL_LABEL ? (
          <p className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium">
            <Hand className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 break-words">{waitLabel}</span>
          </p>
        ) : (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{waitLabel}</span>
          </p>
        ))}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        {metaItems(rec, props.now).map((item, i) => (
          <span key={i} className="inline-flex items-center gap-x-2">
            {i > 0 && <span aria-hidden>·</span>}
            {item}
          </span>
        ))}
      </p>
      {rec.pageUrl && (
        <p className="min-w-0 truncate text-xs text-muted-foreground" title={rec.pageUrl}>
          Page : {truncateUrl(rec.pageUrl)}
        </p>
      )}
      {rec.lastError &&
        (isNoChangeReason(rec) ? (
          <p className="break-words text-sm text-muted-foreground">
            <span className="font-medium">Motif de Claude :</span> {rec.lastError}
          </p>
        ) : (
          <p className="break-words text-sm text-destructive">Dernière erreur : {rec.lastError}</p>
        ))}
      {rec.status === "DISMISSED" && rec.dismissReason?.trim() && (
        <p className="line-clamp-2 break-words text-xs text-muted-foreground" title={rec.dismissReason}>
          Motif : {rec.dismissReason}
        </p>
      )}
      {(hasTrackingLinks(rec) || rec.integrationBranch) && <TrackingLinks rec={rec} />}
      <ActionButtons rec={rec} busy={props.busyIds.has(rec.id)} onApply={props.onApply} onDismiss={props.onDismiss} onReopen={props.onReopen} onDone={props.onDone} />
    </li>
  );
}

function ErrorBlock({ message, onRetry, banner }: { message: string; onRetry: () => void; banner: boolean }) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-4 py-4",
        banner ? "sm:flex-row sm:items-center sm:justify-between" : "items-center px-6 py-10 text-center",
      )}
    >
      <p className={cn("flex min-w-0 gap-2 break-words text-sm", banner ? "items-start" : "flex-col items-center")}>
        <AlertTriangle className="size-5 shrink-0 text-urgent" aria-hidden />
        <span>{message}</span>
      </p>
      <Button type="button" variant="outline" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}

/** Liste des recommandations en cartes empilées (utilisable sur téléphone), avec ses états de chargement, d'erreur et de liste vide. */
export function RecommendationList(props: RecommendationListProps) {
  const { items, total, loading, error, filtered } = props;

  if (items.length === 0 && loading) {
    return (
      <div aria-busy="true" aria-label="Chargement des recommandations" className="space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-28 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  if (items.length === 0 && error) return <ErrorBlock message={error} onRetry={props.onRetry} banner={false} />;
  if (items.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
        {filtered
          ? "Aucune recommandation ne correspond à ces filtres."
          : "Aucune recommandation : lancez un passage avec « Tout relancer » pour rassembler celles de vos sites."}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {error && <ErrorBlock message={error} onRetry={props.onRetry} banner />}
      <ul aria-label="Recommandations" className="space-y-3">
        {items.map((rec) => (
          <RecommendationCard key={rec.id} rec={rec} props={props} />
        ))}
      </ul>
      <div className="flex flex-col items-center gap-2 pt-1">
        <p className="text-sm text-muted-foreground">
          {items.length} sur {total} affichées
        </p>
        {props.hasMore && (
          <Button type="button" variant="outline" disabled={props.loadingMore} onClick={props.onLoadMore}>
            {props.loadingMore ? "Chargement…" : "Afficher plus"}
          </Button>
        )}
      </div>
    </div>
  );
}
