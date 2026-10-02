import { Radar } from "lucide-react";
import type { ReactNode } from "react";

/** Cadre commun des pages de connexion et d'enrôlement (pas de barre latérale : l'utilisateur n'est pas encore connecté). */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="flex size-12 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/30">
            <Radar className="size-6" />
          </span>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          </div>
        </div>
        <div className="rounded-xl bg-card p-5 ring-1 ring-foreground/10">{children}</div>
        <p className="text-center text-xs text-muted-foreground">Mission Control · accès privé</p>
      </div>
    </div>
  );
}
