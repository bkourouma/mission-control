"use client";

/** Modification de la note d'une entrée de la liste de désaveu. */
import { Loader2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { DISAVOW_NOTE_MAX_LENGTH } from "@/lib/seo/backlinks/disavow";
import { disavowEntryUrl, type DisavowEntry } from "./disavow-logic";
import { apiErrorMessage, fetchJson } from "./table-logic";

export function DisavowNoteDialog({ siteId, entry, onClose, onSaved }: { siteId: string; entry: DisavowEntry | null; onClose: () => void; onSaved: (entry: DisavowEntry) => void }) {
  return (
    <Dialog open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{entry ? <Form key={entry.id} siteId={siteId} entry={entry} onClose={onClose} onSaved={onSaved} /> : null}</DialogContent>
    </Dialog>
  );
}

function Form({ siteId, entry, onClose, onSaved }: { siteId: string; entry: DisavowEntry; onClose: () => void; onSaved: (entry: DisavowEntry) => void }) {
  const noteId = useId();
  const [note, setNote] = useState(entry.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchJson<{ entry: DisavowEntry }>(disavowEntryUrl(siteId, entry.id), { method: "PATCH", body: { note: note.trim() || null } });
      onSaved(res.entry);
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Modifier la note</DialogTitle>
        <DialogDescription className="break-all">{entry.type === "domain" ? `domain:${entry.value}` : entry.value}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor={noteId} className="text-sm font-medium">
          Note (facultative)
        </label>
        <Textarea id={noteId} value={note} onChange={(e) => setNote(e.target.value)} maxLength={DISAVOW_NOTE_MAX_LENGTH} rows={3} />
        <p className="text-xs text-muted-foreground">La note figure en commentaire dans le fichier ; Google l&apos;ignore.</p>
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
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} Enregistrer
        </Button>
      </DialogFooter>
    </form>
  );
}
