"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { confirmationFor, type ConfirmationInfo, type ImmediateAction } from "./logic";

function Bullets({ title, items, muted }: { title: string; items: string[]; muted?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{title}</p>
      <ul className={`list-disc space-y-1 pl-5 text-sm ${muted ? "text-muted-foreground" : ""}`}>
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

/** Corps de la confirmation : ce qui s'arrête, ce qui continue. */
export function ConfirmBody({ info }: { info: ConfirmationInfo }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{info.title}</DialogTitle>
        <DialogDescription>{info.intro}</DialogDescription>
      </DialogHeader>
      <Bullets title="Ce qui s'arrête" items={info.stops} />
      <Bullets title={info.stops.length ? "Ce qui continue" : "Ce qui se passe ensuite"} items={info.continues} muted />
      <p data-reversibility className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
        {info.reversibility}
      </p>
    </>
  );
}

/**
 * Boîte de confirmation des actions immédiates (couper, rallumer, suspendre, reprendre). Elle se ferme à tout moment, même
 * pendant l'envoi ; le double envoi est empêché par l'appelant, qui verrouille chaque action jusqu'à sa réponse.
 */
export function ConfirmDialog({
  action,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  action: ImmediateAction | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  // Garde la dernière action affichée : la boîte ne se vide pas pendant son animation de fermeture.
  const [lastAction, setLastAction] = useState<ImmediateAction | null>(action);
  if (action && action !== lastAction) setLastAction(action);
  const shown = action ?? lastAction;
  const info = shown ? confirmationFor(shown) : null;
  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {info && (
          <>
            <ConfirmBody info={info} />
            <SendingNote active={busy} />
            {error && (
              <p role="alert" className="break-words text-sm text-destructive">
                {error} L&apos;action n&apos;a pas été confirmée : vérifiez l&apos;état affiché avant de réessayer.
              </p>
            )}
            <DialogFooter className="flex-col gap-2 sm:flex-row">
              <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={onCancel}>
                {exitLabel(busy)}
              </Button>
              <Button type="button" variant={info.destructive ? "destructive" : "default"} className="w-full sm:w-auto" disabled={busy} onClick={onConfirm}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                {info.confirmLabel}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
