import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de Données structurées : contenu du sous-onglet (l'en-tête et la barre de sous-onglets sont posés par le layout). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6" aria-busy="true" role="status">
      <span className="sr-only">Chargement en cours…</span>
      <div className="space-y-2">
        <Skeleton className="h-7 w-56 max-w-full" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
