"use client";

import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function SeoAgentError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell>
      <ErrorState
        title="L'écran Agent SEO n'a pas pu être chargé"
        description="La lecture des données a échoué. Réessayez dans un instant ; si le problème continue, prévenez la personne qui installe l'application."
        onRetry={() => retry()}
      />
    </PageShell>
  );
}
