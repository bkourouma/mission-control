import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** Champ de formulaire : libellé associé, champ, aide et message d'erreur (interne au dossier `sites`). */
export function Field({
  id,
  label,
  optional,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {optional && <span className="ml-1 font-normal text-muted-foreground">(facultatif)</span>}
      </Label>
      {Children.map(children, (child) => {
        if (!isValidElement(child) || typeof child.type === "symbol") return child;
        const props = child.props as { "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" };
        const describedBy = error ? `${id}-erreur` : hint ? `${id}-aide` : undefined;
        if (!describedBy && !error) return child;
        // Relie le champ à son aide ou à son erreur pour les lecteurs d'écran, sans écraser ce que le parent a déjà posé.
        return cloneElement(child as ReactElement<Record<string, unknown>>, {
          "aria-describedby": [props["aria-describedby"], describedBy].filter(Boolean).join(" ") || undefined,
          ...(error && props["aria-invalid"] === undefined ? { "aria-invalid": true } : {}),
        });
      })}
      {error ? (
        <p id={`${id}-erreur`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-aide`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/** Cadre d'une section de paramètres. */
export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-xl border border-border bg-card p-4 text-card-foreground md:p-5", className)}>{children}</div>;
}
