"use client";

import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DISMISS_REASON_MAX_CHARS } from "@/lib/seo/superviseur/types";
import { applySummary, reasonCounter } from "./detail-logic";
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
      <span className="text-muted-foreground">
        {rec.site?.name ?? rec.siteId} :{" "}
      </span>
      <span className="font-medium">{rec.title}</span>
    </p>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? <Alert variant="error">{error}</Alert> : null;
}

/** Confirmation avant « Appliquer » / « Relancer » / « Approuver » : explique ce qui va se passer, étape par étape. */
export function ApplyDialog({
  rec,
  busy,
  error,
  onConfirm,
  onCancel,
}: ConfirmProps) {
  const info = rec ? applyConfirmation(rec) : null;
  return (
    <Dialog
      open={rec !== null}
      onOpenChange={(open) => !open && onCancel()}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {rec && info && (
          <>
            <DialogHeader>
              <DialogTitle>{info.title}</DialogTitle>
              <DialogDescription>{info.intro}</DialogDescription>
            </DialogHeader>
            <Reminder rec={rec} />
            <dl className="space-y-1.5 rounded-lg border border-border p-3 text-sm">
              {applySummary(rec.kind, rec).map((l) => (
                <div key={l.terme}>
                  <dt className="text-xs font-semibold text-muted-foreground">{l.terme}</dt>
                  <dd className="break-words">{l.valeur}</dd>
                </div>
              ))}
            </dl>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm">
              {info.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <ErrorLine error={error} />
            <SendingNote active={busy} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
              >
                {exitLabel(busy)}
              </Button>
              <Button type="button" loading={busy} onClick={onConfirm}>
                {info.confirmLabel}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Zone « Motif (facultatif) » du rejet : label lié, plafond de caractères, compteur annoncé poliment. */
export function DismissReasonField({
  reason,
  busy,
  onReasonChange,
}: {
  reason: string;
  busy: boolean;
  onReasonChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="dismiss-reason">Motif (facultatif)</Label>
      <Textarea
        id="dismiss-reason"
        value={reason}
        maxLength={DISMISS_REASON_MAX_CHARS}
        disabled={busy}
        aria-describedby="dismiss-reason-help dismiss-reason-count"
        onChange={(e) => onReasonChange(e.target.value)}
      />
      <div className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
        <p id="dismiss-reason-help" className="min-w-0 break-words">
          Ce motif est conservé avec la recommandation.
        </p>
        <p
          id="dismiss-reason-count"
          aria-live="polite"
          className="shrink-0 tabular-nums"
        >
          {reasonCounter(reason)}
        </p>
      </div>
    </div>
  );
}

interface DismissProps extends ConfirmProps {
  /** Motif saisi (remis à zéro par l'écran à chaque ouverture). */
  reason: string;
  onReasonChange: (value: string) => void;
}

/** Confirmation avant « Rejeter », avec un motif facultatif conservé avec la recommandation. */
export function DismissDialog({
  rec,
  busy,
  error,
  reason,
  onReasonChange,
  onConfirm,
  onCancel,
}: DismissProps) {
  return (
    <Dialog
      open={rec !== null}
      onOpenChange={(open) => !open && onCancel()}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        {rec && (
          <>
            <DialogHeader>
              <DialogTitle>Rejeter cette recommandation ?</DialogTitle>
              <DialogDescription>
                Elle ne sera plus proposée par les prochains passages. Vous
                pourrez la rouvrir à tout moment depuis le filtre « Rejeté, résolu ou en
                échec ».
              </DialogDescription>
            </DialogHeader>
            <Reminder rec={rec} />
            {dismissWarning(rec) && (
              <Alert variant="warning" role="none">
                {dismissWarning(rec)}
              </Alert>
            )}
            <DismissReasonField
              reason={reason}
              busy={busy}
              onReasonChange={onReasonChange}
            />
            <ErrorLine error={error} />
            <SendingNote active={busy} />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
              >
                {exitLabel(busy)}
              </Button>
              <Button
                type="button"
                variant="destructive"
                loading={busy}
                onClick={onConfirm}
              >
                Rejeter
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
