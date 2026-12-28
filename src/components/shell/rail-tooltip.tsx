"use client";

import type { ReactElement, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Infobulle à droite, seulement quand la barre est repliée. `children` est l'élément déclencheur (lien ou bouton). */
export function RailTooltip({ rail, label, children }: { rail: boolean; label: ReactNode; children: ReactElement }) {
  return (
    <Tooltip disabled={!rail}>
      <TooltipTrigger render={children} />
      {rail && <TooltipContent side="right">{label}</TooltipContent>}
    </Tooltip>
  );
}
