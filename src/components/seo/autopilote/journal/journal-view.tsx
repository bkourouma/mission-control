import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { KpiCard, SectionHeader } from "@/components/seo/ui";
import { EventCard } from "./event-card";
import { countLabel, formatMonthCost } from "./logic";
import type { JournalEventDto } from "./types";

/** Présentation pure du journal (sans état) : en-tête, indicateurs, liste ou état vide / erreur / chargement, bouton « Voir plus ». */
export interface JournalViewProps {
  loaded: boolean;
  error: string | null;
  items: JournalEventDto[];
  total: number;
  monthCostUsd: number;
  hasMore: boolean;
  loadingMore: boolean;
  moreError: string | null;
  filtered: boolean;
  /** Barre de filtres, injectée par l'écran. */
  filtersSlot?: React.ReactNode;
  onRetry: () => void;
  onLoadMore: () => void;
  onReset: () => void;
}

export function JournalView(props: JournalViewProps) {
  const { loaded, error, items, total, monthCostUsd, hasMore, loadingMore, moreError, filtered } = props;
  const showSkeleton = !loaded && !error;
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader
        title="Journal des actions"
        description="Les décisions et exécutions automatiques de l'autopilote SEO, du plus récent au plus ancien, pour tous vos sites."
      />

      <div className="grid grid-cols-2 gap-3 lg:max-w-xl">
        <KpiCard label="Actions enregistrées" value={loaded && !error ? new Intl.NumberFormat("fr-FR").format(total) : "—"} hint={filtered ? "Avec les filtres choisis" : "Sur tout l'historique"} loading={showSkeleton} />
        <KpiCard label="Coût du mois" value={loaded && !error ? formatMonthCost(monthCostUsd) : "—"} hint="Mois en cours (UTC)" loading={showSkeleton} />
      </div>

      {props.filtersSlot}

      {error ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-10 text-center">
          <AlertTriangle className="size-6 text-urgent" aria-hidden />
          <p className="text-base font-semibold">Le journal n&apos;a pas pu être chargé</p>
          <p className="max-w-md text-sm text-muted-foreground">{error} Vos filtres sont conservés : réessayez dans un instant.</p>
          <Button type="button" variant="outline" onClick={props.onRetry}>
            Réessayer
          </Button>
        </div>
      ) : showSkeleton ? (
        <div className="space-y-3" aria-busy="true" role="status" aria-label="Chargement du journal">
          <span className="sr-only">Chargement du journal des actions…</span>
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <p className="text-base font-semibold">Aucune action enregistrée pour ces filtres</p>
          <p className="max-w-md text-sm text-muted-foreground">
            {filtered ? "Élargissez la période ou retirez un filtre pour voir davantage d'actions." : "L'autopilote n'a encore rien journalisé : ses décisions apparaîtront ici dès son premier passage."}
          </p>
          {filtered && (
            <Button type="button" variant="outline" onClick={props.onReset}>
              Afficher toutes les actions
            </Button>
          )}
        </div>
      ) : (
        <section aria-labelledby="journal-liste" className="space-y-3">
          <h2 id="journal-liste" role="status" aria-live="polite" className="text-sm font-medium text-muted-foreground">
            {countLabel(total)} — {items.length < total ? `${items.length} affichées` : "toutes affichées"}
          </h2>
          <ul className="space-y-3">
            {items.map((e) => (
              <EventCard key={e.id} event={e} />
            ))}
          </ul>
          {moreError && (
            <p role="alert" className="text-sm text-urgent">
              {moreError} Les actions déjà affichées sont conservées ; cliquez sur « Voir plus » pour réessayer.
            </p>
          )}
          {hasMore && (
            <div className="flex justify-center">
              <Button type="button" variant="outline" onClick={props.onLoadMore} disabled={loadingMore} aria-busy={loadingMore}>
                {loadingMore ? "Chargement…" : "Voir plus"}
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
