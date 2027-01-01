"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function RootError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell size="narrow">
      <h1 className="sr-only">Erreur d&apos;affichage</h1>
      <ErrorState
        title="Cette page n'a pas pu s'afficher"
        description="Réessayez dans un instant. Si le problème continue, revenez à l'accueil."
        onRetry={() => retry()}
        action={
          <Link href="/" className={buttonVariants({ variant: "ghost" })}>
            Retour à l&apos;accueil
          </Link>
        }
      />
    </PageShell>
  );
}
