import { Clock, Hand, Inbox } from "lucide-react";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { MANUAL_LABEL, rowWaitLabel } from "./attente-logic";
import { ActionButtons } from "./action-buttons";
import { PriorityBadge, StatusBadge } from "./badges";
import { decisionBrief, metaItems, truncateUrl } from "./detail-logic";
import { hasTrackingLinks, isNoChangeReason, rowActions } from "./logic";
import { TrackingLinks } from "./tracking-links";
import type { RecommendationDto } from "./types";
import { messageLisible, texteSansReglage } from "./messages-lisibles";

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
  /** Efface les filtres depuis la liste vide (facultatif). */
  onReset?: () => void;
  /** Instant de référence des dates relatives. */
  now?: Date;
}

function Rubric({ title, children, clamp = false }: { title: string; children: string; clamp?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="type-caption font-semibold text-muted-foreground">{title}</dt>
      <dd className={cn("type-body break-words", clamp && "line-clamp-3")}>{children}</dd>
    </div>
  );
}

function RecommendationCard({ rec, props }: { rec: RecommendationDto; props: RecommendationListProps }) {
  const selected = props.selectedId === rec.id;
  const waitLabel = rowWaitLabel(rec, props.attente ?? null);
  const brief = rowActions(rec).apply ? decisionBrief(rec.kind) : null;
  const detail = rec.detail.trim();
  const rationale = rec.rationale.trim();
  return (
    <li
      data-selected={selected ? "true" : undefined}
      className={cn("min-w-0 space-y-3 rounded-xl border bg-card p-4 shadow-xs sm:p-5", selected ? "border-primary ring-1 ring-primary/40" : "border-border")}
    >
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="type-caption min-w-0 break-words font-medium text-muted-foreground">{rec.site?.name ?? rec.siteId}</span>
          <StatusBadge status={rec.status} />
          <PriorityBadge priority={rec.priority} />
        </div>
        <h3 className="type-card-title">
          <Button
            type="button"
            variant="link"
            aria-current={selected ? "true" : undefined}
            onClick={() => props.onSelect(rec.id)}
            className="h-auto w-full justify-start px-0 text-left text-[length:inherit] leading-snug font-semibold break-words whitespace-normal text-foreground pointer-coarse:h-auto"
          >
            {rec.title}
          </Button>
        </h3>
        <p className="type-caption flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground">
          {metaItems(rec, props.now).map((item, i) => (
            <span key={i} className="inline-flex items-center gap-x-2">
              {i > 0 && <span aria-hidden>·</span>}
              {item}
            </span>
          ))}
        </p>
        {rec.pageUrl && (
          <p className="type-caption min-w-0 truncate text-muted-foreground" title={rec.pageUrl}>
            Page : {truncateUrl(rec.pageUrl)}
          </p>
        )}
      </div>
      {(detail || rationale || brief) && (
        <dl className="space-y-2">
          {detail && (
            <Rubric title="Proposition" clamp>
              {detail}
            </Rubric>
          )}
          {rationale && (
            <Rubric title="Pourquoi" clamp>
              {rationale}
            </Rubric>
          )}
          {brief && (
            <div className="grid gap-2 rounded-lg bg-surface-sunken p-3 md:grid-cols-2 md:gap-4">
              <Rubric title="Effet attendu">{brief.effect}</Rubric>
              <Rubric title="Risque">{brief.risk}</Rubric>
            </div>
          )}
        </dl>
      )}
      {waitLabel &&
        (waitLabel === MANUAL_LABEL ? (
          <p className="type-caption inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-0.5 font-medium">
            <Hand className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 break-words">{waitLabel}</span>
          </p>
        ) : (
          <p className="type-caption flex items-start gap-1.5 text-muted-foreground">
            <Clock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{waitLabel}</span>
          </p>
        ))}
      {rec.lastError &&
        (isNoChangeReason(rec) ? (
          <p className="type-body break-words text-muted-foreground">
            <span className="font-medium">Motif de Claude :</span> {texteSansReglage(rec.lastError)}
          </p>
        ) : (
          <p className="type-body break-words text-destructive">Dernière erreur : {messageLisible(rec.lastError)}</p>
        ))}
      {rec.status === "DISMISSED" && rec.dismissReason?.trim() && (
        <p className="type-caption line-clamp-2 break-words text-muted-foreground" title={rec.dismissReason}>
          Motif : {rec.dismissReason}
        </p>
      )}
      {(hasTrackingLinks(rec) || rec.integrationBranch) && <TrackingLinks rec={rec} />}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <ActionButtons rec={rec} busy={props.busyIds.has(rec.id)} onApply={props.onApply} onDismiss={props.onDismiss} onReopen={props.onReopen} onDone={props.onDone} />
        <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => props.onSelect(rec.id)}>
          Voir le détail
          <span className="sr-only"> : {rec.title}</span>
        </Button>
      </div>
    </li>
  );
}

/** Liste des recommandations en cartes empilées (utilisable sur téléphone), avec ses états de chargement, d'erreur et de liste vide. */
export function RecommendationList(props: RecommendationListProps) {
  const { items, total, loading, error, filtered } = props;

  if (items.length === 0 && loading) {
    return (
      <div aria-busy="true" aria-label="Chargement des recommandations" className="space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-40 w-full rounded-xl" />
        ))}
      </div>
    );
  }
  if (items.length === 0 && error) return <ErrorState title="Les recommandations n'ont pas pu être chargées" description={error} onRetry={props.onRetry} />;
  if (items.length === 0) {
    return filtered ? (
      <EmptyState
        bordered
        icon={<Inbox />}
        title="Aucune recommandation ne correspond à ces filtres."
        description="Élargissez la recherche ou choisissez une autre étape."
        action={
          props.onReset && (
            <Button type="button" variant="outline" onClick={props.onReset}>
              Réinitialiser les filtres
            </Button>
          )
        }
      />
    ) : (
      <EmptyState
        bordered
        icon={<Inbox />}
        title="Aucune recommandation à afficher"
        description="Aucune recommandation : lancez un passage avec « Tout relancer » pour rassembler celles de vos sites."
      />
    );
  }
  return (
    <div className="space-y-3">
      {error && (
        <Alert
          variant="error"
          action={
            <Button type="button" variant="outline" onClick={props.onRetry}>
              Réessayer
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      <ul aria-label="Recommandations" className="space-y-3">
        {items.map((rec) => (
          <RecommendationCard key={rec.id} rec={rec} props={props} />
        ))}
      </ul>
      <div className="flex flex-col items-center gap-2 pt-1">
        <p className="type-caption text-muted-foreground">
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
