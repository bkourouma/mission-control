"use client";

import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { applyConfirmation, dismissWarning } from "./logic";
import type { RecommendationDto } from "./types";

interface ConfirmProps {
  rec: RecommendationDto | null;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Rappel de la recommandation concernée : site et titre. */
function Reminder({ rec }: { rec: RecommendationDto }) {
  return (
    <p className="min-w-0 break-words rounded-lg bg-muted/50 px-3 py-2 text-sm">
      <span className="text-muted-foreground">{rec.site?.name ?? rec.siteId} : </span>
      <span className="font-medium">{rec.title}</span>
    </p>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="break-words text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

/** Confirmation avant « Appliquer » / « Relancer » / « Approuver » : explique ce qui va se passer, étape par étape. */
export function ApplyDialog({ rec, busy, error, onConfirm, onCancel }: ConfirmProps) {
  const info = rec ? applyConfirmation(rec) : null;
  return (
    <Dialog open={rec !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {rec && info && (
          <>
            <DialogHeader>
              <DialogTitle>{info.title}</DialogTitle>
              <DialogDescription>{info.intro}</DialogDescription>
            </DialogHeader>
            <Reminder rec={rec} />
            <ol className="list-decimal space-y-1.5 pl-5 text-sm">
              {info.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <ErrorLine error={error} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
                Annuler
              </Button>
              <Button type="button" disabled={busy} onClick={onConfirm}>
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

/** Confirmation avant « Rejeter » (sans motif : le serveur ne le conserve pas). */
export function DismissDialog({ rec, busy, error, onConfirm, onCancel }: ConfirmProps) {
  return (
    <Dialog open={rec !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {rec && (
          <>
            <DialogHeader>
              <DialogTitle>Rejeter cette recommandation ?</DialogTitle>
              <DialogDescription>
                Elle ne sera plus proposée par les prochains passages. Vous pourrez la rouvrir à tout moment depuis le filtre « Rejeté ou en échec ».
              </DialogDescription>
            </DialogHeader>
            <Reminder rec={rec} />
            {dismissWarning(rec) && <p className="break-words rounded-lg border border-urgent/40 bg-urgent/5 px-3 py-2 text-sm">{dismissWarning(rec)}</p>}
            <ErrorLine error={error} />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
                Annuler
              </Button>
              <Button type="button" variant="destructive" disabled={busy} onClick={onConfirm}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                Rejeter
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
