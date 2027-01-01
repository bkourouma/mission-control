import { Radar } from "lucide-react";
import type { ReactNode } from "react";

/** Cadre commun des pages de connexion et d'enrôlement (pas de barre latérale : l'utilisateur n'est pas encore connecté). */
export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center pt-[max(2rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-[max(2rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]">
      <div className="w-full max-w-sm min-w-0 space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-primary/30">
            <Radar className="size-6" />
          </span>
          <div className="space-y-1">
            <h1 className="type-page-title text-balance">{title}</h1>
            {subtitle && <p className="type-body text-pretty text-muted-foreground">{subtitle}</p>}
          </div>
        </div>
        <div className="rounded-xl bg-card p-5 shadow-xs ring-1 ring-foreground/10 sm:p-6">{children}</div>
        <p className="type-caption text-center text-muted-foreground">Mission Control · accès privé</p>
      </div>
    </main>
  );
}
