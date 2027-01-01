"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SeoReportsError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      title="L'écran Rapports n'a pas pu être chargé"
      description="La lecture des données a échoué. Réessayez dans un instant ; si le problème continue, prévenez la personne qui installe l'application."
      onRetry={() => retry()}
    />
  );
}
