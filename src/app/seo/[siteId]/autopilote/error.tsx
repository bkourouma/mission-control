"use client";

import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function EtatDesLieuxError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell>
      <ErrorState
        title="L'état des lieux n'a pas pu être chargé"
        description="Une erreur est survenue en lisant les données. Réessayez dans un instant ; si le problème persiste, prévenez la personne qui installe l'application."
        onRetry={() => retry()}
      />
    </PageShell>
  );
}
