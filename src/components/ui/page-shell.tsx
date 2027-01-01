import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const SIZES = {
  narrow: "max-w-3xl",
  default: "max-w-6xl",
  wide: "max-w-7xl",
  full: "max-w-none",
} as const;

/**
 * Conteneur de page : largeur maximale, marges et espacement vertical communs.
 * narrow = formulaires et lecture ; default = la plupart des écrans ; wide = grands tableaux ; full = toute la largeur.
 */
export function PageShell({ size = "default", className, ...props }: ComponentProps<"div"> & { size?: keyof typeof SIZES }) {
  return (
    <div
      data-slot="page-shell"
      className={cn("mx-auto flex w-full min-w-0 flex-col gap-6 p-4 md:p-6 lg:p-8", SIZES[size], className)}
      {...props}
    />
  );
}
