"use client";

import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function ContenusError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell size="wide">
      <ErrorState title="La liste des contenus n'a pas pu être chargée" description="La lecture des données a échoué. Réessayez dans un instant." onRetry={() => retry()} />
    </PageShell>
  );
}
