"use client";

import { Loader2 } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { cleanLabel } from "@/lib/seo/annotations/schema";
import { ANNOTATION_LABEL_MAX, ANNOTATION_SCOPE_LABELS, ANNOTATION_SCOPES, ANNOTATION_TYPE_LABELS, ANNOTATION_TYPES, ANNOTATION_URL_MAX, type AnnotationScope, type AnnotationType, type ChartAnnotationDto } from "@/lib/seo/annotations/types";
import type { AnnotationBody } from "./annotations-api";

const todayIso = () => new Date().toISOString().slice(0, 10);

/** Contrôles de saisie côté écran (le serveur refait les mêmes) ; renvoie un message ou null. */
export function validateAnnotationForm(form: { date: string; label: string; url: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date) || Number.isNaN(Date.parse(`${form.date}T00:00:00Z`))) return "Indiquez une date valide.";
  const label = cleanLabel(form.label);
  if (!label) return "Le libellé est obligatoire.";
  if (label.length > ANNOTATION_LABEL_MAX) return `Le libellé ne peut pas dépasser ${ANNOTATION_LABEL_MAX} caractères.`;
  const url = form.url.trim();
  if (url) {
    if (url.length > ANNOTATION_URL_MAX) return `Le lien ne peut pas dépasser ${ANNOTATION_URL_MAX} caractères.`;
    if (!/^https?:\/\/\S+$/i.test(url)) return "Le lien doit être une adresse complète commençant par http:// ou https://.";
  }
  return null;
}

/** Dialogue de création (`annotation` absent) ou de modification d'une annotation manuelle. */
export function AnnotationFormDialog({
  open,
  annotation,
  busy,
  onSubmit,
  onClose,
}: {
  open: boolean;
  annotation: ChartAnnotationDto | null;
  busy: boolean;
  onSubmit: (body: AnnotationBody) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (!next && !busy ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        {open ? <Form key={annotation?.id ?? "new"} annotation={annotation} busy={busy} onSubmit={onSubmit} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Form({ annotation, busy, onSubmit, onClose }: { annotation: ChartAnnotationDto | null; busy: boolean; onSubmit: (body: AnnotationBody) => void; onClose: () => void }) {
  const ids = { date: useId(), type: useId(), label: useId(), url: useId(), scope: useId(), error: useId(), help: useId() };
  const [date, setDate] = useState(annotation?.date ?? todayIso());
  const [type, setType] = useState<AnnotationType>(annotation?.type ?? "manual");
  const [label, setLabel] = useState(annotation?.label ?? "");
  const [url, setUrl] = useState(annotation?.url ?? "");
  const [scope, setScope] = useState<AnnotationScope>(annotation?.scope ?? "site");
  const [error, setError] = useState<string | null>(null);

  function submit() {
    const problem = validateAnnotationForm({ date, label, url });
    setError(problem);
    if (problem) return;
    onSubmit({ date, type, label: cleanLabel(label), url: url.trim() || null, scope });
  }

  const labelClass = "text-xs text-muted-foreground";
  return (
    <>
      <DialogHeader>
        <DialogTitle>{annotation ? "Modifier l'annotation" : "Ajouter une annotation"}</DialogTitle>
        <DialogDescription>Un repère s&apos;affiche sur les courbes à la date choisie, avec le texte saisi au survol.</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor={ids.date} className={labelClass}>
              Date
            </label>
            <Input id={ids.date} type="date" required value={date} onChange={(e) => setDate(e.target.value)} className="pointer-coarse:h-10" />
          </div>
          <div className="space-y-1">
            <label htmlFor={ids.type} className={labelClass}>
              Type
            </label>
            <NativeSelect id={ids.type} value={type} onChange={(e) => setType(e.target.value as AnnotationType)} className="w-full">
              {ANNOTATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ANNOTATION_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="space-y-1">
          <label htmlFor={ids.label} className={labelClass}>
            Libellé ({ANNOTATION_LABEL_MAX} caractères au plus)
          </label>
          <Input
            id={ids.label}
            required
            value={label}
            maxLength={ANNOTATION_LABEL_MAX + 20}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Refonte de la page d'accueil"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? ids.error : undefined}
            className="pointer-coarse:h-10"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor={ids.url} className={labelClass}>
            Lien (facultatif)
          </label>
          <Input id={ids.url} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" className="pointer-coarse:h-10" />
        </div>
        <div className="space-y-1">
          <label htmlFor={ids.scope} className={labelClass}>
            Portée
          </label>
          <NativeSelect id={ids.scope} value={scope} onChange={(e) => setScope(e.target.value as AnnotationScope)} className="w-full" aria-describedby={ids.help}>
            {ANNOTATION_SCOPES.map((s) => (
              <option key={s} value={s}>
                {ANNOTATION_SCOPE_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
          <p id={ids.help} className="text-xs text-muted-foreground">
            « Tous les sites » affiche le repère sur les courbes de chaque site, par exemple pour une mise à jour de Google.
          </p>
        </div>
        <FieldError id={ids.error}>{error}</FieldError>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null} {annotation ? "Enregistrer" : "Ajouter"}
          </Button>
        </div>
      </form>
    </>
  );
}
