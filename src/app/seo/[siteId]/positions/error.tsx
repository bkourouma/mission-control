"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";

export default function SeoPositionsError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const params = useParams<{ siteId?: string }>();
  const siteId = typeof params?.siteId === "string" ? params.siteId : null;
  return (
    <ErrorState
      title="L'écran Positions n'a pas pu être chargé"
      description="La lecture des données a échoué. Réessayez dans un instant ; si le problème persiste, prévenez l'administrateur."
      onRetry={() => retry()}
      action={
        <Link href={siteId ? `/seo/${encodeURIComponent(siteId)}` : "/seo"} className={buttonVariants({ variant: "ghost" })}>
          {siteId ? "Retour à la vue d'ensemble du site" : "Retour aux projets"}
        </Link>
      }
    />
  );
}
