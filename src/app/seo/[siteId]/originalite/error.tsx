"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function SeoPageOriginalityError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-12 text-center">
      <AlertTriangle className="size-6 text-urgent" aria-hidden />
      <h2 className="text-base font-semibold">L&apos;écran Originalité n&apos;a pas pu être chargé</h2>
      <p className="max-w-md text-sm text-muted-foreground">Une erreur est survenue en lisant les données. Réessayez dans un instant ; si le problème persiste, consultez les journaux du serveur.</p>
      <Button type="button" variant="outline" onClick={() => retry()} className="pointer-coarse:h-10">
        Réessayer
      </Button>
    </div>
  );
}
