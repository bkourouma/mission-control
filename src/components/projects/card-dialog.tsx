"use client";

import { Loader2, Mail, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
        <CardForm projectId={projectId} card={card ?? null} draft={draft} onClose={() => onOpenChange(false)} onSaved={onSaved} />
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
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = card?.email ?? draft?.email ?? null;

  const save = async () => {
    if (!title.trim()) return setError("Donne un titre à la tâche");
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
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!card) return;
    setBusy(true);
    try {
      await api(`/api/cards/${card.id}`, { method: "DELETE" });
      invalidate(projectId);
      toast.success("Tâche supprimée");
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{card ? "Modifier la tâche" : "Nouvelle tâche"}</DialogTitle>
        <DialogDescription>{STATUS_META[status].hint}.</DialogDescription>
      </DialogHeader>
      <form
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
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            autoFocus
            aria-required
            aria-invalid={!!error && !title.trim()}
            aria-describedby={error && !title.trim() ? "c-error" : undefined}
            className="pointer-coarse:h-10"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="c-desc">Détails (facultatif)</Label>
          <Textarea id="c-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={4000} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="c-status">Colonne</Label>
            <NativeSelect id="c-status" value={status} onChange={(e) => setStatus(e.target.value as CardStatus)}>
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
            <Input id="c-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="pointer-coarse:h-10" />
          </div>
        </div>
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
          <p id="c-error" role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
            {error}
          </p>
        )}
        <DialogFooter className="items-center sm:justify-between">
          {card ? (
            confirmDelete ? (
              <span role="alertdialog" aria-label="Confirmer la suppression de la tâche" className="flex flex-wrap items-center gap-2 text-sm">
                Supprimer cette tâche définitivement ?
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
              {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {card ? "Enregistrer" : "Créer"}
            </Button>
          </span>
        </DialogFooter>
      </form>
    </>
  );
}
