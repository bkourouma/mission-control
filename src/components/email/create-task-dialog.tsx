"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PRIORITY_LABEL } from "@/components/email/priority-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import type { Priority } from "@/lib/email/types";
import { useEmailPatch } from "@/lib/hooks";
import { useInvalidateProjects, useProjects } from "@/lib/kanban-hooks";
import type { CardDto, EmailDetail, ProjectSummaryDto } from "@/lib/types";

const NEW_PROJECT = "__new__";

/** « Créer une tâche depuis ce message » : range l'email dans un projet Kanban (nouveau ou existant), avec un lien retour. */
export function CreateTaskDialog({ email, open, onOpenChange }: { email: EmailDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <TaskForm email={email} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function TaskForm({ email, onClose }: { email: EmailDetail; onClose: () => void }) {
  const router = useRouter();
  const invalidate = useInvalidateProjects();
  const patch = useEmailPatch();
  const { data: projects, isLoading } = useProjects();
  const usable = (projects ?? []).filter((p) => p.status !== "DONE");

  const [projectId, setProjectId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [title, setTitle] = useState(email.subject);
  const [description, setDescription] = useState(`${email.summary}\n\nDe : ${email.fromName ?? email.fromAddress}`);
  const [priority, setPriority] = useState<Priority>(email.priority === "LOW" ? "NORMAL" : email.priority);
  const [dueDate, setDueDate] = useState("");
  const [markAction, setMarkAction] = useState(email.workflow === "NONE");
  const [busy, setBusy] = useState(false);
  const [error, setErrorState] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"title" | "newName" | null>(null);
  const setError = (message: string | null, field: "title" | "newName" | null = null) => {
    setErrorState(message);
    setErrorField(field);
  };
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (errorField) formRef.current?.querySelector<HTMLElement>(`[data-field="${errorField}"]`)?.focus();
  }, [error, errorField]);

  // Sans choix explicite : le premier projet, ou « nouveau projet » s'il n'y en a aucun.
  const selected = projectId || (usable[0]?.id ?? (isLoading ? "" : NEW_PROJECT));
  const creatingProject = selected === NEW_PROJECT;

  const submit = async () => {
    if (!title.trim()) return setError("Donne un titre à la tâche.", "title");
    if (creatingProject && !newName.trim()) return setError("Donne un nom au nouveau projet.", "newName");
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      let target: Pick<ProjectSummaryDto, "id" | "name"> | undefined = usable.find((p) => p.id === selected);
      if (creatingProject) target = await api<ProjectSummaryDto>("/api/projects", { method: "POST", body: { name: newName } });
      if (!target) throw new Error("Projet introuvable");

      await api<CardDto>(`/api/projects/${target.id}/cards`, {
        method: "POST",
        body: { title, description: description.trim() || null, priority, dueDate: dueDate || null, status: "TODO", emailId: email.id },
      });
      if (markAction) patch.mutate({ id: email.id, patch: { workflow: "NEEDS_ACTION" } });
      invalidate(target.id);
      const projectIdForLink = target.id;
      toast.success(`Tâche ajoutée à « ${target.name} »`, { action: { label: "Ouvrir le Kanban", onClick: () => router.push(`/projects/${projectIdForLink}`) } });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Créer une tâche depuis ce message</DialogTitle>
        <DialogDescription>La tâche garde un lien vers l&apos;email : tu pourras le rouvrir depuis le Kanban.</DialogDescription>
      </DialogHeader>
      <form
        ref={formRef}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="t-project">Projet</Label>
          <NativeSelect id="t-project" value={selected} onChange={(e) => setProjectId(e.target.value)} disabled={isLoading}>
            {usable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value={NEW_PROJECT}>＋ Nouveau projet…</option>
          </NativeSelect>
        </div>
        {creatingProject && (
          <div className="space-y-1.5">
            <Label htmlFor="t-new">Nom du nouveau projet</Label>
            <Input id="t-new" data-field="newName" aria-invalid={errorField === "newName" || undefined} aria-describedby={errorField === "newName" ? "t-error" : undefined} value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={80} autoFocus />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="t-title">Titre de la tâche <span aria-hidden className="text-muted-foreground">*</span></Label>
          <Input id="t-title" data-field="title" aria-required aria-invalid={errorField === "title" || undefined} aria-describedby={errorField === "title" ? "t-error" : undefined} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="t-desc">Détails</Label>
          <Textarea id="t-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={4000} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="t-prio">Priorité</Label>
            <NativeSelect id="t-prio" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {(["LOW", "NORMAL", "HIGH", "URGENT"] as Priority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-due">Échéance</Label>
            <Input id="t-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="pointer-coarse:h-10" />
          </div>
        </div>
        {email.workflow === "NONE" && (
          <label className="flex items-center gap-2 text-sm pointer-coarse:py-1.5">
            <input type="checkbox" checked={markAction} onChange={(e) => setMarkAction(e.target.checked)} className="size-4 accent-[var(--primary)] pointer-coarse:size-5" />
            Marquer aussi l&apos;email « Nécessite action »
          </label>
        )}
        {error && (
          <p id="t-error" role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="pointer-coarse:h-10">
            Annuler
          </Button>
          <Button type="submit" disabled={busy || isLoading} aria-busy={busy} className="pointer-coarse:h-10">
            {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} Créer la tâche
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
