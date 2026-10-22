"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Ouvre la boîte d'impression du navigateur : « Enregistrer au format PDF » y produit le PDF. Masqué à l'impression. */
export function PrintButton({ className }: { className?: string }) {
  return (
    <Button type="button" onClick={() => window.print()} className={className ?? "h-8 pointer-coarse:h-10 print:hidden"}>
      <Printer aria-hidden />
      Imprimer ou enregistrer en PDF
    </Button>
  );
}
