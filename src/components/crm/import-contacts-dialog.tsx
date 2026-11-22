"use client";

import { CheckCircle2, Download, FileUp, Loader2 } from "lucide-react";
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

const TEMPLATE_CSV =
  "Prénom;Nom;Email;Téléphone;Société;Fonction;Ville;Pays;Étiquettes;Notes\n" +
  "Awa;Koné;awa@exemple.com;0708091011;Immo SA;Directrice;Abidjan;Côte d'Ivoire;salon;Rencontrée au salon\n";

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
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<ImportResultDto | null>(null);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setResult(null);
      setCsvText("");
      setParsed(null);
      setFileName("");
    }
    onOpenChange(next);
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob(["﻿" + TEMPLATE_CSV], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "modele-import-prospects.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = (evt.target?.result as string) ?? "";
      setCsvText(text);
      setParsed(parseContactsCsv(text));
    };
    reader.onerror = () => toast.error("Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un CSV.");
    reader.readAsText(file);
  };

  const onTextChange = (text: string) => {
    setCsvText(text);
    setFileName("");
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
      setResult(res);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {result ? (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="size-5 text-ok" /> Import terminé
              </DialogTitle>
              <DialogDescription>Voici le résultat de l&apos;import.</DialogDescription>
            </DialogHeader>
            <ul className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-sm" role="status">
              <li>
                <strong className="tabular-nums">{result.created}</strong> prospect(s) créé(s)
              </li>
              <li>
                <strong className="tabular-nums">{result.duplicates}</strong> doublon(s) ignoré(s)
              </li>
              {result.addedToEvent > 0 && (
                <li>
                  <strong className="tabular-nums">{result.addedToEvent}</strong> invité(s) ajouté(s) à l&apos;événement
                </li>
              )}
              {result.invalid.length > 0 && (
                <li className="text-destructive">
                  <strong className="tabular-nums">{result.invalid.length}</strong> ligne(s) refusée(s)
                  <ul className="mt-1 max-h-24 list-disc overflow-y-auto pl-5 text-xs">
                    {result.invalid.map((r) => (
                      <li key={r.line}>
                        Ligne {r.line} : {r.reason}
                      </li>
                    ))}
                  </ul>
                </li>
              )}
            </ul>
            <DialogFooter>
              <Button type="button" onClick={() => handleOpenChange(false)} className="pointer-coarse:h-10">
                Terminer
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <FileUp className="size-5 text-primary" />
                Importer des prospects (CSV)
              </DialogTitle>
              <DialogDescription>
                Importez des contacts rencontrés lors d&apos;un salon, d&apos;un événement ou exportés d&apos;un autre outil. Étapes : 1) choisissez l&apos;origine, 2) ajoutez votre fichier ou collez les lignes, 3) vérifiez l&apos;aperçu, 4) importez.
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
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="imp-file" className="text-sm font-medium">
                  Fichier CSV ou texte copié/collé
                </label>
                <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate} className="pointer-coarse:h-10">
                  <Download data-icon="inline-start" /> Télécharger le modèle
                </Button>
              </div>
              <p className="mb-2 text-xs text-muted-foreground">
                La première ligne contient les en-têtes (Prénom, Nom, Email, Téléphone, Société, Fonction, Ville, Pays, Étiquettes, Notes). Seul le prénom ou l&apos;e-mail est indispensable.
              </p>
              <div className="mb-2 flex items-center gap-2">
                <Input id="imp-file" type="file" accept=".csv,text/csv" onChange={onFileChange} className="cursor-pointer pointer-coarse:h-10" />
              </div>
              {fileName && <p className="mb-2 text-xs text-muted-foreground">Fichier chargé : {fileName}</p>}
              <Textarea
                id="imp-text"
                aria-label="Contenu CSV à importer"
                rows={5}
                placeholder="Prénom;Nom;Email;Téléphone;Société;Ville&#10;Awa;Koné;awa@exemple.com;0708091011;Immo SA;Abidjan"
                value={csvText}
                onChange={(e) => onTextChange(e.target.value)}
                className="font-mono text-xs"
              />
            </div>

            {parsed && (
              <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs" aria-live="polite">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">Aperçu avant import :</span>
                  <span className="text-muted-foreground">{validContacts.length} contact(s) prêt(s)</span>
                </div>
                <div className="text-muted-foreground">
                  Colonnes reconnues : <span className="font-mono text-foreground">{parsed.recognized.join(", ") || "aucune"}</span>
                </div>
                {parsed.unrecognized.length > 0 && (
                  <div className="text-muted-foreground">
                    Colonnes ignorées : <span className="font-mono">{parsed.unrecognized.join(", ")}</span>
                  </div>
                )}
                {validContacts.length > 0 ? (
                  <div className="overflow-x-auto rounded-md border border-border bg-background">
                    <table className="w-full text-left text-[11px]">
                      <caption className="sr-only">Aperçu des premiers contacts</caption>
                      <thead className="text-muted-foreground">
                        <tr>
                          <th scope="col" className="px-2 py-1">Prénom</th>
                          <th scope="col" className="px-2 py-1">Nom</th>
                          <th scope="col" className="px-2 py-1">E-mail</th>
                          <th scope="col" className="px-2 py-1">Téléphone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/60">
                        {validContacts.slice(0, 5).map((c, i) => (
                          <tr key={i}>
                            <td className="px-2 py-1">{c.firstName}</td>
                            <td className="px-2 py-1">{c.lastName ?? ""}</td>
                            <td className="px-2 py-1">{c.email ?? ""}</td>
                            <td className="px-2 py-1">{c.phone ?? ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {validContacts.length > 5 && <p className="px-2 py-1 text-muted-foreground">… et {validContacts.length - 5} autre(s)</p>}
                  </div>
                ) : (
                  <p className="text-destructive">Aucun contact valide détecté. Vérifiez la ligne d&apos;en-têtes et le séparateur (; ou ,).</p>
                )}
                {parsed.rows.some((r) => r.error) && (
                  <div className="max-h-20 overflow-y-auto font-mono text-[11px] text-destructive">
                    {parsed.rows
                      .filter((r) => r.error)
                      .map((r, idx) => (
                        <div key={idx}>
                          Ligne {r.line} : {r.error}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={busy} className="pointer-coarse:h-10">
                Annuler
              </Button>
              <Button type="submit" disabled={busy || validContacts.length === 0} className="pointer-coarse:h-10">
                {busy && <Loader2 className="animate-spin" data-icon="inline-start" />}
                Importer {validContacts.length > 0 ? `(${validContacts.length})` : ""}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
