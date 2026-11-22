import { KpiCard } from "@/components/seo/ui/kpi-card";
import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de l'écran Trafic : en-tête, indicateurs, tendance et tableau. */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-7 w-44" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <Skeleton className="h-10 w-full max-w-md rounded-lg" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {["Sessions organiques", "Conversions", "Taux de conv.", "Visiteurs Umami"].map((label) => (
          <KpiCard key={label} label={label} value="" loading />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </div>
  );
}
