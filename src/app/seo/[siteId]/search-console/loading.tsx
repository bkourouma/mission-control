import { KpiCard } from "@/components/seo/ui/kpi-card";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageShell size="wide" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-10 w-full max-w-md rounded-lg" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {["Clics", "Impressions", "CTR", "Position moyenne", "Part de la marque"].map((label) => (
          <KpiCard key={label} label={label} value="" loading className="last:col-span-2 lg:last:col-span-1" />
        ))}
      </div>
      <Skeleton className="h-80 w-full rounded-xl" />
      <Skeleton className="h-96 w-full rounded-xl" />
    </PageShell>
  );
}
