import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran (l'en-tête vient du layout). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-5" aria-busy="true" role="status">
      <span className="sr-only">Chargement de l&apos;écran…</span>
      <Skeleton className="h-16 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
