import { Construction, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** État « en construction / bientôt » : bloc centré, bordure en pointillés discrète. */
export function ComingSoon({
  title = "En construction",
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
    <div className={cn("flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center", className)}>
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
    </div>
  );
}
