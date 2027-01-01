"use client";

import { ErrorState } from "@/components/ui/error-state";

export default function SeoPageOriginalityError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ErrorState title="L'écran Originalité n'a pas pu être chargé" description="La lecture des données a échoué. Réessayez dans un instant." onRetry={() => retry()} />;
}
