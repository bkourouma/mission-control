import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de la Vue d'ensemble : panneau d'audit, jauge et compteurs, liste des problèmes (l'en-tête et les sous-onglets viennent du layout). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6" aria-busy="true" role="status">
      <span className="sr-only">Chargement en cours…</span>
      <Skeleton className="h-20 w-full rounded-xl" />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
        <Skeleton className="h-64 w-full rounded-xl" />
        <div className="grid content-start gap-3">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      </div>
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}
