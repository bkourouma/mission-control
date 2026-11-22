"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { changeSiteSuspension } from "../api";
import type { SitePolicyResponse } from "../types";
import { SUSPENSION_REASON_MAX, suspensionCopy } from "./logic";

/** Bouton « Suspendre / Reprendre les fusions » avec sa boîte de confirmation. */
export function SuspensionControl({
  siteId,
  paused,
  archived,
  onChanged,
}: {
  siteId: string;
  paused: boolean;
  archived: boolean;
  onChanged: (resp: SitePolicyResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  // Texte et action figés à l'ouverture : la boîte ne change pas de contenu pendant sa fermeture (quand `paused` bascule).
  const [frozenPaused, setFrozenPaused] = useState(paused);
  const copy = suspensionCopy(frozenPaused);
  const buttonCopy = suspensionCopy(paused);
  const [motif, setMotif] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openDialog = () => {
    setFrozenPaused(paused);
    setMotif("");
    setError(null);
    setOpen(true);
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const resp = await changeSiteSuspension(siteId, frozenPaused ? "reprendre" : "suspendre", frozenPaused ? undefined : motif);
      toast.success(frozenPaused ? "Fusions reprises pour ce site" : "Fusions suspendues pour ce site");
      setOpen(false);
      onChanged(resp);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "L'opération a échoué. Réessayez dans un instant.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button type="button" variant={paused ? "default" : "outline"} className="w-full sm:w-auto pointer-coarse:h-11" disabled={archived} onClick={openDialog}>
        {buttonCopy.buttonLabel}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !o && !busy && setOpen(false)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription>{copy.intro}</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            {copy.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p data-reversibility className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            {copy.reversibility}
          </p>
          {copy.hasReason && (
            <div className="space-y-1.5">
              <Label htmlFor="suspension-motif">Motif (facultatif)</Label>
              <Textarea
                id="suspension-motif"
                value={motif}
                maxLength={SUSPENSION_REASON_MAX}
                disabled={busy}
                rows={3}
                onChange={(e) => setMotif(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Il est conservé avec la suspension, pour vous rappeler pourquoi.</p>
            </div>
          )}
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              Enregistrement en cours…
            </p>
          )}
          {error && (
            <p role="alert" className="break-words text-sm text-destructive">
              {error} Rien n&apos;a été modifié : vous pouvez réessayer.
            </p>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" className="w-full sm:w-auto" disabled={busy} onClick={() => setOpen(false)}>
              Annuler
            </Button>
            <Button type="button" className="w-full sm:w-auto" disabled={busy} onClick={() => void confirm()}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              {copy.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
