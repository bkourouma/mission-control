"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet, useMounted } from "@/components/use-element-actions";
import { Mail, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { PRIORITY_LABEL } from "@/components/email/priority-badge";
import { api } from "@/lib/api-client";
import type { Priority } from "@/lib/email/types";
import { CARD_STATUSES, STATUS_META } from "@/lib/kanban";
import { useInvalidateProjects } from "@/lib/kanban-hooks";
import type { CardDto, CardStatus } from "@/lib/types";

export interface CardDraft {
  title?: string;
  description?: string;
  status?: CardStatus;
  priority?: Priority;
  emailId?: string;
  email?: { id: string; subject: string } | null;
}

const PRIORITIES: Priority[] = ["LOW", "NORMAL", "HIGH", "URGENT"];

/** Création (sans `card`) ou édition d'une tâche du Kanban. `draft` préremplit une nouvelle tâche. */
export function CardDialog({
  open,
  onOpenChange,
  projectId,
  card,
  draft,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  projectId: string;
  card?: CardDto | null;
  draft?: CardDraft;
  onSaved?: (c: CardDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <CardForm key={card?.id ?? "new"} projectId={projectId} card={card ?? null} draft={draft} onClose={() => onOpenChange(false)} onSaved={onSaved} />
      </DialogContent>
    </Dialog>
  );
}

function CardForm({ projectId, card, draft, onClose, onSaved }: { projectId: string; card: CardDto | null; draft?: CardDraft; onClose: () => void; onSaved?: (c: CardDto) => void }) {
  const invalidate = useInvalidateProjects();
  const [title, setTitle] = useState(card?.title ?? draft?.title ?? "");
  const [description, setDescription] = useState(card?.description ?? draft?.description ?? "");
  const [status, setStatus] = useState<CardStatus>(card?.status ?? draft?.status ?? "TODO");
  const [priority, setPriority] = useState<Priority>(card?.priority ?? draft?.priority ?? "NORMAL");
  const [dueDate, setDueDate] = useState(card?.dueDate?.slice(0, 10) ?? "");
  const [blocker, setBlocker] = useState(card?.blocker ?? "");
  const [busy, setBusy] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const linked = card?.email ?? draft?.email ?? null;
  const key = card ? `card:${card.id}` : undefined;
  const deleting = useElementBusy(key);
  useElementSheet(key, onClose);
  const mounted = useMounted();

  const save = async () => {
    if (!title.trim()) {
      setTitleError("Donnez un titre à la tâche.");
      document.getElementById("c-title")?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = {
        title,
        description: description.trim() || null,
        status,
        priority,
        dueDate: dueDate || null,
        blocker: status === "BLOCKED" ? blocker.trim() || null : null,
      };
      const saved = card
        ? await api<CardDto>(`/api/cards/${card.id}`, { method: "PATCH", body })
        : await api<CardDto>(`/api/projects/${projectId}/cards`, { method: "POST", body: { ...body, emailId: draft?.emailId } });
      invalidate(projectId);
      toast.success(card ? "Tâche enregistrée" : "Tâche créée");
      onSaved?.(saved);
      // Fiche déjà fermée : ne pas fermer celle qui a pu être ouverte depuis.
      if (mounted.current) onClose();
    } catch (err) {
      setError((err as Error).message);
      toast.error(card ? "La tâche n'a pas été enregistrée" : "La tâche n'a pas été créée");
    } finally {
      setBusy(false);
    }
  };

  /** Lancé par la fenêtre de confirmation, qui affiche elle-même un échec. */
  const remove = async () => {
    if (!card || !key) return;
    await elementActions.run(key, () => api(`/api/cards/${card.id}`, { method: "DELETE" }));
    invalidate(projectId);
    toast.success("Tâche supprimée");
    elementActions.leave(key); // ferme la fiche de cette tâche seulement si elle est affichée
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{card ? "Modifier la tâche" : "Nouvelle tâche"}</DialogTitle>
        <DialogDescription>{card ? "Modifiez les informations puis enregistrez." : "Seul le titre est obligatoire."}</DialogDescription>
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
          <Label htmlFor="c-title">Titre <span aria-hidden className="text-urgent">*</span></Label>
          <Input
            id="c-title"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setTitleError(null);
            }}
            maxLength={200}
            autoFocus
            aria-required
            aria-invalid={!!titleError}
            aria-describedby={titleError ? "c-title-error" : undefined}
          />
          <FieldError id="c-title-error">{titleError}</FieldError>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="c-desc">Détails (facultatif)</Label>
          <Textarea id="c-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={4000} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="c-status">Colonne</Label>
            <NativeSelect id="c-status" aria-describedby="c-status-help" value={status} onChange={(e) => setStatus(e.target.value as CardStatus)}>
              {CARD_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_META[s].label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-prio">Priorité</Label>
            <NativeSelect id="c-prio" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="c-due">Échéance</Label>
            <Input id="c-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>
        <p id="c-status-help" className="type-caption -mt-2 text-muted-foreground">
          {STATUS_META[status].label} : {STATUS_META[status].hint.toLowerCase()}. Une échéance dépassée signale la tâche « en retard ».
        </p>
        {status === "BLOCKED" && (
          <div className="space-y-1.5">
            <Label htmlFor="c-blocker">Qu&apos;est-ce qui bloque ?</Label>
            <Textarea id="c-blocker" value={blocker} onChange={(e) => setBlocker(e.target.value)} rows={2} maxLength={500} placeholder="Ex. en attente de l'accès API de l'opérateur" />
          </div>
        )}
        {linked && (
          <p className="flex items-center gap-2 rounded-lg bg-muted/50 p-2.5 text-sm">
            <Mail className="size-4 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">Créée depuis :</span>
            <Link href={`/inbox?open=${linked.id}`} className="min-w-0 truncate rounded text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              {linked.subject}
            </Link>
          </p>
        )}
        {error && (
          <Alert variant="error" title={card ? "Enregistrement impossible" : "Création impossible"}>
            {error}
          </Alert>
        )}
        <DialogFooter className="items-stretch sm:items-center sm:justify-between">
          {card ? (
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
              {card ? "Enregistrer" : "Créer la tâche"}
            </Button>
          </span>
        </DialogFooter>
      </form>
      {/* Hors du <form> : une touche frappée dans la confirmation ne doit pas remonter jusqu'à lui. */}
      {card && (
        <ConfirmDialog
          destructive
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title="Supprimer cette tâche ?"
          description={`« ${card.title} » sera supprimée définitivement.`}
          confirmLabel="Supprimer la tâche"
          errorMessage={failureMessage("La suppression de la tâche a échoué.")}
          confirmDisabled={deleting}
          onConfirm={remove}
        >
          {deleting && (
            <p role="status" className="type-caption text-muted-foreground">
              La suppression de cette tâche est en cours.
            </p>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}
