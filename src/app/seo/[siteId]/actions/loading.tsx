import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran (l'en-tête vient du layout) : onglets, filtres, puis cartes. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-4" role="status" aria-busy="true">
      <span className="sr-only">Chargement…</span>
      <Skeleton className="h-10 w-72 max-w-full rounded-lg" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[0, 1, 2, 3].map((n) => (
          <Skeleton key={n} className="h-12 rounded-lg" />
        ))}
      </div>
      {[0, 1, 2].map((n) => (
        <Skeleton key={n} className="h-32 w-full rounded-xl" />
      ))}
    </div>
  );
}
