import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Liste déroulante native, habillée comme les autres champs (fiable au clavier, au lecteur d'écran et sur mobile). */
export function NativeSelect({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={cn(
        "h-8 w-full transition-[color,background-color,border-color,box-shadow] duration-150 ease-out motion-reduce:transition-none aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 rounded-lg border border-input bg-transparent px-2 text-sm outline-none hover:border-border-strong focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-input/15 [&>option]:bg-popover pointer-coarse:h-10 pointer-coarse:min-h-11 pointer-coarse:text-base",
        className,
      )}
    >
      {children}
    </select>
  );
}
