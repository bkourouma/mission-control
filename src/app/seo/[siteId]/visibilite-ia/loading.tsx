import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran : en-tête, chiffres clés, lancement, résultats. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-5" aria-busy="true" role="status">
      <span className="sr-only">Chargement de l&apos;écran…</span>
      <Skeleton className="h-12 w-64 max-w-full" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
