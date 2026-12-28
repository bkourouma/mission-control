"use client";

import { CheckCircle2, Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { compte } from "@/components/crm/crm-format";
import { Field } from "@/components/crm/parts";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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

  const submit = async () => {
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

      toast.success(`${compte(res.created, "contact importé", "contacts importés")}, ${compte(res.duplicates, "doublon évité", "doublons évités")}`);
      if (res.addedToEvent > 0) {
        toast.info(`${compte(res.addedToEvent, "invité ajouté", "invités ajoutés")} à l'événement`);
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
      <DialogContent className="sm:max-w-2xl">
        {result ? (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 aria-hidden className="size-5 text-success" /> Import terminé
              </DialogTitle>
              <DialogDescription>Voici le résultat de l&apos;import.</DialogDescription>
            </DialogHeader>
            <ul className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-sm" role="status">
              <li>
                <strong className="tabular-nums">{result.created}</strong> {result.created > 1 ? "prospects créés" : "prospect créé"}
              </li>
              <li>
                <strong className="tabular-nums">{result.duplicates}</strong> {result.duplicates > 1 ? "doublons ignorés" : "doublon ignoré"}
              </li>
              {result.addedToEvent > 0 && (
                <li>
                  <strong className="tabular-nums">{result.addedToEvent}</strong> {result.addedToEvent > 1 ? "invités ajoutés" : "invité ajouté"} à l&apos;événement
                </li>
              )}
              {result.invalid.length > 0 && (
                <li className="text-destructive">
                  <strong className="tabular-nums">{result.invalid.length}</strong> {result.invalid.length > 1 ? "lignes refusées" : "ligne refusée"}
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
              <Button type="button" onClick={() => handleOpenChange(false)}>
                Terminer
              </Button>
            </DialogFooter>
          </div>
        ) : (
          // Pas d'import par la touche Entrée : il demande un clic sur son bouton.
          <form onSubmit={(e) => e.preventDefault()} className="min-w-0 space-y-5">
            <DialogHeader>
              <DialogTitle>Importer des prospects (CSV)</DialogTitle>
              <DialogDescription>
                Ajoutez en une fois des contacts rencontrés lors d&apos;un salon ou exportés d&apos;un autre outil. Rien n&apos;est importé tant que vous n&apos;avez pas cliqué sur « Importer ».
              </DialogDescription>
            </DialogHeader>

            <section aria-labelledby="imp-step-file" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="imp-step-file" className="type-card-title">
                  1. Choisir le fichier ou coller les lignes
                </h3>
                <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>
                  <Download data-icon="inline-start" /> Télécharger le modèle
                </Button>
              </div>
              <p id="imp-help" className="type-caption text-muted-foreground">
                La première ligne contient les en-têtes (Prénom, Nom, Email, Téléphone, Société, Fonction, Ville, Pays, Étiquettes, Notes). Seul le prénom ou l&apos;e-mail est indispensable.
              </p>
              <Label htmlFor="imp-file">Fichier CSV</Label>
              <Input id="imp-file" type="file" accept=".csv,text/csv" onChange={onFileChange} aria-describedby="imp-help" className="cursor-pointer" />
              {fileName && <p className="type-caption text-muted-foreground">Fichier chargé : {fileName}</p>}
              <Label htmlFor="imp-text">Ou collez les lignes ici</Label>
              <Textarea
                id="imp-text"
                aria-label="Contenu CSV à importer"
                rows={4}
                placeholder="Prénom;Nom;Email;Téléphone;Société;Ville&#10;Awa;Koné;awa@exemple.com;0708091011;Immo SA;Abidjan"
                value={csvText}
                onChange={(e) => onTextChange(e.target.value)}
                className="font-mono"
              />
            </section>

            <section aria-labelledby="imp-step-origin" className="space-y-2">
              <h3 id="imp-step-origin" className="type-card-title">
                2. Dire d&apos;où ils viennent
              </h3>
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
            </section>

            <section aria-labelledby="imp-step-check" className="space-y-2" aria-live="polite">
              <h3 id="imp-step-check" className="type-card-title">
                3. Vérifier, puis importer
              </h3>
              {!parsed ? (
                <p className="type-caption text-muted-foreground">L&apos;aperçu s&apos;affiche ici dès que vous avez choisi un fichier ou collé des lignes.</p>
              ) : (
                <>
                  <p className="type-caption text-muted-foreground">
                    Colonnes reconnues : <span className="text-foreground">{parsed.recognized.join(", ") || "aucune"}</span>
                    {parsed.unrecognized.length > 0 && <> · Colonnes ignorées : {parsed.unrecognized.join(", ")}</>}
                  </p>
                  {validContacts.length > 0 ? (
                    <>
                      <Table mobileCards density="compact">
                        <TableCaption className="sr-only">Aperçu des premiers contacts</TableCaption>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Prénom</TableHead>
                            <TableHead>Nom</TableHead>
                            <TableHead>E-mail</TableHead>
                            <TableHead>Téléphone</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {validContacts.slice(0, 5).map((c, i) => (
                            <TableRow key={i}>
                              <TableCell label="Prénom">{c.firstName}</TableCell>
                              <TableCell label="Nom">{c.lastName ?? ""}</TableCell>
                              <TableCell label="E-mail">{c.email ?? ""}</TableCell>
                              <TableCell label="Téléphone">{c.phone ?? ""}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                      {validContacts.length > 5 && <p className="type-caption text-muted-foreground">… et {compte(validContacts.length - 5, "autre", "autres")}</p>}
                    </>
                  ) : (
                    <Alert variant="error">Aucun contact valide détecté. Vérifiez la ligne d&apos;en-têtes et le séparateur (; ou ,).</Alert>
                  )}
                  {parsed.rows.some((r) => r.error) && (
                    <ul className="type-caption max-h-24 overflow-y-auto text-destructive">
                      {parsed.rows
                        .filter((r) => r.error)
                        .map((r, idx) => (
                          <li key={idx}>
                            Ligne {r.line} : {r.error}
                          </li>
                        ))}
                    </ul>
                  )}
                  {validContacts.length > 0 && (
                    <Alert variant="info" role="none" title={compte(validContacts.length, "contact prêt", "contacts prêts")}>
                      Source : {SOURCE_LABEL[source]}
                      {sourceDetail && ` (${sourceDetail})`}
                      {tags && ` · Étiquettes : ${tags}`} · Événement : {events.data?.events.find((ev) => ev.id === eventId)?.title ?? (eventId ? "sélectionné" : "aucun")}. Les doublons sont ignorés.
                    </Alert>
                  )}
                </>
              )}
            </section>

            <DialogFooter className="sticky -bottom-4 z-10 flex-row justify-end bg-popover max-sm:*:flex-1">
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={busy}>
                Annuler
              </Button>
              <Button type="button" onClick={() => void submit()} loading={busy} disabled={validContacts.length === 0}>
                Importer {validContacts.length > 0 ? `(${validContacts.length})` : ""}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
