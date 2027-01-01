"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SeoBacklinksError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState title="L'écran Backlinks n'a pas pu être chargé" description="Les données n'ont pas pu être lues. Réessayez dans un instant ; si le problème continue, prévenez la personne qui administre l'application." onRetry={() => retry()} />
  );
}
