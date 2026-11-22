import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Lien de téléchargement du CSV (le navigateur télécharge lui-même ; l'adresse vient de `api.exportUrl`). */
export function ExportButton({ href, disabled, className }: { href: string; disabled?: boolean; className?: string }) {
  const classes = cn(buttonVariants({ variant: "outline" }), className);
  if (disabled) {
    return (
      <span role="link" aria-disabled="true" title="Lancez d'abord un relevé pour pouvoir exporter les résultats" className={cn(classes, "pointer-events-none opacity-50")}>
        <Download aria-hidden /> Exporter en CSV
      </span>
    );
  }
  return (
    <a href={href} download className={classes}>
      <Download aria-hidden /> Exporter en CSV
    </a>
  );
}
