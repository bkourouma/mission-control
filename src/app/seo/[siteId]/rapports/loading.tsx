import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de la liste (l'en-tête vient du layout) : titre de section, deux rapports, puis la création. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-3" role="status" aria-busy="true">
      <span className="sr-only">Chargement des rapports…</span>
      <Skeleton className="h-8 w-48 max-w-full rounded-lg" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
