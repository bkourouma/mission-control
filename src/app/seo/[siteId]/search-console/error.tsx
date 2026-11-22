"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function SearchConsoleError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div className="p-4 md:p-6">
      <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-12 text-center">
        <AlertTriangle className="size-6 text-urgent" aria-hidden />
        <h1 className="text-base font-semibold">Les données Search Console n&apos;ont pas pu être chargées</h1>
        <p className="max-w-md text-sm text-muted-foreground">Une erreur est survenue en lisant les données. Réessayez dans un instant ; si le problème persiste, consultez les journaux du serveur.</p>
        <Button type="button" variant="outline" onClick={() => retry()} className="pointer-coarse:min-h-10">
          Réessayer
        </Button>
      </div>
    </div>
  );
}
