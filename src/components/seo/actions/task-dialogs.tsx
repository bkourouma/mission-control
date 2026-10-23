"use client";

import { useId, useState } from "react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  type SeoTaskDto,
  type TaskCreate,
  type TaskPriority,
  type TaskType,
  type TaskUpdate,
} from "@/lib/seo/actions/types";
import {
  ASSIGNEE_MAX,
  DESCRIPTION_MAX,
  EMPTY_TASK_FORM,
  TITLE_MAX,
  buildTaskCreate,
  buildTaskUpdate,
  formFromTask,
  type TaskFormErrors,
  type TaskFormField,
  type TaskFormValues,
} from "./tasks-logic";

const GENERIC_ERROR = "Une erreur est survenue. Réessayez dans un instant.";

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : GENERIC_ERROR;
}

export type TaskFormPayload = { kind: "create"; input: TaskCreate } | { kind: "update"; update: TaskUpdate };

export interface TaskFormProps {
  /** Absente : création. Présente : modification (seuls les champs changés sont envoyés). */
  task?: SeoTaskDto;
  /** Lève une erreur en cas d'échec : le formulaire l'affiche et reste ouvert. */
  onSubmit: (payload: TaskFormPayload) => Promise<void>;
  onCancel: () => void;
}

/** Formulaire de création / modification d'une tâche, avec les messages de validation près des champs. */
export function TaskForm({ task, onSubmit, onCancel }: TaskFormProps) {
  const uid = useId();
  const [values, setValues] = useState<TaskFormValues>(() => (task ? formFromTask(task) : EMPTY_TASK_FORM));
  const [errors, setErrors] = useState<TaskFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = <K extends TaskFormField>(key: K, value: TaskFormValues[K]) => setValues((v) => ({ ...v, [key]: value }));
  const fieldProps = (key: TaskFormField) => ({
    id: `${uid}-${key}`,
    "aria-invalid": errors[key] ? (true as const) : undefined,
    "aria-describedby": errors[key] ? `${uid}-${key}-err` : undefined,
  });
  const fieldError = (key: TaskFormField) =>
    errors[key] ? (
      <p id={`${uid}-${key}-err`} role="alert" className="text-xs text-urgent">
        {errors[key]}
      </p>
    ) : null;

  async function submit() {
    if (busy) return;
    const built = task ? buildTaskUpdate(task, values) : buildTaskCreate(values);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    setSubmitError(null);
    setBusy(true);
    try {
      await onSubmit(task ? { kind: "update", update: built.value as TaskUpdate } : { kind: "create", input: built.value as TaskCreate });
    } catch (e) {
      if (!isAbortError(e)) setSubmitError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor={`${uid}-title`}>Titre</Label>
        <Input {...fieldProps("title")} value={values.title} maxLength={TITLE_MAX} required onChange={(e) => set("title", e.target.value)} className="pointer-coarse:h-10" />
        {fieldError("title")}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${uid}-type`}>Type</Label>
        <NativeSelect {...fieldProps("type")} value={values.type} onChange={(e) => set("type", e.target.value as TaskType)}>
          {TASK_TYPES.map((t) => (
            <option key={t} value={t}>
              {TASK_TYPE_LABELS[t]}
            </option>
          ))}
        </NativeSelect>
        {fieldError("type")}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${uid}-priority`}>Priorité</Label>
        <NativeSelect {...fieldProps("priority")} value={values.priority} onChange={(e) => set("priority", e.target.value as TaskPriority)}>
          {TASK_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {TASK_PRIORITY_LABELS[p]}
            </option>
          ))}
        </NativeSelect>
        {fieldError("priority")}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${uid}-assignee`}>Responsable (facultatif)</Label>
        <Input {...fieldProps("assignee")} value={values.assignee} maxLength={ASSIGNEE_MAX} onChange={(e) => set("assignee", e.target.value)} className="pointer-coarse:h-10" />
        {fieldError("assignee")}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${uid}-dueDate`}>Échéance (facultatif)</Label>
        <Input {...fieldProps("dueDate")} type="date" value={values.dueDate} onChange={(e) => set("dueDate", e.target.value)} className="pointer-coarse:h-10" />
        {fieldError("dueDate")}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor={`${uid}-description`}>Description (facultatif)</Label>
        <Textarea {...fieldProps("description")} value={values.description} maxLength={DESCRIPTION_MAX} rows={4} onChange={(e) => set("description", e.target.value)} />
        <p className="text-xs tabular-nums text-muted-foreground">
          {values.description.length} / {DESCRIPTION_MAX} caractères
        </p>
        {fieldError("description")}
      </div>
      {errors.form ? (
        <p role="alert" className="text-sm text-urgent sm:col-span-2">
          {errors.form}
        </p>
      ) : null}
      {submitError ? (
        <p role="alert" className="text-sm text-urgent sm:col-span-2">
          {submitError}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? "Enregistrement…" : task ? "Enregistrer" : "Créer la tâche"}
        </Button>
      </div>
    </form>
  );
}

/** Fenêtre de création (`task` absente) ou de modification. Le formulaire est remonté à chaque ouverture. */
export function TaskFormDialog({ open, task, onSubmit, onClose }: { open: boolean; task?: SeoTaskDto; onSubmit: TaskFormProps["onSubmit"]; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{task ? "Modifier la tâche" : "Nouvelle tâche"}</DialogTitle>
          <DialogDescription>{task ? "Seuls les champs modifiés sont enregistrés." : "Seul le titre est obligatoire."}</DialogDescription>
        </DialogHeader>
        <TaskForm key={task?.id ?? "new"} task={task} onSubmit={onSubmit} onCancel={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** Confirmation avant suppression. `onConfirm` lève une erreur en cas d'échec : elle est affichée dans la fenêtre. */
export function DeleteTaskDialog({ task, onConfirm, onClose }: { task: SeoTaskDto | null; onConfirm: (task: SeoTaskDto) => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!task || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(task);
    } catch (e) {
      if (!isAbortError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={task !== null}
      onOpenChange={(o) => {
        if (!o) {
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Supprimer cette tâche ?</DialogTitle>
          <DialogDescription className="break-words">
            « {task?.title} » sera supprimée définitivement. Cette action est irréversible.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-urgent">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Annuler
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirm()}>
            {busy ? "Suppression…" : "Supprimer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
