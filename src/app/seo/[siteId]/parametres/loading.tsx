import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";

/** Squelette à la forme des Paramètres : titre, sommaire (rangée ou colonne), sections. */
export default function Loading() {
  return (
    <PageShell aria-busy="true" role="status">
      <span className="sr-only">Chargement des paramètres…</span>
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-6">
        <Skeleton className="h-9 w-full lg:h-96" />
        <div className="min-w-0 space-y-4">
          <Skeleton className="h-96 w-full rounded-xl" />
          <Skeleton className="h-56 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      </div>
    </PageShell>
  );
}
