import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de Positions à la forme du contenu (réglages, chiffres clés, tableau) ; l'en-tête et les sous-onglets sont posés par le layout. */
export default function Loading() {
  return (
    <div role="status" className="min-w-0 space-y-6" aria-busy="true">
      <span className="sr-only">Chargement des positions…</span>
      <Skeleton className="h-9 w-full max-w-xl rounded-lg" aria-hidden />
      <div className="grid gap-3 sm:grid-cols-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <div className="space-y-2 rounded-xl border border-border bg-card p-4" aria-hidden>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    </div>
  );
}
