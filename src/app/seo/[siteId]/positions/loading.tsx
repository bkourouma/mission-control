import { Skeleton } from "@/components/ui/skeleton";

/** Squelette de Positions : contenu du sous-onglet (l'en-tête et la barre de sous-onglets sont posés par le layout, déjà affiché). */
export default function Loading() {
  return (
    <div className="min-w-0 space-y-6" aria-busy="true">
      <Skeleton className="h-24 w-full rounded-xl" />
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}
