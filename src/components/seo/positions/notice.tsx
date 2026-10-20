import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Écran vide : pastille d'icône, titre, explication et, si utile, une action. Utilisable côté serveur comme côté client. */
export function Notice({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <h2 className="text-sm font-medium">{title}</h2>
      {children ? <div className="flex max-w-md flex-col items-center gap-3 text-sm text-muted-foreground">{children}</div> : null}
    </div>
  );
}
