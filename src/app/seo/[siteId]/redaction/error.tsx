"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SeoWritingError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      title="L'écran Rédaction n'a pas pu être chargé"
      description="Vos documents enregistrés ne sont pas perdus. Réessayez dans un instant ; si le problème continue, prévenez la personne qui administre le tableau de bord."
      onRetry={() => retry()}
    />
  );
}
