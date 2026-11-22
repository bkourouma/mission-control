"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default function SeoError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div className="p-4 md:p-6">
      <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-12 text-center">
        <AlertTriangle className="size-6 text-urgent" aria-hidden />
        <h1 className="text-base font-semibold">Cette page SEO n&apos;a pas pu être chargée</h1>
        <p className="max-w-md text-sm text-muted-foreground">Une erreur est survenue en lisant les données. Réessayez dans un instant ; si le problème persiste, consultez les journaux du serveur.</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="outline" className="pointer-coarse:h-10" onClick={() => retry()}>
            Réessayer
          </Button>
          <Link href="/seo" className={cn(buttonVariants({ variant: "ghost" }), "pointer-coarse:h-10")}>
            Retour aux projets
          </Link>
        </div>
      </div>
    </div>
  );
}
