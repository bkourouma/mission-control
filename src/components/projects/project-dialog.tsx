"use client";

import { Loader2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
          className={cn("size-7 rounded-full outline-none ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-10", value === c && "ring-2 ring-foreground")}
        />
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
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  project?: ProjectSummaryDto | null;
  onSaved?: (p: ProjectSummaryDto) => void;
  onDeleted?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Contenu démonté à la fermeture : le formulaire repart d'un état propre à chaque ouverture. */}
        <ProjectForm project={project ?? null} onClose={() => onOpenChange(false)} onSaved={onSaved} onDeleted={onDeleted} />
      </DialogContent>
    </Dialog>
  );
}

function ProjectForm({ project, onClose, onSaved, onDeleted }: { project: ProjectSummaryDto | null; onClose: () => void; onSaved?: (p: ProjectSummaryDto) => void; onDeleted?: () => void }) {
  const invalidate = useInvalidateProjects();
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [color, setColor] = useState(project?.color ?? PROJECT_COLORS[0]);
  const [status, setStatus] = useState(project?.status ?? "ACTIVE");
  const [reposText, setReposText] = useState(project?.repos.map((r) => r.fullName).join("\n") ?? "");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!name.trim()) return setError("Donne un nom au projet");
    setBusy(true);
    setError(null);
    try {
      // Un dépôt par ligne (les espaces, virgules et points-virgules séparent aussi) ; le serveur valide et normalise.
      const repos = reposText.split(/[\s,;]+/).filter(Boolean);
      const body = { name, description: description.trim() || (project ? null : undefined), color, ...(project ? { status, repos } : repos.length ? { repos } : {}) };
      const saved = project
        ? await api<ProjectSummaryDto>(`/api/projects/${project.id}`, { method: "PATCH", body })
        : await api<ProjectSummaryDto>("/api/projects", { method: "POST", body });
      invalidate(saved.id);
      toast.success(project ? "Projet mis à jour" : `Projet « ${saved.name} » créé`);
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!project) return;
    setBusy(true);
    try {
      await api(`/api/projects/${project.id}`, { method: "DELETE" });
      invalidate();
      toast.success(`Projet « ${project.name} » supprimé`);
      onDeleted?.();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{project ? "Modifier le projet" : "Nouveau projet"}</DialogTitle>
        <DialogDescription>{project ? "Le nom, les dépôts, la couleur et l'état du projet." : "Un projet regroupe des tâches dans un tableau Kanban."}</DialogDescription>
      </DialogHeader>
      <form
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
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Lancement boutique en ligne"
            autoFocus
            aria-required
            aria-invalid={!!error && !name.trim()}
            aria-describedby={error && !name.trim() ? "p-error" : undefined}
            className="pointer-coarse:h-10"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-desc">Description (facultatif)</Label>
          <Textarea id="p-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={2} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="p-repos">Dépôts GitHub (facultatif)</Label>
          <Textarea id="p-repos" value={reposText} onChange={(e) => setReposText(e.target.value)} rows={2} placeholder="bkourouma/immotopia" spellCheck={false} autoCapitalize="none" className="font-mono text-xs" />
          <p className="text-xs text-muted-foreground">Un par ligne (nom ou adresse GitHub). OpenClaw en relève les commits, les PR et la CI.</p>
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
          <p id="p-error" role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
            {error}
          </p>
        )}
        <DialogFooter className="items-center sm:justify-between">
          {project ? (
            confirmDelete ? (
              <span role="alertdialog" aria-label="Confirmer la suppression du projet" className="flex flex-wrap items-center gap-2 text-sm">
                Supprimer ce projet et toutes ses tâches, définitivement ?
                <Button type="button" variant="destructive" size="sm" onClick={remove} disabled={busy} autoFocus className="pointer-coarse:h-10">
                  Oui, supprimer
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} className="pointer-coarse:h-10">
                  Non, garder
                </Button>
              </span>
            ) : (
              <Button type="button" variant="ghost" className="text-muted-foreground hover:text-urgent pointer-coarse:h-10" onClick={() => setConfirmDelete(true)}>
                <Trash2 data-icon="inline-start" /> Supprimer
              </Button>
            )
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <Button type="button" variant="outline" onClick={onClose} className="pointer-coarse:h-10">
              Annuler
            </Button>
            <Button type="submit" disabled={busy} className="pointer-coarse:h-10">
              {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {project ? "Enregistrer" : "Créer le projet"}
            </Button>
          </span>
        </DialogFooter>
      </form>
    </>
  );
}
