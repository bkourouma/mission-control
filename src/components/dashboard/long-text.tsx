import { cn } from "@/lib/utils";

/**
 * Texte libre (message, résultat d'action) : deux lignes au repos, texte complet au clic ou au clavier.
 * Élément natif <details> : aucun JavaScript, l'ouverture survit au rafraîchissement automatique.
 */
export function LongText({ text, className }: { text: string; className?: string }) {
  const base = cn("type-caption break-words", className);
  if (text.length <= 80 && !text.includes("\n")) return <p className={base}>{text}</p>;
  return (
    <details className="group min-w-0">
      <summary className="cursor-pointer list-none rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <span className={cn(base, "line-clamp-2 group-open:line-clamp-none group-open:whitespace-pre-line")}>{text}</span>
        <span className="type-caption text-primary group-open:hidden">Lire tout</span>
        <span className="type-caption hidden text-primary group-open:inline">Réduire</span>
      </summary>
    </details>
  );
}
