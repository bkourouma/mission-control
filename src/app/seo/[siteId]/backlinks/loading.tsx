import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran (l'en-tête vient du layout) : chiffres clés, conseil, détail. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-5" aria-busy="true" role="status" aria-label="Chargement des backlinks">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-20 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
