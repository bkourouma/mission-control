import Link from "next/link";
import { ScrollText } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { KpiCard } from "@/components/seo/ui";
import { EventCard } from "./event-card";
import { countLabel, formatMonthCost, groupByDay } from "./logic";
import type { JournalEventDto } from "./types";

/** Présentation pure du journal (sans état) : en-tête, indicateurs, liste groupée par jour ou état vide / erreur / chargement, bouton « Voir plus ». */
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
    <PageShell>
      <PageHeader
        title="Journal des actions"
        description="Ce que l'autopilote SEO a décidé et fait tout seul, sur tous vos sites, du plus récent au plus ancien."
        actions={
          <>
            <Link href="/seo/operations" className={buttonVariants({ variant: "outline" })}>
              Opérations, preuves et effets mesurés
            </Link>
            <Link href="/seo/autopilote/reglages" className={buttonVariants({ variant: "outline" })}>
              Réglages de l&apos;autopilote
            </Link>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:max-w-xl">
        <KpiCard label="Actions enregistrées" value={loaded && !error ? new Intl.NumberFormat("fr-FR").format(total) : "—"} hint={filtered ? "Avec les filtres choisis" : "Sur tout l'historique"} loading={showSkeleton} />
        <KpiCard label="Coût du mois" value={loaded && !error ? formatMonthCost(monthCostUsd) : "—"} hint="Mois en cours (UTC)" loading={showSkeleton} />
      </div>

      {props.filtersSlot}

      {error ? (
        <ErrorState title="Le journal n'a pas pu être chargé" description={`${error} Vos filtres sont conservés : réessayez dans un instant.`} onRetry={props.onRetry} />
      ) : showSkeleton ? (
        <div className="space-y-3" aria-busy="true" role="status" aria-label="Chargement du journal">
          <span className="sr-only">Chargement du journal des actions…</span>
          <Skeleton className="h-5 w-48" />
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          bordered
          icon={<ScrollText />}
          title={filtered ? "Aucune action enregistrée pour ces filtres" : "Aucune action enregistrée pour l'instant"}
          description={
            filtered
              ? "Élargissez la période ou retirez un filtre pour voir davantage d'actions."
              : "L'autopilote n'a encore rien journalisé : ses décisions apparaîtront ici dès son premier passage."
          }
          action={
            filtered ? (
              <Button type="button" variant="outline" onClick={props.onReset}>
                Réinitialiser les filtres
              </Button>
            ) : (
              <Link href="/seo/autopilote/reglages" className={buttonVariants({ variant: "outline" })}>
                Voir les réglages de l&apos;autopilote
              </Link>
            )
          }
        />
      ) : (
        <section aria-labelledby="journal-liste" className="space-y-4">
          <h2 id="journal-liste" role="status" aria-live="polite" className="type-caption font-medium text-muted-foreground">
            {countLabel(total)} — {items.length < total ? `${items.length} affichées` : "toutes affichées"}
          </h2>
          {groupByDay(items).map((g) => (
            <div key={g.day || g.title} className="space-y-2">
              <h3 className="type-section-title">{g.title}</h3>
              <ul className="space-y-3">
                {g.items.map((e) => (
                  <EventCard key={e.id} event={e} />
                ))}
              </ul>
            </div>
          ))}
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
    </PageShell>
  );
}
