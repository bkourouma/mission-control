import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Touche du clavier (ex. `<Kbd>Ctrl</Kbd> <Kbd>K</Kbd>`). S'intègre aux info-bulles (data-slot="kbd"). */
export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded-sm border border-border bg-muted px-1 font-sans text-xs font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}
