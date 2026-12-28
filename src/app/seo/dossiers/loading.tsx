import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageShell size="narrow" aria-busy="true" aria-label="Chargement des dossiers">
      <Skeleton className="h-14 w-2/3" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </PageShell>
  );
}
