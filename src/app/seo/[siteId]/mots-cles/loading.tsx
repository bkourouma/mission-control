import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran : champ de saisie, puis deux panneaux (l'en-tête et les sous-onglets viennent du layout). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6" aria-busy="true">
      <Skeleton className="h-14 w-full rounded-xl" />
      <div className="grid gap-3 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        <Skeleton className="h-52 w-full rounded-xl" />
        <Skeleton className="h-52 w-full rounded-xl" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
