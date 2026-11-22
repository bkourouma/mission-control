import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran (l'en-tête vient du layout). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6" role="status" aria-busy="true">
      <span className="sr-only">Chargement…</span>
      <Skeleton className="h-12 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-24 w-full rounded-xl" />
    </div>
  );
}
