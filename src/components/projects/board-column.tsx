"use client";

import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { SortableCard } from "@/components/projects/board-card";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-client";
import { STATUS_META } from "@/lib/kanban";
import { useInvalidateProjects } from "@/lib/kanban-hooks";
import type { CardDto, CardStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

function QuickAdd({ status, projectId }: { status: CardStatus; projectId: string }) {
  const invalidate = useInvalidateProjects();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const errorId = `quick-error-${status}`;

  const close = () => {
    setOpen(false);
    setTitle("");
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    if (!title.trim()) return setError("Donnez un titre à la tâche.");
    setBusy(true);
    setError(null);
    try {
      await api(`/api/projects/${projectId}/cards`, { method: "POST", body: { title, status } });
      setTitle("");
      invalidate(projectId);
      toast.success("Tâche ajoutée");
      input.current?.focus(); // on enchaîne les ajouts
    } catch (err) {
      setError((err as Error).message);
      toast.error(`Ajout impossible : ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Button variant="ghost" className="w-full justify-start text-muted-foreground" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Ajouter une tâche
      </Button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-1.5"
    >
      <Input
        ref={input}
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && close()}
        placeholder="Titre, puis Entrée"
        maxLength={200}
        aria-label={`Titre de la nouvelle tâche, colonne ${STATUS_META[status].label}`}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
      />
      <FieldError id={errorId}>{error}</FieldError>
      <div className="flex gap-1.5">
        <Button type="submit" variant="outline" size="sm" loading={busy}>
          Ajouter
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          Fermer
        </Button>
      </div>
    </form>
  );
}

export function BoardColumn({
  status,
  ids,
  byId,
  projectId,
  locked,
  target,
  className,
  onOpen,
  onMoveTo,
}: {
  status: CardStatus;
  ids: string[];
  byId: Map<string, CardDto>;
  projectId: string;
  /** Filtre actif : pas de déplacement. */
  locked: boolean;
  /** La tâche glissée serait déposée ici. */
  target: boolean;
  className?: string;
  onOpen: (c: CardDto) => void;
  onMoveTo: (id: string, status: CardStatus) => void;
}) {
  const { setNodeRef } = useDroppable({ id: status });
  const meta = STATUS_META[status];
  return (
    <section
      aria-label={`Colonne ${meta.label}`}
      className={cn("flex min-w-0 flex-col rounded-xl p-2 ring-1 transition-colors", target ? "bg-primary/10 ring-2 ring-primary" : "bg-surface-sunken ring-border", className)}
    >
      <header className="flex items-center gap-2 px-1.5 pt-1 pb-2">
        <span className={cn("size-2 shrink-0 rounded-full", meta.dot)} aria-hidden />
        <h2 className="text-sm font-semibold">{meta.label}</h2>
        <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground tabular-nums" aria-label={`${ids.length} tâche${ids.length > 1 ? "s" : ""}`}>
          {ids.length}
        </span>
        {target && <span className="ml-auto text-xs font-medium text-primary">Déposer ici</span>}
      </header>
      <div ref={setNodeRef} className="flex min-h-16 flex-1 flex-col gap-2">
        <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={locked}>
          {ids.map((id) => {
            const card = byId.get(id);
            return card ? <SortableCard key={id} card={card} locked={locked} onOpen={() => onOpen(card)} onMoveTo={(to) => onMoveTo(id, to)} /> : null;
          })}
        </SortableContext>
        {ids.length === 0 && (
          <p className="rounded-lg border border-dashed border-border-strong px-3 py-4 text-center text-xs text-muted-foreground">
            {locked ? "Aucune tâche ne correspond au filtre." : `${meta.hint}. Aucune tâche ici.`}
          </p>
        )}
      </div>
      <div className="pt-2">
        <QuickAdd status={status} projectId={projectId} />
      </div>
    </section>
  );
}
