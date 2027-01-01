import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageShell size="narrow" aria-busy="true" aria-label="Chargement du formulaire">
      <Skeleton className="h-14 w-2/3" />
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-[28rem] w-full rounded-xl" />
    </PageShell>
  );
}
