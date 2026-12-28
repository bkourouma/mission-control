import { Spinner } from "@/components/ui/spinner";

/** Chargement neutre : sert à toutes les pages, y compris la connexion et l'invitation publique. Les silhouettes sont dans les sections. */
export default function Loading() {
  return (
    <div className="flex min-h-[60dvh] items-center justify-center p-4">
      <Spinner className="size-6 text-muted-foreground" />
    </div>
  );
}
