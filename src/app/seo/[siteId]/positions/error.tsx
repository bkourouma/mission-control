"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function SeoPositionsError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const params = useParams<{ siteId?: string }>();
  const siteId = typeof params?.siteId === "string" ? params.siteId : null;
  return (
    <div>
      <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-12 text-center">
        <AlertTriangle className="size-6 text-urgent" aria-hidden />
        <h2 className="text-base font-semibold">L&apos;écran Positions n&apos;a pas pu être chargé</h2>
        <p className="max-w-md text-sm text-muted-foreground">Une erreur est survenue en lisant les données. Réessayez dans un instant ; si le problème persiste, consultez les journaux du serveur.</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="outline" className="pointer-coarse:h-10" onClick={() => retry()}>
            Réessayer
          </Button>
          <Link href={siteId ? `/seo/${encodeURIComponent(siteId)}` : "/seo"} className={cn(buttonVariants({ variant: "ghost" }), "pointer-coarse:h-10")}>
            {siteId ? "Retour à la vue d'ensemble du site" : "Retour aux projets"}
          </Link>
        </div>
      </div>
    </div>
  );
}
