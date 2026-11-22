import { AlertTriangle, KeyRound, Wallet, X } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PanelError } from "./flow";

/** Prévient que le texte a changé depuis l'analyse affichée. */
export function StaleNotice({ onRerun, disabled }: { onRerun: () => void; disabled?: boolean }) {
  return (
    <div role="status" className="flex min-w-0 flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm">
      <p className="break-words">
        Le texte a changé depuis cette analyse : les passages ne sont plus surlignés et la note peut être inexacte.
      </p>
      <div>
        <Button type="button" variant="outline" onClick={onRerun} disabled={disabled} className="pointer-coarse:min-h-10">
          Relancer l&apos;analyse
        </Button>
      </div>
    </div>
  );
}

/** Erreur du panneau : ambre pour plafond / service non configuré (avec lien vers les Paramètres), rouge sinon. */
export function ErrorNotice({ error, siteId, onDismiss }: { error: PanelError; siteId: string; onDismiss?: () => void }) {
  const Icon = error.kind === "cap_reached" ? Wallet : error.kind === "not_configured" ? KeyRound : AlertTriangle;
  const tone = error.kind === "cap_reached" || error.kind === "not_configured" ? "border-amber-500/40 bg-amber-500/10" : "border-destructive/40 bg-destructive/10";
  return (
    <div role="alert" className={cn("flex min-w-0 items-start gap-3 rounded-lg border px-3 py-2.5 text-sm", tone)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-words font-medium">{error.title}</p>
        <p className="break-words text-muted-foreground">{error.message}</p>
        {error.settingsAnchor && (
          <p>
            <Link
              href={`/seo/${encodeURIComponent(siteId)}/parametres#${error.settingsAnchor}`}
              className="underline underline-offset-2 hover:text-foreground"
            >
              Ouvrir les Paramètres
            </Link>
          </p>
        )}
      </div>
      {onDismiss && (
        <Button type="button" variant="ghost" size="icon-sm" className="pointer-coarse:size-10" onClick={onDismiss} aria-label="Fermer ce message">
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}
