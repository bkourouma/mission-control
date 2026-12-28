import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";

/** Squelette neutre (en-tête puis blocs), partagé par la vue d'ensemble et les sous-routes sans squelette propre. */
export default function Loading() {
  return (
    <PageShell size="wide" aria-busy="true" role="status">
      <span className="sr-only">Chargement en cours…</span>
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </PageShell>
  );
}
