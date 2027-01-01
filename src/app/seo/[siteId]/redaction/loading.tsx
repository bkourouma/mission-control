import { Skeleton } from "@/components/ui/skeleton";

/** Squelette : titre de l'onglet, barre de recherche, puis lignes de documents (l'en-tête et les sous-onglets viennent du layout). */
export default function Loading() {
  return (
    <div role="status" className="min-w-0 space-y-4" aria-busy="true">
      <span className="sr-only">Chargement de la rédaction…</span>
      <Skeleton className="h-7 w-56 max-w-full" />
      <Skeleton className="h-10 w-full rounded-lg" />
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-lg" />
        ))}
      </div>
    </div>
  );
}
