"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";

export default function SeoAuditStructuredError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const { siteId } = useParams<{ siteId?: string }>();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-12 text-center">
      <AlertTriangle className="size-6 text-urgent" aria-hidden />
      <h2 className="text-base font-semibold">Le contrôle des données structurées n&apos;a pas pu être chargé</h2>
      <p className="max-w-md text-sm text-muted-foreground">Une erreur est survenue en lisant les données. Réessayez dans un instant ; si le problème persiste, consultez les journaux du serveur.</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button type="button" variant="outline" className="pointer-coarse:min-h-10" onClick={() => retry()}>
          Réessayer
        </Button>
        {siteId ? (
          <Link href={`/seo/${siteId}`} className="inline-flex min-h-8 items-center rounded-md px-2 text-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10">
            Retour au site
          </Link>
        ) : null}
      </div>
    </div>
  );
}
