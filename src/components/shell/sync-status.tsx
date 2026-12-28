"use client";

import { AlertTriangle } from "lucide-react";
import Link from "next/link";
import { ago } from "@/lib/format";
import { RailTooltip } from "./rail-tooltip";
import { staleMessage, type SyncState } from "./sync-state";

/**
 * État de la synchronisation, en clair. `compact` : pied de la barre latérale (une ligne ; en rail une icône), le
 * message complet restant dans l'infobulle et pour les lecteurs d'écran. Sinon (tiroir du téléphone), tout est écrit.
 */
export function SyncStatus({ sync, compact = false, rail = false, onNavigate }: { sync: SyncState; compact?: boolean; rail?: boolean; onNavigate?: () => void }) {
  if (sync.status === "none") return null;
  const since = sync.lastSync ? ago(sync.lastSync) : null;

  if (sync.status === "ok") {
    const text = `Synchro ${since}`;
    return (
      <p title={text} className="mc-item flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
        <span className="mc-label truncate">{text}</span>
      </p>
    );
  }

  const message = staleMessage(since);
  if (!compact) {
    return (
      <div role="status" className="flex gap-2 rounded-lg bg-warning/15 p-2.5 text-xs text-warning">
        <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <div className="min-w-0">
          <p>{message}</p>
          <Link
            href="/accounts"
            onClick={onNavigate}
            className="mt-1 inline-flex items-center rounded-sm font-semibold underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            Voir les comptes
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div role="status">
      <span className="sr-only">{message}</span>
      <div className="mc-wide-only flex min-h-8 items-center gap-1.5 rounded-lg bg-warning/15 px-2 text-xs text-warning">
        <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
        <span aria-hidden title={message} className="min-w-0 flex-1 truncate font-medium">
          Synchro arrêtée
        </span>
        <Link
          href="/accounts"
          title={message}
          aria-label="Voir les comptes"
          className="inline-flex shrink-0 items-center rounded-sm font-semibold underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
        >
          Comptes
        </Link>
      </div>
      <div className="mc-rail-only flex justify-center">
        <RailTooltip rail={rail} label={message}>
          <Link
            href="/accounts"
            aria-label={`${message} Voir les comptes.`}
            className="flex size-9 items-center justify-center rounded-lg bg-warning/15 text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11"
          >
            <AlertTriangle aria-hidden className="size-4" />
          </Link>
        </RailTooltip>
      </div>
    </div>
  );
}
