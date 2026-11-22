"use client";

import { FileUp, Loader2, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Field } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { CONTACT_SOURCES, parseContactsCsv, SOURCE_LABEL, type ContactSourceKey, type ImportedContact } from "@/lib/crm/core";
import type { ImportResultDto } from "@/lib/crm/dto";
import { useEvents, useInvalidateCrm } from "@/lib/crm-hooks";

export function ImportContactsDialog({
  open,
  onOpenChange,
  initialEventId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialEventId?: string;
}) {
  const events = useEvents("all");
  const invalidate = useInvalidateCrm();
  const [source, setSource] = useState<ContactSourceKey>("EVENT");
  const [sourceDetail, setSourceDetail] = useState("");
  const [tags, setTags] = useState("");
  const [eventId, setEventId] = useState(initialEventId ?? "");
  const [csvText, setCsvText] = useState("");
  const [parsed, setParsed] = useState<ReturnType<typeof parseContactsCsv> | null>(null);
  const [busy, setBusy] = useState(false);

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = (evt.target?.result as string) ?? "";
      setCsvText(text);
      setParsed(parseContactsCsv(text));
    };
    reader.readAsText(file);
  };

  const onTextChange = (text: string) => {
    setCsvText(text);
    if (text.trim().length > 0) {
      setParsed(parseContactsCsv(text));
    } else {
      setParsed(null);
    }
  };

  const validContacts = (parsed?.rows ?? []).filter((r): r is { line: number; contact: ImportedContact } => r.contact !== null).map((r) => r.contact);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (validContacts.length === 0) {
      toast.error("Aucun contact valide à importer");
      return;
    }
    setBusy(true);
    try {
      const res = await api<ImportResultDto>("/api/crm/contacts/import", {
        method: "POST",
        body: {
          contacts: validContacts,
          source,
          sourceDetail: sourceDetail || null,
          tags: tags || null,
          eventId: eventId || null,
        },
      });

      toast.success(`${res.created} contact(s) importé(s), ${res.duplicates} doublon(s) évité(s)`);
      if (res.addedToEvent > 0) {
        toast.info(`${res.addedToEvent} invité(s) ajouté(s) à l'événement`);
      }
      invalidate();
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileUp className="size-5 text-primary" />
              Importer des prospects (CSV)
            </DialogTitle>
            <DialogDescription>
              Importe des contacts rencontrés lors d&apos;un salon, d&apos;un événement ou exportés d&apos;un autre outil.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Source" htmlFor="imp-source">
              <NativeSelect id="imp-source" value={source} onChange={(e) => setSource(e.target.value as ContactSourceKey)}>
                {CONTACT_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABEL[s]}
                  </option>
                ))}
              </NativeSelect>
            </Field>

            <Field label="Où les avez-vous vus ?" htmlFor="imp-sourceDetail" hint="Ex. « Salon Immo 2026, Hôtel Ivoire »">
              <Input id="imp-sourceDetail" value={sourceDetail} onChange={(e) => setSourceDetail(e.target.value)} maxLength={300} />
            </Field>

            <Field label="Étiquettes à ajouter" htmlFor="imp-tags" hint="Séparées par des virgules">
              <Input id="imp-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="salon, vip, abidjan" />
            </Field>

            <Field label="Inscrire directement à un événement" htmlFor="imp-eventId">
              <NativeSelect id="imp-eventId" value={eventId} onChange={(e) => setEventId(e.target.value)}>
                <option value="">Aucun événement</option>
                {(events.data?.events ?? []).map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title} ({ev.venueName})
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>

          <div>
            <label htmlFor="imp-file" className="text-sm font-medium mb-1 block">Fichier CSV</label>
            <div className="flex gap-2 mb-2 items-center">
              <Input id="imp-file" type="file" accept=".csv,text/csv" onChange={onFileChange} className="cursor-pointer" />
            </div>
            <Textarea
              aria-label="Texte CSV copié/collé"
              rows={5}
              placeholder="Prénom;Nom;Email;Téléphone;Société;Ville&#10;Awa;Koné;awa@exemple.com;0708091011;Immo SA;Abidjan"
              value={csvText}
              onChange={(e) => onTextChange(e.target.value)}
              className="font-mono text-xs"
            />
          </div>

          {parsed && (
            <div className="rounded-lg border border-border p-3 text-xs space-y-2 bg-muted/30">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Aperçu de l&apos;analyse CSV :</span>
                <span className="text-muted-foreground">{validContacts.length} contact(s) prêt(s)</span>
              </div>
              <div className="text-muted-foreground">
                Colonnes reconnues : <span className="text-foreground font-mono">{parsed.recognized.join(", ") || "aucune"}</span>
              </div>
              {parsed.unrecognized.length > 0 && (
                <div className="text-muted-foreground">
                  Colonnes ignorées : <span className="font-mono">{parsed.unrecognized.join(", ")}</span>
                </div>
              )}
              {parsed.rows.some((r) => r.error) && (
                <div className="text-destructive font-mono text-[11px] max-h-20 overflow-y-auto">
                  {parsed.rows.filter((r) => r.error).map((r, idx) => (
                    <div key={idx}>Ligne {r.line} : {r.error}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Annuler
            </Button>
            <Button type="submit" disabled={busy || validContacts.length === 0}>
              {busy && <Loader2 className="animate-spin" data-icon="inline-start" />}
              Importer {validContacts.length > 0 ? `(${validContacts.length})` : ""}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
