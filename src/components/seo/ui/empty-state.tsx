import { AlertTriangle, Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * État vide ou d'erreur partagé du module SEO : icône, titre, phrase d'aide et action facultative.
 * `tone="error"` annonce le bloc aux lecteurs d'écran (role="alert") et teinte l'icône.
 * Utilisable côté serveur et côté client.
 */
export function EmptyState({
  title,
  description,
  action,
  icon,
  tone = "neutral",
  className,
}: {
  title: string;
  description?: ReactNode;
  /** Bouton ou lien d'action (ex. « Lancer un audit »). */
  action?: ReactNode;
  icon?: LucideIcon;
  tone?: "neutral" | "error";
  className?: string;
}) {
  const Icon = icon ?? (tone === "error" ? AlertTriangle : Inbox);
  const error = tone === "error";
  return (
    <div
      role={error ? "alert" : undefined}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border px-6 py-10 text-center",
        error ? "border-urgent/40 bg-urgent/5" : "border-dashed border-border-strong",
        className,
      )}
    >
      <span className={cn("flex size-10 items-center justify-center rounded-full bg-muted", error ? "text-urgent" : "text-muted-foreground")}>
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="type-card-title text-balance">{title}</p>
      {description ? <div className="type-body max-w-sm text-pretty text-muted-foreground">{description}</div> : null}
      {action ? <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{action}</div> : null}
    </div>
  );
}
