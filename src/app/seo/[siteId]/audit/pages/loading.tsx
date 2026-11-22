import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'Explorateur de pages : contenu du sous-onglet (l'en-tête et la barre de sous-onglets sont posés par le layout). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-4" aria-busy="true" role="status">
      <span className="sr-only">Chargement en cours…</span>
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-8 w-64 rounded-lg" />
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}
