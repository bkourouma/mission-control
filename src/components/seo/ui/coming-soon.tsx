import { Construction, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** État « bientôt disponible » : bloc centré, bordure en pointillés discrète. */
export function ComingSoon({
  title = "Bientôt disponible",
  description,
  icon: Icon = Construction,
  className,
}: {
  title?: string;
  description?: string;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong px-6 py-12 text-center", className)}>
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="type-card-title text-balance">{title}</p>
      {description && <p className="type-body max-w-sm text-pretty text-muted-foreground">{description}</p>}
    </div>
  );
}
