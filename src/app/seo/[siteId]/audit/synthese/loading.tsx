import { Skeleton } from "@/components/ui/skeleton";

/** Chargement de la synthèse : même cadre plein écran que le document. */
export default function SeoAuditSummaryLoading() {
  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-background p-4 md:p-8" aria-busy="true" role="status">
      <span className="sr-only">Préparation de la synthèse…</span>
      <div className="mx-auto w-full max-w-4xl space-y-6">
        <Skeleton className="h-16 w-2/3" />
        <Skeleton className="h-52 w-full rounded-xl" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </div>
  );
}
