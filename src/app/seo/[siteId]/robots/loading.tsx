import { KpiCard } from "@/components/seo/ui/kpi-card";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran Robots : en-tête, indicateurs, courbe et tableau. */
export default function Loading() {
  return (
    <PageShell size="wide" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {["Passages de robots", "Robots d'IA (assistants)", "Moteurs de recherche", "Passages en erreur"].map((label) => (
          <KpiCard key={label} label={label} value="" loading />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </PageShell>
  );
}
