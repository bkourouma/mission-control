"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SeoKeywordsError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <ErrorState
      title="L’écran Recherche de mots-clés n’a pas pu être chargé"
      description="La lecture des données a échoué. Réessayez dans un instant ; rien n’a été lancé ni facturé."
      onRetry={() => retry()}
    />
  );
}
