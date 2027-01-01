"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet, useMounted } from "@/components/use-element-actions";
import { Check, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { parseRepos } from "@/components/projects/board-logic";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { PROJECT_COLORS, useInvalidateProjects } from "@/lib/kanban-hooks";
import type { ProjectSummaryDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const COLOR_NAMES: Record<string, string> = { "#6366f1": "Indigo", "#22c55e": "Vert", "#f59e0b": "Orange", "#ec4899": "Rose", "#06b6d4": "Turquoise", "#a855f7": "Violet", "#ef4444": "Rouge", "#84cc16": "Citron vert" };

export function ProjectColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Couleur du projet">
      {PROJECT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={COLOR_NAMES[c] ?? c}
          title={COLOR_NAMES[c]}
          onClick={() => onChange(c)}
          style={{ backgroundColor: c }}
          className={cn("flex size-8 items-center justify-center rounded-full outline-none ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11", value === c && "ring-2 ring-foreground")}
        >
          {/* La sélection se voit aussi sans la couleur. */}
          {value === c && (
            <span aria-hidden className="flex size-5 items-center justify-center rounded-full bg-popover text-popover-foreground">
              <Check className="size-3.5" />
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Création (sans `project`) ou modification / suppression d'un projet. */
export function ProjectDialog({
  open,
  onOpenChange,
  project,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  project?: ProjectSummaryDto | null;
  onSaved?: (p: ProjectSummaryDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Contenu démonté à la fermeture : le formulaire repart d'un état propre à chaque ouverture. */}
        <ProjectForm project={project ?? null} onClose={() => onOpenChange(false)} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  );
}

function ProjectForm({ project, onClose, onSaved }: { project: ProjectSummaryDto | null; onClose: () => void; onSaved?: (p: ProjectSummaryDto) => void }) {
  const invalidate = useInvalidateProjects();
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [color, setColor] = useState(project?.color ?? PROJECT_COLORS[0]);
  const [status, setStatus] = useState(project?.status ?? "ACTIVE");
  const [reposText, setReposText] = useState(project?.repos.map((r) => r.fullName).join("\n") ?? "");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; repos?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const key = project ? `project:${project.id}` : undefined;
  const deleting = useElementBusy(key);
  useElementSheet(key, onClose);
  const mounted = useMounted();

  const save = async () => {
    // Un dépôt par ligne (les espaces, virgules et points-virgules séparent aussi) ; le serveur valide et normalise.
    const { repos, invalid } = parseRepos(reposText);
    const next = {
      name: name.trim() ? undefined : "Donnez un nom au projet.",
      repos: invalid.length ? `Dépôt non reconnu : « ${invalid.join(" », « ")} ». Écrivez proprietaire/depot ou collez son adresse GitHub.` : undefined,
    };
    setErrors(next);
    if (next.name || next.repos) {
      document.getElementById(next.name ? "p-name" : "p-repos")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = { name, description: description.trim() || (project ? null : undefined), color, ...(project ? { status, repos } : repos.length ? { repos } : {}) };
      const saved = project
        ? await api<ProjectSummaryDto>(`/api/projects/${project.id}`, { method: "PATCH", body })
        : await api<ProjectSummaryDto>("/api/projects", { method: "POST", body });
      invalidate(saved.id);
      toast.success(project ? "Projet mis à jour" : `Projet « ${saved.name} » créé`);
      // Fenêtre déjà fermée : ni redirection, ni fermeture d'une fenêtre ouverte depuis.
      if (mounted.current) {
        onSaved?.(saved);
        onClose();
      }
    } catch (err) {
      setError((err as Error).message);
      toast.error(project ? "Le projet n'a pas été enregistré" : "Le projet n'a pas été créé");
    } finally {
      setBusy(false);
    }
  };

  /** Lancé par la fenêtre de confirmation, qui affiche elle-même un échec. */
  const remove = async () => {
    if (!project || !key) return;
    await elementActions.run(key, () => api(`/api/projects/${project.id}`, { method: "DELETE" }));
    invalidate();
    toast.success(`Projet « ${project.name} » supprimé`);
    elementActions.leave(key); // ferme la fenêtre et quitte le tableau seulement s'ils sont encore affichés
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{project ? "Modifier le projet" : "Nouveau projet"}</DialogTitle>
        <DialogDescription>{project ? "Le nom, les dépôts, la couleur et l'état du projet." : "Un projet regroupe des tâches dans un tableau Kanban (des colonnes, de « À faire » à « Terminé »)."}</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="p-name">Nom <span aria-hidden className="text-urgent">*</span></Label>
          <Input
            id="p-name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setErrors((x) => ({ ...x, name: undefined }));
            }}
            maxLength={80}
            placeholder="Lancement boutique en ligne"
            autoFocus
            aria-required
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? "p-name-error" : undefined}
          />
          <FieldError id="p-name-error">{errors.name}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-desc">Description (facultatif)</Label>
          <Textarea id="p-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-repos">Dépôts GitHub (facultatif)</Label>
          <Textarea
            id="p-repos"
            value={reposText}
            onChange={(e) => {
              setReposText(e.target.value);
              setErrors((x) => ({ ...x, repos: undefined }));
            }}
            rows={2}
            placeholder="proprietaire/depot"
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={!!errors.repos}
            aria-describedby={errors.repos ? "p-repos-error p-repos-help" : "p-repos-help"}
            className="font-mono"
          />
          <FieldError id="p-repos-error">{errors.repos}</FieldError>
          <p id="p-repos-help" className="type-caption text-muted-foreground">
            Un « dépôt » est le dossier du code sur GitHub : un par ligne (nom ou adresse). L&apos;assistant OpenClaw y relève les commits (modifications enregistrées), les PR (modifications à relire) et la CI (vérifications automatiques).
          </p>
        </div>
        <div className="space-y-1.5">
          <Label id="p-color-label">Couleur</Label>
          <ProjectColorPicker value={color} onChange={setColor} />
        </div>
        {project && (
          <div className="space-y-1.5">
            <Label htmlFor="p-status">État</Label>
            <NativeSelect id="p-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="ACTIVE">Actif</option>
              <option value="PAUSED">En pause</option>
              <option value="DONE">Terminé (archivé)</option>
            </NativeSelect>
          </div>
        )}
        {error && (
          <Alert variant="error" title={project ? "Enregistrement impossible" : "Création impossible"}>
            {error}
          </Alert>
        )}
        <DialogFooter className="items-stretch sm:items-center sm:justify-between">
          {project ? (
            <Button type="button" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirmDelete(true)}>
              <Trash2 data-icon="inline-start" /> Supprimer
            </Button>
          ) : (
            <span />
          )}
          <span className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="outline" onClick={onClose}>
              Annuler
            </Button>
            <Button type="submit" loading={busy}>
              {project ? "Enregistrer" : "Créer le projet"}
            </Button>
          </span>
        </DialogFooter>
      </form>
      {/* Hors du <form> : une touche frappée dans la confirmation ne doit pas remonter jusqu'à lui. */}
      {project && (
        <ConfirmDialog
          destructive
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title="Supprimer ce projet ?"
          description={`« ${project.name} » et toutes ses tâches seront supprimés définitivement.`}
          confirmLabel="Supprimer le projet"
          errorMessage={failureMessage("La suppression du projet a échoué.")}
          confirmDisabled={deleting}
          onConfirm={remove}
        >
          {deleting && (
            <p role="status" className="type-caption text-muted-foreground">
              La suppression de ce projet est en cours.
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
