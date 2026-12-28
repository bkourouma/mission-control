"use client";

import { Columns3, LayoutList, ListChecks, Plus } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ALREADY_SENT, runLocked, useActionLock } from "@/components/seo/actions/action-lock";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import {
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  TASK_STATUSES,
  TASK_STATUS_LABELS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  nextCompletedAt,
  type SeoTaskDto,
  type TaskStatus,
} from "@/lib/seo/actions/types";
import type { TasksApi } from "./api-types";
import { TaskCard } from "./task-card";
import { DeleteTaskDialog, TaskFormDialog, errorMessage, type TaskFormPayload } from "./task-dialogs";
import {
  DEFAULT_TASKS_FILTER,
  applyLocalFilter,
  countOverdue,
  countsLabel,
  groupByStatus,
  localToday,
  matchesApiFilter,
  parseChoice,
  sortTasks,
  toApiFilter,
  type TasksFilterState,
} from "./tasks-logic";

type View = "list" | "board";

const VIEWS: ReadonlyArray<{ value: View; label: string; icon: React.ReactNode }> = [
  { value: "list", label: "Liste", icon: <LayoutList /> },
  { value: "board", label: "Tableau", icon: <Columns3 /> },
];

/** Onglet « Tâches » du plan d'actions : liste ou tableau, filtres, création, modification et suppression. */
export function TasksTab({ api }: { api: TasksApi }) {
  const uid = useId();
  const [view, setView] = useState<View>("list");
  const [filter, setFilter] = useState<TasksFilterState>(DEFAULT_TASKS_FILTER);
  const [tasks, setTasks] = useState<SeoTaskDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [retry, setRetry] = useState(0);
  // Dernière demande terminée (clé du filtre + essai) et son erreur : « chargement » se déduit, sans état à remettre à zéro.
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  // Jour local, connu seulement côté navigateur après le premier chargement : évite tout écart d'hydratation.
  const [today, setToday] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<ReadonlySet<string>>(new Set());
  const [form, setForm] = useState<{ task?: SeoTaskDto } | null>(null);
  const [toDelete, setToDelete] = useState<SeoTaskDto | null>(null);
  const seq = useRef(0);
  const lock = useActionLock();

  const { status, type, priority, overdueOnly } = filter;
  const apiFilter = useMemo(() => toApiFilter({ status, type, priority }), [status, type, priority]);
  const requestKey = `${status}|${type}|${priority}|${retry}`;
  const loading = settled?.key !== requestKey;
  const error = loading ? null : (settled?.error ?? null);

  useEffect(() => {
    const mine = ++seq.current;
    void (async () => {
      try {
        const res = await api.listTasks(apiFilter);
        if (mine !== seq.current) return;
        setTasks(res);
        setToday(localToday(new Date()));
        setLoaded(true);
        setSettled({ key: requestKey, error: null });
      } catch (e) {
        if (mine !== seq.current || isAbortError(e)) return;
        setSettled({ key: requestKey, error: errorMessage(e) });
      }
    })();
    return () => {
      seq.current += 1;
    };
  }, [api, apiFilter, requestKey]);

  const replace = (saved: SeoTaskDto) => setTasks((list) => list.map((t) => (t.id === saved.id ? saved : t)));

  /** Changement de statut optimiste ; l'état d'avant est rétabli si l'appel échoue, et `completedAt` vient du serveur. */
  async function changeStatus(task: SeoTaskDto, to: TaskStatus) {
    if (pending.has(task.id) || !lock.acquire(task.id)) return;
    setPending((s) => new Set(s).add(task.id));
    setActionError(null);
    setNotice("");
    replace({ ...task, status: to, completedAt: nextCompletedAt({ from: task.status, to, completedAt: task.completedAt, now: new Date() }) });
    try {
      replace(await api.updateTask(task.id, { status: to }));
      setNotice(`Statut de « ${task.title} » mis à jour : ${TASK_STATUS_LABELS[to]}.`);
    } catch (e) {
      replace(task);
      if (!isAbortError(e)) setActionError(errorMessage(e));
    } finally {
      lock.release(task.id);
      setPending((s) => {
        const next = new Set(s);
        next.delete(task.id);
        return next;
      });
    }
  }

  // Le verrou est ici et non dans le formulaire : fermer la fenêtre pendant l'envoi puis la rouvrir ne renvoie rien.
  async function submitForm(payload: TaskFormPayload) {
    const opened = form;
    if (payload.kind === "create") {
      const saved = await runLocked(lock, `creer:${JSON.stringify(payload.input)}`, () => api.createTask(payload.input));
      setTasks((list) => (matchesApiFilter(saved, apiFilter) ? [saved, ...list] : list));
      setNotice(matchesApiFilter(saved, apiFilter) ? "Tâche créée." : "Tâche créée. Elle n'apparaît pas dans la liste à cause des filtres actifs.");
    } else if (opened?.task) {
      const { id } = opened.task;
      replace(await runLocked(lock, `modifier:${id}`, () => api.updateTask(id, payload.update)));
      setNotice("Tâche modifiée.");
    }
    // Une autre fenêtre a pu être ouverte entre-temps : elle reste ouverte.
    setForm((current) => (current === opened ? null : current));
  }

  async function confirmDelete(task: SeoTaskDto) {
    setToDelete(null);
    if (!lock.acquire(task.id)) {
      setActionError(ALREADY_SENT);
      return;
    }
    setPending((s) => new Set(s).add(task.id));
    setDeleting((s) => new Set(s).add(task.id));
    setActionError(null);
    setNotice("");
    try {
      await api.deleteTask(task.id);
      setTasks((list) => list.filter((t) => t.id !== task.id));
      setNotice("Tâche supprimée.");
    } catch (e) {
      if (!isAbortError(e)) setActionError(`« ${task.title} » n'a pas été supprimée : ${errorMessage(e)}`);
    } finally {
      lock.release(task.id);
      setDeleting((s) => new Set([...s].filter((id) => id !== task.id)));
      setPending((s) => {
        const next = new Set(s);
        next.delete(task.id);
        return next;
      });
    }
  }

  const day = today ?? "";
  const shown = useMemo(() => applyLocalFilter(tasks, { overdueOnly }, day), [tasks, overdueOnly, day]);
  const sorted = useMemo(() => sortTasks(shown, day), [shown, day]);
  const columns = useMemo(() => groupByStatus(shown, day), [shown, day]);
  const overdue = countOverdue(shown, day);
  const pressing = shown.filter((t) => t.status !== "DONE" && (t.priority === "URGENT" || t.priority === "HIGH")).length;
  const showSkeleton = loading && !loaded;
  const filtersActive = status !== "all" || type !== "all" || priority !== "all";

  const card = (t: SeoTaskDto, showStatus: boolean) => (
    <TaskCard
      key={t.id}
      task={t}
      today={today}
      showStatus={showStatus}
      busy={pending.has(t.id)}
      deleting={deleting.has(t.id)}
      onChangeStatus={(task, to) => void changeStatus(task, to)}
      onEdit={(task) => setForm({ task })}
      onDelete={setToDelete}
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl label="Présentation des tâches" value={view} onValueChange={setView} options={VIEWS} />
        <Button type="button" onClick={() => setForm({})}>
          <Plus aria-hidden />
          Nouvelle tâche
        </Button>
      </div>

      {loaded && !error && (overdue > 0 || pressing > 0) ? (
        <Alert
          variant={overdue > 0 ? "warning" : "info"}
          role="none"
          title={overdue > 0 ? `À traiter d'abord : ${overdue} tâche${overdue > 1 ? "s" : ""} en retard` : "À traiter d'abord"}
          action={
            overdue > 0 && !overdueOnly ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setFilter((f) => ({ ...f, overdueOnly: true }))}>
                Voir les retards
              </Button>
            ) : undefined
          }
        >
          {pressing > 0 ? `${pressing} tâche${pressing > 1 ? "s" : ""} à priorité haute ou urgente, pas encore faite${pressing > 1 ? "s" : ""}.` : "Elles sont en tête de liste."}
        </Alert>
      ) : null}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${uid}-status`}>Statut</Label>
          <NativeSelect id={`${uid}-status`} value={status} onChange={(e) => setFilter((f) => ({ ...f, status: parseChoice(e.target.value, TASK_STATUSES) }))}>
            <option value="all">Tous</option>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {TASK_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${uid}-type`}>Type</Label>
          <NativeSelect id={`${uid}-type`} value={type} onChange={(e) => setFilter((f) => ({ ...f, type: parseChoice(e.target.value, TASK_TYPES) }))}>
            <option value="all">Tous</option>
            {TASK_TYPES.map((t) => (
              <option key={t} value={t}>
                {TASK_TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${uid}-priority`}>Priorité</Label>
          <NativeSelect id={`${uid}-priority`} value={priority} onChange={(e) => setFilter((f) => ({ ...f, priority: parseChoice(e.target.value, TASK_PRIORITIES) }))}>
            <option value="all">Toutes</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {TASK_PRIORITY_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Label htmlFor={`${uid}-late`} className="pointer-coarse:min-h-11">
          <Checkbox id={`${uid}-late`} checked={overdueOnly} onCheckedChange={(v) => setFilter((f) => ({ ...f, overdueOnly: v === true }))} />
          En retard seulement
        </Label>
        <p role="status" className="text-sm text-muted-foreground">
          {loaded ? countsLabel(shown.length, overdue) : "Chargement…"}
        </p>
      </div>

      {actionError ? (
        <p role="alert" className="text-sm text-urgent">
          {actionError}
        </p>
      ) : null}
      <p role="status" aria-live="polite" className={notice ? "text-sm text-success" : "sr-only"}>
        {notice}
      </p>

      <div aria-busy={loading} className="min-w-0">
        {showSkeleton ? (
          <div role="status" aria-label="Chargement des tâches" className="flex flex-col gap-3">
            <span className="sr-only">Chargement des tâches…</span>
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="h-28 w-full rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState title="Les tâches n'ont pas pu être chargées" description={error} onRetry={() => setRetry((n) => n + 1)} />
        ) : tasks.length === 0 ? (
          filtersActive ? (
            <EmptyState
              bordered
              title="Aucune tâche ne correspond à ces filtres."
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => setFilter(DEFAULT_TASKS_FILTER)}>
                  Réinitialiser les filtres
                </Button>
              }
            />
          ) : (
            <EmptyState
              bordered
              icon={<ListChecks />}
              title="Aucune tâche pour le moment"
              description="Une tâche est une action à mener sur ce site, avec une échéance et un responsable. Créez-en une ici, ou transformez une idée de l'onglet « Idées » en tâche."
              action={
                <Button type="button" variant="outline" onClick={() => setForm({})}>
                  <Plus aria-hidden />
                  Créer une tâche
                </Button>
              }
            />
          )
        ) : shown.length === 0 ? (
          <p role="status" className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            Aucune tâche en retard pour ces filtres.
          </p>
        ) : view === "list" ? (
          <ul aria-label="Tâches du plan d'actions" className="flex list-none flex-col gap-3 p-0">
            {sorted.map((t) => card(t, true))}
          </ul>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {TASK_STATUSES.map((s) => (
              <section key={s} aria-labelledby={`${uid}-col-${s}`} className="flex min-w-0 flex-col gap-3 rounded-xl bg-muted/30 p-2 sm:p-3">
                <h3 id={`${uid}-col-${s}`} className="flex items-baseline justify-between gap-2 text-sm font-semibold">
                  {TASK_STATUS_LABELS[s]}
                  <span className="text-xs font-normal tabular-nums text-muted-foreground">
                    {columns[s].length} tâche{columns[s].length > 1 ? "s" : ""}
                  </span>
                </h3>
                {columns[s].length === 0 ? (
                  <p className="text-xs text-muted-foreground">Aucune tâche.</p>
                ) : (
                  <ul className="flex list-none flex-col gap-3 p-0">{columns[s].map((t) => card(t, false))}</ul>
                )}
              </section>
            ))}
          </div>
        )}
      </div>

      <TaskFormDialog open={form !== null} task={form?.task} onSubmit={submitForm} onClose={() => setForm(null)} />
      <DeleteTaskDialog task={toDelete} onConfirm={(task) => void confirmDelete(task)} onClose={() => setToDelete(null)} />
    </div>
  );
}
