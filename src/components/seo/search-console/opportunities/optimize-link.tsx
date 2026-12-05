import { Wand2 } from "lucide-react";
import Link from "next/link";
import { optimizeLink } from "./logic";

const CLASS =
  "inline-flex items-center gap-1 rounded-sm text-xs font-medium whitespace-nowrap underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

/** Lien interne « Optimiser cette page » ; sans page, un texte grisé annoncé comme désactivé. */
export function OptimizeLink({ siteId, page, keyword }: { siteId: string; page: string | null; keyword?: string | null }) {
  const href = optimizeLink(siteId, page, keyword);
  if (!href) {
    return (
      <span className={`${CLASS} cursor-not-allowed text-muted-foreground`} aria-disabled="true" title="Aucune page connue pour cette requête">
        <Wand2 className="size-3.5" aria-hidden /> Optimiser cette page
      </span>
    );
  }
  return (
    <Link href={href} className={`${CLASS} text-primary hover:underline`}>
      <Wand2 className="size-3.5" aria-hidden /> Optimiser cette page
    </Link>
  );
}

