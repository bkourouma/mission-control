import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de Problèmes : contrepartie visuelle de l'en-tête, des compteurs et du tableau. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6" aria-busy="true" role="status">
      <span className="sr-only">Chargement en cours…</span>
      <Skeleton className="h-12 w-full rounded-xl" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}
