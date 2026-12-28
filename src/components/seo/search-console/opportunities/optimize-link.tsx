import { Wand2 } from "lucide-react";
import Link from "next/link";
import type { ReactElement, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { optimizeLink } from "./logic";

/** Sous `2xl` : icône seule (36 px, 44 px au tactile), libellé lu par les lecteurs d'écran ; au-delà, libellé affiché. */
const CLASS =
  "relative inline-flex items-center gap-1 rounded-sm text-xs font-medium whitespace-nowrap underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 max-2xl:size-9 max-2xl:justify-center max-2xl:pointer-coarse:size-11 2xl:min-h-9 2xl:pointer-coarse:min-h-11";

const LABEL = (
  <>
    <Wand2 className="size-3.5 max-2xl:size-4" aria-hidden /> <span className="max-2xl:sr-only">Optimiser cette page</span>
  </>
);

/** Largeur fixe de la cellule à partir de `lg` : le décalage d'une colonne collée à côté (`STICKY_BEFORE_ACTION`) en dépend. */
function Hinted({ trigger, hint, children }: { trigger: ReactElement; hint: string; children: ReactNode }) {
  return (
    <div className="flex justify-end lg:w-12 lg:justify-center 2xl:w-34">
      <Tooltip>
        <TooltipTrigger render={trigger}>{children}</TooltipTrigger>
        <TooltipContent className="2xl:hidden">{hint}</TooltipContent>
      </Tooltip>
    </div>
  );
}

/** Lien interne « Optimiser cette page » ; sans page, un texte grisé annoncé comme désactivé. */
export function OptimizeLink({ siteId, page, keyword }: { siteId: string; page: string | null; keyword?: string | null }) {
  const href = optimizeLink(siteId, page, keyword);
  if (!href) {
    return (
      <Hinted trigger={<span className={`${CLASS} cursor-not-allowed text-muted-foreground`} aria-disabled="true" />} hint="Aucune page connue pour cette requête">
        {LABEL}
      </Hinted>
    );
  }
  return (
    <Hinted trigger={<Link href={href} className={`${CLASS} text-primary hover:underline max-2xl:hover:bg-muted`} />} hint="Optimiser cette page">
      {LABEL}
    </Hinted>
  );
}
