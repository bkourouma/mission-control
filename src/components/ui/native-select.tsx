import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Liste déroulante native, habillée comme les autres champs (fiable au clavier, au lecteur d'écran et sur mobile). */
export function NativeSelect({ className, children, ...props }: ComponentProps<"select">) {
  return (
    <select
      {...props}
      className={cn(
        "h-8 w-full transition-colors motion-reduce:transition-none aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-input/30 [&>option]:bg-popover pointer-coarse:h-10",
        className,
      )}
    >
      {children}
    </select>
  );
}
