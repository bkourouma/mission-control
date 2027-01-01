"use client";

import { ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { formatLongDate } from "@/components/seo/ui/format";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ANNOTATION_SCOPE_LABELS, ANNOTATION_TYPE_LABELS, CORRELATION_NOTICE, type ChartAnnotationDto } from "@/lib/seo/annotations/types";
import { annotationErrorMessage, createAnnotationRequest, deleteAnnotationRequest, updateAnnotationRequest, type AnnotationBody } from "./annotations-api";
import { AnnotationFormDialog } from "./annotation-form-dialog";

export const GOOGLE_UPDATE_NOTE = "Les mises à jour de Google se saisissent à la main : aucune date n'est ajoutée pour vous. Choisissez le type « Mise à jour Google » et la portée « Tous les sites » pour la voir sur chaque courbe.";

const VISIBLE_COUNT = 4;

/** Liste des annotations (manuelles, puis événements automatiques en lecture seule) avec création, modification et suppression. */
export function AnnotationsPanel({ siteId, annotations, readOnly = false, className }: { siteId: string; annotations: ChartAnnotationDto[]; readOnly?: boolean; className?: string }) {
  const router = useRouter();
  const [form, setForm] = useState<{ annotation: ChartAnnotationDto | null } | null>(null);
  const [removing, setRemoving] = useState<ChartAnnotationDto | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, success: string): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      router.refresh();
      return true;
    } catch (err) {
      toast.error(annotationErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(body: AnnotationBody) {
    const editing = form?.annotation ?? null;
    const ok = await run(() => (editing ? updateAnnotationRequest(siteId, editing.id, body) : createAnnotationRequest(siteId, body)), editing ? "Annotation modifiée" : "Annotation ajoutée");
    if (ok) setForm(null);
  }

  /** Sans `run` : un échec remonte à la confirmation, seule à l'afficher. */
  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await deleteAnnotationRequest(siteId, removing.id);
      toast.success("Annotation supprimée");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const visibles = annotations.slice(0, VISIBLE_COUNT);
  const suite = annotations.slice(VISIBLE_COUNT);
  const ligne = (a: ChartAnnotationDto) => (
    <li key={a.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-medium break-words">
          {a.url ? (
            <a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline focus-visible:underline">
              {a.label}
              <ExternalLink className="size-3 shrink-0" aria-hidden />
              <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
            </a>
          ) : (
            a.label
          )}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          <time dateTime={a.date}>{formatLongDate(a.date)}</time>
          {" · "}
          {ANNOTATION_TYPE_LABELS[a.type]}
          {a.scope === "all" ? ` · ${ANNOTATION_SCOPE_LABELS.all}` : ""}
          {a.source === "automatic" ? " · ajouté automatiquement" : a.source === "autopilot" ? " · ajouté par l'Agent SEO" : ""}
        </p>
      </div>
      {a.editable && !readOnly ? (
        <div className="flex shrink-0 gap-1">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setForm({ annotation: a })} aria-label={`Modifier l'annotation « ${a.label} »`}>
            <Pencil data-icon="inline-start" /> Modifier
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(a)} aria-label={`Supprimer l'annotation « ${a.label} »`}>
            <Trash2 data-icon="inline-start" /> Supprimer
          </Button>
        </div>
      ) : null}
    </li>
  );

  return (
    <section aria-label="Annotations" className={className ?? "relative min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4"}>
      <SectionHeader
        as="h2"
        title="Annotations"
        description="Des repères datés : mise en ligne, mise à jour de Google, nouveau contenu. Ils sont marqués sur les courbes."
        actions={
          <>
            <InfoTip label="Mises à jour de Google" text={GOOGLE_UPDATE_NOTE} />
            {readOnly ? null : (
              <Button type="button" variant="outline" size="sm" onClick={() => setForm({ annotation: null })}>
                <Plus data-icon="inline-start" /> Ajouter une annotation
              </Button>
            )}
          </>
        }
      />
      <p className="text-xs font-medium text-muted-foreground">{CORRELATION_NOTICE}</p>

      {annotations.length === 0 ? (
        <EmptyState title="Aucune annotation sur cette période" description="Ajoutez un repère pour retrouver plus tard ce qui s'est passé à une date donnée." />
      ) : (
        <>
          <ul className="divide-y divide-border rounded-lg border border-border">{visibles.map(ligne)}</ul>
          {suite.length > 0 ? (
            <details>
              <summary className="cursor-pointer py-1 text-sm text-muted-foreground pointer-coarse:py-2.5">Voir les annotations plus anciennes ({suite.length})</summary>
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border">{suite.map(ligne)}</ul>
            </details>
          ) : null}
        </>
      )}

      <AnnotationFormDialog open={form !== null} annotation={form?.annotation ?? null} busy={busy} onSubmit={(body) => void submit(body)} onClose={() => setForm(null)} />

      <ConfirmDialog
        destructive
        open={removing !== null}
        onOpenChange={(open) => (open ? undefined : setRemoving(null))}
        title="Supprimer cette annotation ?"
        description={removing ? `« ${removing.label} » ne sera plus marquée sur les courbes${removing.scope === "all" ? ", pour aucun site" : ""}. Cette action est définitive.` : "Cette action est définitive."}
        confirmLabel="Supprimer"
        errorMessage={(err) => `La suppression de l'annotation a échoué. ${annotationErrorMessage(err)}`}
        onConfirm={remove}
      />
    </section>
  );
}
