"use client";

import { useElementSheet } from "@/components/use-element-actions";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Pencil, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CardBody, cardMenuId } from "@/components/projects/board-card";
import { BoardColumn } from "@/components/projects/board-column";
import { visibleContainers } from "@/components/projects/board-logic";
import { CardDialog } from "@/components/projects/card-dialog";
import { ClaudePanel } from "@/components/projects/claude-panel";
import { ProjectDialog } from "@/components/projects/project-dialog";
import { RepoPanel } from "@/components/projects/repo-status";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterBar } from "@/components/ui/toolbar";
import { api, ApiError } from "@/lib/api-client";
import { applyMove, CARD_STATUSES, groupByStatus, isOverdue, progressOf, STATUS_META } from "@/lib/kanban";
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
/** Les colonnes masquées (téléphone) ne reçoivent rien. */
const collisions: CollisionDetection = (args) => closestCorners({ ...args, droppableContainers: visibleContainers(args.droppableContainers, args.droppableRects) });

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
  // Projet supprimé : on quitte son tableau, seulement s'il est encore affiché.
  useElementSheet(`project:${projectId}`, () => router.push("/projects"));
  /** Colonne affichée sur téléphone (les autres sont masquées sous « md »). */
  const [column, setColumn] = useState<CardStatus>("TODO");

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

  /** Déplacement sans glisser-déposer (menu « Déplacer vers ») : en fin de colonne, même requête que le glisser-déposer. */
  const moveTo = (id: string, to: CardStatus) => {
    const before = cards.find((c) => c.id === id);
    if (!before || before.status === to) return;
    const index = groupByStatus(cards)[to].length;
    qc.setQueryData<ProjectDetailDto>(projectKey(projectId), (d) => (d ? { ...d, cards: applyMove(d.cards, id, to, index) } : d));
    move.mutate({ id, status: to, index }, { onSuccess: () => moved(to) });
    // La carte change de colonne : on rend le focus à son menu une fois celui-ci refermé.
    setTimeout(() => {
      if (document.activeElement === document.body) document.getElementById(cardMenuId(id))?.focus();
    }, 250);
  };

  /** Confirmation d'un changement de colonne ; sur téléphone, « Voir » affiche la colonne d'arrivée. */
  const moved = (to: CardStatus) =>
    toast.success(`Tâche déplacée vers « ${STATUS_META[to].label} »`, window.matchMedia("(max-width: 767px)").matches ? { action: { label: "Voir", onClick: () => setColumn(to) } } : undefined);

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
    move.mutate({ id, status: to, index }, before.status === to ? undefined : { onSuccess: () => moved(to) });
  };

  if (isLoading) {
    return (
      <PageShell size="wide" role="status" aria-busy="true" aria-label="Chargement du projet">
        <div className="space-y-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-8 w-64 max-w-full" />
        </div>
        <Skeleton className="h-9 w-full max-w-sm" />
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          {CARD_STATUSES.map((s, i) => (
            <div key={s} className={cn("space-y-2 rounded-xl bg-surface-sunken p-2", i > 0 && "max-md:hidden")}>
              <Skeleton className="h-5 w-24" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ))}
        </div>
      </PageShell>
    );
  }
  if (error || !project) {
    const missing = !error || (error instanceof ApiError && error.status === 404);
    return (
      <PageShell size="wide">
        <PageHeader title="Projet" breadcrumbs={[{ label: "Projets", href: "/projects" }, { label: "Projet" }]} />
        <ErrorState
          title={missing ? "Projet introuvable" : "Impossible de charger le projet"}
          description={missing ? "Il a peut-être été supprimé." : error.message}
          onRetry={missing ? undefined : () => void refetch()}
          action={
            <Link href="/projects" className={buttonVariants({ variant: "ghost" })}>
              Retour aux projets
            </Link>
          }
        />
      </PageShell>
    );
  }

  const progress = progressOf(cards);
  const blocked = cards.filter((c) => c.status === "BLOCKED").length;
  const late = cards.filter((c) => isOverdue(c)).length;
  const activeCard = activeId ? byId.get(activeId) : undefined;

  return (
    <PageShell size="wide" className="gap-4 md:gap-5">
      <PageHeader
        breadcrumbs={[{ label: "Projets", href: "/projects" }, { label: project.name }]}
        title={
          <span className="flex items-start gap-2.5">
            <span className="mt-2 size-3.5 shrink-0 rounded-full" style={{ backgroundColor: project.color }} aria-hidden />
            <span className="min-w-0 break-words">
              {project.name}
              {project.status !== "ACTIVE" && (
                <Badge variant={project.status === "PAUSED" ? "secondary" : "success"} className="ml-2 align-middle">
                  {project.status === "PAUSED" ? "En pause" : "Terminé"}
                </Badge>
              )}
            </span>
          </span>
        }
        description={project.description || undefined}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditProject(true)}>
              <Pencil data-icon="inline-start" /> Modifier le projet
            </Button>
            <Button onClick={() => setCardDialog({ card: null, status: "TODO" })}>
              <Plus data-icon="inline-start" /> Nouvelle tâche
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex w-full items-center gap-3 sm:w-64">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Avancement du projet">
            <div className="h-full rounded-full transition-all" style={{ width: `${progress}%`, backgroundColor: project.color }} />
          </div>
          <span className="text-sm font-semibold tabular-nums">{progress}%</span>
        </div>
        <p className="text-sm text-muted-foreground">
          {cards.length} tâche{cards.length > 1 ? "s" : ""}
          {blocked > 0 && <span className="font-medium text-urgent"> · {blocked} bloquée{blocked > 1 ? "s" : ""}</span>}
          {late > 0 && <span className="font-medium text-urgent"> · {late} en retard</span>}
        </p>
        <a href="#code-et-claude" className="inline-flex items-center rounded text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
          Code et Claude
        </a>
      </div>

      {cards.length === 0 ? (
        <EmptyState
          bordered
          className="py-6"
          icon={<FolderKanban />}
          title="Aucune tâche dans ce projet"
          description="Ajoutez la première avec « Nouvelle tâche » ou « Ajouter une tâche » au bas d'une colonne. Vous pourrez ensuite la faire avancer de colonne en colonne."
        />
      ) : (
        <FilterBar
          search={
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filtrer les tâches…" aria-label="Filtrer les tâches" type="search" className="pl-8" />
            </div>
          }
          filters={
            <>
              <Button variant={onlyOverdue ? "secondary" : "outline"} aria-pressed={onlyOverdue} className={cn(onlyOverdue && "border-urgent")} onClick={() => setOnlyOverdue((v) => !v)}>
                En retard
              </Button>
              {filtering && (
                <Button variant="ghost" onClick={() => (setSearch(""), setOnlyOverdue(false))}>
                  <X aria-hidden /> Effacer les filtres
                </Button>
              )}
            </>
          }
        />
      )}

      <p role="status" className="type-caption text-muted-foreground">
        {filtering
          ? "Filtre actif : le déplacement des tâches est désactivé. Effacez le filtre pour réorganiser."
          : cards.length > 0 && "Pour déplacer une tâche : glissez sa poignée, ou ouvrez son menu « ··· » puis « Déplacer vers »."}
      </p>

      <SegmentedControl
        label="Colonne affichée"
        fullWidth
        className="md:hidden"
        size="sm"
        value={column}
        onValueChange={setColumn}
        options={CARD_STATUSES.map((s) => ({
          value: s,
          ariaLabel: `${STATUS_META[s].label}, ${columns[s].length} tâche${columns[s].length > 1 ? "s" : ""}`,
          label: (
            <span className="flex flex-col items-center leading-tight">
              <span>{STATUS_META[s].label}</span>
              <span className="text-xs font-semibold tabular-nums">{columns[s].length}</span>
            </span>
          ),
        }))}
      />

      <DndContext
        sensors={sensors}
        collisionDetection={collisions}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => (setDrag(null), setActiveId(null))}
        accessibility={{
          announcements: makeAnnouncements(byId),
          screenReaderInstructions: { draggable: "Pour déplacer cette tâche : Espace pour la saisir, flèches pour la déplacer, Espace pour la déposer, Échap pour annuler." },
        }}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          {CARD_STATUSES.map((s) => (
            <BoardColumn
              key={s}
              status={s}
              ids={columns[s]}
              byId={byId}
              projectId={projectId}
              locked={filtering}
              target={!!activeId && columns[s].includes(activeId)}
              className={cn(s !== column && "max-md:hidden")}
              onOpen={(card) => setCardDialog({ card, status: card.status })}
              onMoveTo={moveTo}
            />
          ))}
        </div>
        <DragOverlay>{activeCard ? <CardBody card={activeCard} overlay /> : null}</DragOverlay>
      </DndContext>

      <div id="code-et-claude" className="scroll-mt-4 space-y-4">
        <RepoPanel repos={project.repos} />
        <ClaudePanel project={project} />
      </div>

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
      <ProjectDialog open={editProject} onOpenChange={setEditProject} project={project} />
    </PageShell>
  );
}
