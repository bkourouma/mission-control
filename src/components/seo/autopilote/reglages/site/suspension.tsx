"use client";

import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useActionLock, useShownRef } from "@/components/seo/actions/action-lock";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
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

  const lock = useActionLock();
  const shown = useShownRef(open);

  const openDialog = () => {
    setFrozenPaused(paused);
    setMotif("");
    setError(null);
    setOpen(true);
  };

  const confirm = async () => {
    if (!lock.acquire()) return;
    setBusy(true);
    setError(null);
    try {
      const resp = await changeSiteSuspension(siteId, frozenPaused ? "reprendre" : "suspendre", frozenPaused ? undefined : motif);
      toast.success(frozenPaused ? "Fusions reprises pour ce site" : "Fusions suspendues pour ce site");
      setOpen(false);
      onChanged(resp);
    } catch (err) {
      const message = messageEchec(err, "L'opération a échoué. Réessayez dans un instant.");
      if (shown.current) setError(message);
      else toast.error(`${frozenPaused ? "Les fusions n'ont pas été reprises" : "Les fusions n'ont pas été suspendues"} : ${message}`);
    } finally {
      lock.release();
      setBusy(false);
    }
  };

  return (
    <>
      <Button type="button" variant={paused ? "default" : "outline"} className="w-full sm:w-auto" disabled={archived} loading={busy} onClick={openDialog}>
        {buttonCopy.buttonLabel}
      </Button>
      <p className="max-w-prose text-sm text-muted-foreground">
        {paused
          ? "Concerne ce site seulement : les modifications vérifiées pourront de nouveau être mises en ligne sans vous. Une confirmation vous sera demandée."
          : "Concerne ce site seulement : plus rien n'y serait mis en ligne sans vous, les propositions et les vérifications continuent. Une confirmation vous sera demandée."}
      </p>
      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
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
          <SendingNote active={busy} />
          {error && (
            <p role="alert" className="break-words text-sm text-destructive">
              {error} Rien n&apos;a été modifié : vous pouvez réessayer.
            </p>
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
              {exitLabel(busy)}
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
