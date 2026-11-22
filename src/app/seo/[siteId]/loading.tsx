import { Skeleton } from "@/components/ui/skeleton";

/** Squelette neutre des sous-routes d'un site (l'écran d'accueil garde ses propres Suspense internes). */
export default function Loading() {
  return (
    <div className="space-y-6 p-4 md:p-6" aria-busy="true" role="status">
      <span className="sr-only">Chargement en cours…</span>
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
