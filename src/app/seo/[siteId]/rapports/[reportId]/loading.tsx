import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de la page d'un rapport : retour, titre, onglets, contenu. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-4" role="status" aria-busy="true">
      <span className="sr-only">Chargement du rapport…</span>
      <Skeleton className="h-6 w-40 rounded-md" />
      <Skeleton className="h-10 w-2/3 rounded-lg" />
      <Skeleton className="h-12 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
