import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const VARIANTS = {
  info: { icon: Info, box: "border-info/30 bg-[color-mix(in_oklab,var(--info)_7%,var(--card))]", tint: "text-info" },
  success: { icon: CircleCheck, box: "border-success/30 bg-[color-mix(in_oklab,var(--success)_7%,var(--card))]", tint: "text-success" },
  warning: { icon: TriangleAlert, box: "border-chart-3/50 bg-[color-mix(in_oklab,var(--chart-3)_10%,var(--card))]", tint: "text-warning" },
  error: { icon: CircleAlert, box: "border-destructive/30 bg-[color-mix(in_oklab,var(--destructive)_7%,var(--card))]", tint: "text-destructive" },
} as const;

export type AlertVariant = keyof typeof VARIANTS;

/**
 * Message mis en évidence dans la page. error et warning sont annoncés immédiatement (role="alert") ;
 * info et success sont annoncés poliment (role="status"). `role="none"` pour un texte d'aide permanent.
 */
export function Alert({
  variant = "info",
  title,
  children,
  action,
  icon,
  role,
  id,
  className,
}: {
  variant?: AlertVariant;
  title?: ReactNode;
  /** Texte explicatif. */
  children?: ReactNode;
  /** Bouton ou lien d'action. */
  action?: ReactNode;
  /** Remplace l'icône de la variante. */
  icon?: ReactNode;
  role?: "alert" | "status" | "none";
  id?: string;
  className?: string;
}) {
  const { icon: Icon, box, tint } = VARIANTS[variant];
  const liveRole = role ?? (variant === "error" || variant === "warning" ? "alert" : "status");
  return (
    <div
      id={id}
      data-slot="alert"
      data-variant={variant}
      role={liveRole === "none" ? undefined : liveRole}
      className={cn("flex min-w-0 items-start gap-3 rounded-xl border p-4 text-foreground", box, className)}
    >
      <span aria-hidden className={cn("mt-0.5 flex shrink-0 [&_svg:not([class*='size-'])]:size-5", tint)}>
        {icon ?? <Icon />}
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[min(100%,16rem)] break-words">
          {title && <p className="type-card-title">{title}</p>}
          {children && <div className="type-body">{children}</div>}
        </div>
        {action && (
          <div className="flex max-w-full flex-wrap items-center gap-2 pointer-coarse:[&_:is(a,[data-slot=button])]:min-h-11 pointer-coarse:[&_:is(a,[data-slot=button])]:min-w-11">
            {action}
          </div>
        )}
      </div>
    </div>
  );
}

/** Autre nom de `Alert`, pour les encadrés d'aide. */
export const Callout = Alert;
