"use client";

/** Boîte de dialogue « Ajouter au désaveu » : choix de la cible, note facultative, rappel de prudence. */
import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { DISAVOW_NOTE_MAX_LENGTH, DISAVOW_WARNING, type DisavowType } from "@/lib/seo/backlinks/disavow";
import { disavowChoices, disavowListUrl, type DisavowEntry, type DisavowTarget } from "./disavow-logic";
import { apiErrorMessage, fetchJson } from "./table-logic";

export function DisavowAddDialog({
  siteId,
  target,
  onClose,
  onAdded,
}: {
  siteId: string;
  /** null = fermée. */
  target: DisavowTarget | null;
  onClose: () => void;
  onAdded: (entry: DisavowEntry) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{target ? <Form key={targetKey(target)} siteId={siteId} target={target} onClose={onClose} onAdded={onAdded} /> : null}</DialogContent>
    </Dialog>
  );
}

const targetKey = (t: DisavowTarget) => (t.kind === "domain" ? `d|${t.domain}` : `l|${t.url}`);

function Form({ siteId, target, onClose, onAdded }: { siteId: string; target: DisavowTarget; onClose: () => void; onAdded: (entry: DisavowEntry) => void }) {
  const choices = disavowChoices(target);
  const groupName = useId();
  const noteId = useId();
  const [type, setType] = useState<DisavowType>(choices[0].type);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = choices.find((c) => c.type === type) ?? choices[0];

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchJson<{ entry: DisavowEntry }>(disavowListUrl(siteId), {
        method: "POST",
        body: { type: chosen.type, value: chosen.value, note: note.trim() || undefined },
      });
      onAdded(res.entry);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Ajouter au désaveu</DialogTitle>
        <DialogDescription>{DISAVOW_WARNING}</DialogDescription>
      </DialogHeader>

      {choices.length > 1 ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Que souhaitez-vous désavouer ?</legend>
          {choices.map((c) => (
            <label key={c.type} className="flex cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60">
              <input type="radio" name={groupName} value={c.type} checked={type === c.type} onChange={() => setType(c.type)} className="mt-1" />
              <span className="min-w-0">
                <span className="block font-medium">{c.label}</span>
                <span className="block text-xs break-all text-muted-foreground">{c.type === "domain" ? `domain:${c.value}` : c.value}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="rounded-md border border-border px-3 py-2 text-sm">
          <span className="block font-medium">Tout le domaine</span>
          <span className="block text-xs break-all text-muted-foreground">domain:{chosen.value}</span>
        </p>
      )}

      <div className="grid gap-1.5">
        <label htmlFor={noteId} className="text-sm font-medium">
          Note (facultative)
        </label>
        <Textarea id={noteId} value={note} onChange={(e) => setNote(e.target.value)} maxLength={DISAVOW_NOTE_MAX_LENGTH} rows={2} placeholder="Par exemple : annuaire de liens payants repéré le 12 octobre" />
        <p className="text-xs text-muted-foreground">Pour vous souvenir pourquoi. Elle figure en commentaire dans le fichier, Google l&apos;ignore.</p>
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <DialogFooter className="gap-2 pointer-coarse:flex-col-reverse">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} Ajouter à la liste
        </Button>
      </DialogFooter>
    </form>
  );
}
