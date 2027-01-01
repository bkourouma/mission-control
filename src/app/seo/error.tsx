"use client";

import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/ui/page-shell";

export default function SeoError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <PageShell size="narrow">
      <h1 className="sr-only">Erreur d&apos;affichage</h1>
      <ErrorState
        title="Cette page SEO n'a pas pu s'afficher"
        description="Les informations n'ont pas pu être lues. Réessayez dans un instant ; si le problème continue, revenez à vos projets."
        onRetry={() => retry()}
        action={
          <Link href="/seo" className={buttonVariants({ variant: "ghost" })}>
            Retour aux projets
          </Link>
        }
      />
    </PageShell>
  );
}
