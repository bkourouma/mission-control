"use client";

import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function SearchConsoleError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell size="wide">
      <ErrorState
        title="Les données Search Console n'ont pas pu être chargées"
        description="Les données n'ont pas pu être lues. Réessayez dans un instant ; si le problème continue, revenez un peu plus tard."
        onRetry={() => retry()}
      />
    </PageShell>
  );
}
