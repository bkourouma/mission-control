"use client";

import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function SeoRobotsError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell size="wide">
      <ErrorState title="L'écran Robots n'a pas pu être chargé" description="Les données n'ont pas pu être lues. Réessayez dans un instant ; si le problème continue, prévenez la personne qui administre l'application." onRetry={() => retry()} />
    </PageShell>
  );
}
