"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";

export default function SeoAuditError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const { siteId } = useParams<{ siteId?: string }>();
  return (
    <ErrorState
      title="L'écran Audit n'a pas pu être chargé"
      description="Réessayez dans un instant. Si le problème persiste, prévenez votre prestataire technique."
      onRetry={() => retry()}
      action={
        siteId ? (
          <Link href={`/seo/${siteId}`} className={buttonVariants({ variant: "ghost" })}>
            Retour au site
          </Link>
        ) : undefined
      }
    />
  );
}
