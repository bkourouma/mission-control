"use client";

import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type Announcements,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { AlertTriangle, ArrowLeft, CalendarDays, GripVertical, Mail, Pencil, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PriorityBadge } from "@/components/email/priority-badge";
import { CardDialog } from "@/components/projects/card-dialog";
import { ClaudePanel } from "@/components/projects/claude-panel";
import { ProjectDialog } from "@/components/projects/project-dialog";
import { RepoPanel } from "@/components/projects/repo-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api-client";
import { applyMove, CARD_STATUSES, groupByStatus, isOverdue, parseDay, progressOf, STATUS_META } from "@/lib/kanban";
import { projectKey, useInvalidateProjects, useProject } from "@/lib/kanban-hooks";
import type { CardDto, CardStatus, ProjectDetailDto } from "@/lib/types";
import { cn } from "@/lib/utils";

type Columns = Record<CardStatus, string[]>;

const idsOf = (cards: CardDto[]): Columns => {
  const g = groupByStatus(cards);
  return { TODO: g.TODO.map((c) => c.id), DOING: g.DOING.map((c) => c.id), BLOCKED: g.BLOCKED.map((c) => c.id), DONE: g.DONE.map((c) => c.id) };
};
const isStatus = (id: UniqueIdentifier): id is CardStatus => (CARD_STATUSES as string[]).includes(String(id));
const containerOf = (cols: Columns, id: UniqueIdentifier): CardStatus | undefined => (isStatus(id) ? id : CARD_STATUSES.find((s) => cols[s].includes(String(id))));

// ─────────────────────────── Carte ───────────────────────────

function CardBody({ card, onOpen, handle, footer, overlay = false }: { card: CardDto; onOpen?: () => void; handle?: React.ReactNode; footer?: React.ReactNode; overlay?: boolean }) {
  const overdue = isOverdue(card);
  return (
    <div
      className={cn(
        "group/card flex items-start gap-1 rounded-lg border bg-card p-2.5 shadow-xs transition-colors",
        card.status === "BLOCKED" ? "border-urgent/35" : "border-border hover:border-primary/40",
        overlay && "cursor-grabbing shadow-xl ring-2 ring-primary/50",
      )}
    >
      {handle}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpen}
          className="block min-h-6 w-full rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10"
          aria-label={`Modifier la tâche : ${card.title}`}
        >
          <span className="flex items-start gap-2">
            <span className={cn("min-w-0 flex-1 text-[13px] leading-snug font-medium break-words", card.status === "DONE" && "text-muted-foreground line-through")}>{card.title}</span>
            <PriorityBadge priority={card.priority} />
          </span>
          {card.description && <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">{card.description}</span>}
        </button>

        {card.status === "BLOCKED" && (
          <p className="mt-1.5 flex items-start gap-1.5 rounded bg-urgent/10 p-1.5 text-xs text-urgent">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>{card.blocker || "Bloqué (motif non précisé)"}</span>
          </p>
        )}

        {(card.dueDate || card.email) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {card.dueDate && (
              <span className={cn("inline-flex items-center gap-1", overdue ? "font-medium text-urgent" : "text-muted-foreground")}>
                <CalendarDays className="size-3.5" />
                {format(parseDay(card.dueDate), "d MMM", { locale: fr })}
                {overdue && " · en retard"}
              </span>
            )}
            {card.email && (
              <Link href={`/inbox?open=${card.email.id}`} className="inline-flex min-w-0 items-center gap-1 rounded text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10" title={card.email.subject}>
                <Mail className="size-3.5 shrink-0" />
                <span className="truncate">Email lié</span>
              </Link>
            )}
          </div>
        )}
        {footer}
      </div>
    </div>
  );
}

function SortableCard({ card, onOpen, onMoveTo, dragDisabled }: { card: CardDto; onOpen: () => void; onMoveTo: (status: CardStatus) => void; dragDisabled: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: card.id, disabled: dragDisabled });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn(isDragging && "opacity-40")}>
      <CardBody
        card={card}
        onOpen={onOpen}
        footer={
          dragDisabled ? null : (
            // Alternative au glisser-déposer sur écran tactile : changer de colonne via une liste native.
            <div className="mt-2 hidden pointer-coarse:block">
              <label className="sr-only" htmlFor={`move-${card.id}`}>{`Déplacer la tâche « ${card.title} » vers une autre colonne`}</label>
              <NativeSelect
                id={`move-${card.id}`}
                value={card.status}
                onChange={(e) => {
                  const to = e.target.value as CardStatus;
                  if (to !== card.status) onMoveTo(to);
                }}
              >
                {CARD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s === card.status ? `Colonne : ${STATUS_META[s].label}` : `Déplacer vers ${STATUS_META[s].label}`}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )
        }
        handle={
          dragDisabled ? null : (
            <button
              ref={setActivatorNodeRef}
              type="button"
              aria-label={`Déplacer la tâche : ${card.title}`}
              className="-ml-1 mt-0.5 shrink-0 cursor-grab touch-none rounded p-1 text-muted-foreground/60 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing pointer-coarse:p-3"
              {...attributes}
              {...listeners}
            >
              <GripVertical className="size-4" />
            </button>
          )
        }
      />
    </div>
  );
}

// ─────────────────────────── Colonne ───────────────────────────

function QuickAdd({ status, projectId }: { status: CardStatus; projectId: string }) {
  const invalidate = useInvalidateProjects();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await api(`/api/projects/${projectId}/cards`, { method: "POST", body: { title, status } });
      setTitle("");
      invalidate(projectId);
      toast.success("Tâche ajoutée");
      input.current?.focus(); // on enchaîne les ajouts
    } catch (err) {
      toast.error(`Ajout impossible : ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2.5"
      >
        <Plus className="size-3.5" /> Ajouter une tâche
      </button>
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
        onKeyDown={(e) => e.key === "Escape" && (setOpen(false), setTitle(""))}
        placeholder="Titre, puis Entrée"
        maxLength={200}
        aria-label="Titre de la nouvelle tâche"
        className="h-8 pointer-coarse:h-10"
      />
      <div className="flex gap-1.5">
        <Button type="submit" size="xs" disabled={busy || !title.trim()} className="pointer-coarse:h-10 pointer-coarse:px-4">
          Ajouter
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={() => (setOpen(false), setTitle(""))} className="pointer-coarse:h-10 pointer-coarse:px-4">
          Fermer
        </Button>
      </div>
    </form>
  );
}

function Column({
  status,
  ids,
  byId,
  projectId,
  dragDisabled,
  onOpen,
  onMoveTo,
}: {
  status: CardStatus;
  ids: string[];
  byId: Map<string, CardDto>;
  projectId: string;
  dragDisabled: boolean;
  onOpen: (c: CardDto) => void;
  onMoveTo: (id: string, status: CardStatus) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const meta = STATUS_META[status];
  return (
    <section
      aria-label={`Colonne ${meta.label}`}
      className={cn("flex w-[86vw] shrink-0 snap-start flex-col rounded-xl bg-muted/30 p-2 ring-1 transition-colors sm:w-72 lg:w-auto", isOver ? "bg-primary/8 ring-primary/40" : "ring-border/60")}
    >
      <header className="flex items-center gap-2 px-1.5 pt-1 pb-2">
        <span className={cn("size-2 rounded-full", meta.dot)} aria-hidden />
        <h2 className="text-sm font-semibold">{meta.label}</h2>
        <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground tabular-nums" aria-label={`${ids.length} tâche${ids.length > 1 ? "s" : ""}`}>{ids.length}</span>
      </header>
      <div ref={setNodeRef} className="flex min-h-16 flex-1 flex-col gap-2">
        <SortableContext items={ids} strategy={verticalListSortingStrategy} disabled={dragDisabled}>
          {ids.map((id) => {
            const card = byId.get(id);
            return card ? <SortableCard key={id} card={card} dragDisabled={dragDisabled} onOpen={() => onOpen(card)} onMoveTo={(to) => onMoveTo(id, to)} /> : null;
          })}
        </SortableContext>
        {ids.length === 0 && <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-center text-xs text-muted-foreground">{dragDisabled ? "Aucune tâche ne correspond au filtre" : "Aucune tâche pour l'instant. Glisse-en une ici ou ajoute-la ci-dessous."}</p>}
      </div>
      <div className="pt-2">
        <QuickAdd status={status} projectId={projectId} />
      </div>
    </section>
  );
}

// ─────────────────────────── Tableau ───────────────────────────

/** Annonces pour lecteurs d'écran : on nomme la tâche (pas son identifiant technique) et la colonne d'arrivée. */
function makeAnnouncements(byId: Map<string, CardDto>): Announcements {
  const title = (id: UniqueIdentifier) => `« ${byId.get(String(id))?.title ?? "tâche"} »`;
  const where = (id: UniqueIdentifier) => (isStatus(id) ? `la colonne ${STATUS_META[id].label}` : `la tâche ${title(id)}`);
  return {
    onDragStart: ({ active }) => `Tâche ${title(active.id)} saisie.`,
    onDragOver: ({ active, over }) => (over ? `${title(active.id)} est au-dessus de ${where(over.id)}.` : `${title(active.id)} est hors d'une colonne.`),
    onDragEnd: ({ active, over }) => (over ? `${title(active.id)} déposée sur ${where(over.id)}.` : "Déplacement annulé."),
    onDragCancel: ({ active }) => `Déplacement de ${title(active.id)} annulé.`,
  };
}

export function KanbanBoard({ projectId }: { projectId: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const invalidate = useInvalidateProjects();
  const { data: project, isLoading, error, refetch } = useProject(projectId);

  const [search, setSearch] = useState("");
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [cardDialog, setCardDialog] = useState<{ card: CardDto | null; status: CardStatus } | null>(null);
  const [editProject, setEditProject] = useState(false);
  const [drag, setDrag] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const move = useMutation({
    mutationFn: (v: { id: string; status: CardStatus; index: number }) => api(`/api/cards/${v.id}/move`, { method: "POST", body: { status: v.status, index: v.index } }),
    onError: (err) => toast.error(`Déplacement impossible : ${err.message}`),
    onSettled: () => invalidate(projectId), // en cas d'échec, on retrouve l'état réel du serveur
  });

  const cards = useMemo(() => project?.cards ?? [], [project]);
  const q = search.trim().toLowerCase();
  const filtering = !!q || onlyOverdue;
  const visible = useMemo(
    () => (filtering ? cards.filter((c) => (!q || c.title.toLowerCase().includes(q) || (c.description ?? "").toLowerCase().includes(q)) && (!onlyOverdue || isOverdue(c))) : cards),
    [cards, q, onlyOverdue, filtering],
  );
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const columns = drag ?? idsOf(visible);

  /** Déplacement sans glisser-déposer (liste « Déplacer vers » sur tactile) : en fin de colonne, même requête que le glisser-déposer. */
  const moveTo = (id: string, to: CardStatus) => {
    const before = cards.find((c) => c.id === id);
    if (!before || before.status === to) return;
    const index = groupByStatus(cards)[to].length;
    qc.setQueryData<ProjectDetailDto>(projectKey(projectId), (d) => (d ? { ...d, cards: applyMove(d.cards, id, to, index) } : d));
    move.mutate({ id, status: to, index }, { onSuccess: () => toast.success(`Tâche déplacée vers « ${STATUS_META[to].label} »`) });
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    setActiveId(String(active.id));
    setDrag(idsOf(visible));
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    setDrag((prev) => {
      if (!prev) return prev;
      const from = containerOf(prev, active.id);
      const to = containerOf(prev, over.id);
      if (!from || !to || from === to) return prev;
      const overItems = prev[to];
      let index = overItems.length;
      if (!isStatus(over.id)) {
        const translated = active.rect.current.translated;
        const below = !!translated && translated.top > over.rect.top + over.rect.height / 2;
        index = overItems.indexOf(String(over.id)) + (below ? 1 : 0);
      }
      return { ...prev, [from]: prev[from].filter((id) => id !== String(active.id)), [to]: [...overItems.slice(0, index), String(active.id), ...overItems.slice(index)] };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const current = drag;
    setDrag(null);
    setActiveId(null);
    if (!current || !over) return;
    const id = String(active.id);
    const to = containerOf(current, id);
    if (!to) return;

    let list = current[to];
    if (!isStatus(over.id) && over.id !== active.id && current[to].includes(String(over.id))) {
      list = arrayMove(list, list.indexOf(id), list.indexOf(String(over.id)));
    }
    const index = list.indexOf(id);
    const before = cards.find((c) => c.id === id);
    if (!before || (before.status === to && groupByStatus(cards)[to].findIndex((c) => c.id === id) === index)) return; // rien n'a changé

    // Affichage immédiat, avant la réponse du serveur.
    qc.setQueryData<ProjectDetailDto>(projectKey(projectId), (d) => (d ? { ...d, cards: applyMove(d.cards, id, to, index) } : d));
    move.mutate({ id, status: to, index });
  };

  if (isLoading) {
    return (
      <div className="space-y-4 p-4 md:p-6" role="status" aria-busy="true" aria-label="Chargement du projet">
        <Skeleton className="h-8 w-64 max-w-full" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CARD_STATUSES.map((s) => (
            <Skeleton key={s} className="h-64" />
          ))}
        </div>
      </div>
    );
  }
  if (error || !project) {
    return (
      <div className="mx-auto max-w-md p-6 text-center md:p-10" role="alert">
        {/* Un 404 est un projet introuvable, pas un échec de chargement. */}
        <h1 className="font-medium">{error && !(error instanceof ApiError && error.status === 404) ? "Impossible de charger le projet" : "Projet introuvable"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{error?.message ?? "Il a peut-être été supprimé."}</p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {error && (
            <Button variant="outline" onClick={() => void refetch()} className="pointer-coarse:h-10">
              Réessayer
            </Button>
          )}
          <Link href="/projects" className="inline-flex min-h-8 items-center rounded px-2 text-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10">
            ← Retour aux projets
          </Link>
        </div>
      </div>
    );
  }

  const progress = progressOf(cards);
  const blocked = cards.filter((c) => c.status === "BLOCKED").length;
  const late = cards.filter((c) => isOverdue(c)).length;
  const activeCard = activeId ? byId.get(activeId) : undefined;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <header className="space-y-3">
        <Link href="/projects" className="inline-flex min-h-6 items-center gap-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10">
          <ArrowLeft className="size-3.5" /> Tous les projets
        </Link>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          {/* Sur mobile le titre prend toute la largeur ; les boutons passent dessous. */}
          <div className="flex min-w-0 basis-full items-start gap-3 sm:basis-0 sm:flex-1">
            <span className="mt-1.5 size-3.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} aria-hidden />
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-semibold tracking-tight">
                {project.name}
                {project.status !== "ACTIVE" && <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 align-middle text-xs font-medium text-muted-foreground">{project.status === "PAUSED" ? "En pause" : "Terminé"}</span>}
              </h1>
              {project.description && <p className="text-sm text-muted-foreground">{project.description}</p>}
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => setEditProject(true)} className="pointer-coarse:h-10">
            <Pencil data-icon="inline-start" /> Modifier le projet
          </Button>
          <Button size="sm" onClick={() => setCardDialog({ card: null, status: "TODO" })} className="pointer-coarse:h-10">
            <Plus data-icon="inline-start" /> Nouvelle tâche
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex min-w-48 flex-1 items-center gap-3 sm:max-w-xs">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Avancement du projet">
              <div className="h-full rounded-full transition-all" style={{ width: `${progress}%`, backgroundColor: project.color }} />
            </div>
            <span className="text-sm font-semibold tabular-nums">{progress}%</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {cards.length} tâche{cards.length > 1 ? "s" : ""}
            {blocked > 0 && <span className="font-medium text-urgent"> · {blocked} bloquée{blocked > 1 ? "s" : ""}</span>}
            {late > 0 && <span className="font-medium text-urgent"> · {late} en retard</span>}
          </p>
          <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:flex-none">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filtrer les tâches…" aria-label="Filtrer les tâches" type="search" className="h-8 w-full pl-8 sm:w-44 pointer-coarse:h-10" />
            </div>
            <button
              type="button"
              aria-pressed={onlyOverdue}
              onClick={() => setOnlyOverdue((v) => !v)}
              className={cn("rounded-full border px-3 py-1 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10 pointer-coarse:px-4", onlyOverdue ? "border-urgent/50 bg-urgent/15 font-medium" : "border-border text-muted-foreground hover:bg-accent/50")}
            >
              En retard
            </button>
            {filtering && (
              <button type="button" onClick={() => (setSearch(""), setOnlyOverdue(false))} className="inline-flex items-center gap-1 rounded px-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10 pointer-coarse:px-2">
                <X className="size-3" aria-hidden /> Effacer les filtres
              </button>
            )}
          </div>
        </div>
        <RepoPanel repos={project.repos} />
        <ClaudePanel project={project} />
        {filtering && <p role="status" className="text-xs text-muted-foreground">Filtre actif : le déplacement des tâches est désactivé (efface le filtre pour réorganiser).</p>}
      </header>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => (setDrag(null), setActiveId(null))}
        accessibility={{
          announcements: makeAnnouncements(byId),
          screenReaderInstructions: { draggable: "Pour déplacer cette tâche : Espace pour la saisir, flèches pour la déplacer, Espace pour la déposer, Échap pour annuler." },
        }}
      >
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-4 md:-mx-6 md:px-6 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0">
          {CARD_STATUSES.map((s) => (
            <Column key={s} status={s} ids={columns[s]} byId={byId} projectId={projectId} dragDisabled={filtering} onOpen={(card) => setCardDialog({ card, status: card.status })} onMoveTo={moveTo} />
          ))}
        </div>
        <DragOverlay>{activeCard ? <CardBody card={activeCard} overlay /> : null}</DragOverlay>
      </DndContext>

      {cardDialog && (
        <CardDialog
          key={cardDialog.card?.id ?? `new-${cardDialog.status}`}
          open
          onOpenChange={(o) => !o && setCardDialog(null)}
          projectId={projectId}
          card={cardDialog.card}
          draft={{ status: cardDialog.status }}
        />
      )}
      <ProjectDialog open={editProject} onOpenChange={setEditProject} project={project} onDeleted={() => router.push("/projects")} />
    </div>
  );
}
