"use client";

import { LayoutList, Plus, Columns3 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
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
import { cn } from "@/lib/utils";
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

const VIEWS: ReadonlyArray<{ value: View; label: string; Icon: typeof LayoutList }> = [
  { value: "list", label: "Liste", Icon: LayoutList },
  { value: "board", label: "Tableau", Icon: Columns3 },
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
  const [form, setForm] = useState<{ task?: SeoTaskDto } | null>(null);
  const [toDelete, setToDelete] = useState<SeoTaskDto | null>(null);
  const seq = useRef(0);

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
    if (pending.has(task.id)) return;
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
      setPending((s) => {
        const next = new Set(s);
        next.delete(task.id);
        return next;
      });
    }
  }

  async function submitForm(payload: TaskFormPayload) {
    if (payload.kind === "create") {
      const saved = await api.createTask(payload.input);
      setTasks((list) => (matchesApiFilter(saved, apiFilter) ? [saved, ...list] : list));
      setNotice(matchesApiFilter(saved, apiFilter) ? "Tâche créée." : "Tâche créée. Elle n'apparaît pas dans la liste à cause des filtres actifs.");
    } else if (form?.task) {
      replace(await api.updateTask(form.task.id, payload.update));
      setNotice("Tâche modifiée.");
    }
    setForm(null);
  }

  async function confirmDelete(task: SeoTaskDto) {
    await api.deleteTask(task.id);
    setTasks((list) => list.filter((t) => t.id !== task.id));
    setNotice("Tâche supprimée.");
    setToDelete(null);
  }

  const day = today ?? "";
  const shown = useMemo(() => applyLocalFilter(tasks, { overdueOnly }, day), [tasks, overdueOnly, day]);
  const sorted = useMemo(() => sortTasks(shown, day), [shown, day]);
  const columns = useMemo(() => groupByStatus(shown, day), [shown, day]);
  const overdue = countOverdue(shown, day);
  const showSkeleton = loading && !loaded;
  const filtersActive = status !== "all" || type !== "all" || priority !== "all";

  const card = (t: SeoTaskDto, showStatus: boolean) => (
    <TaskCard
      key={t.id}
      task={t}
      today={today}
      showStatus={showStatus}
      busy={pending.has(t.id)}
      onChangeStatus={(task, to) => void changeStatus(task, to)}
      onEdit={(task) => setForm({ task })}
      onDelete={setToDelete}
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Présentation des tâches" className="inline-flex self-start rounded-lg border border-border p-0.5">
          {VIEWS.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10",
                view === value ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="size-4" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <Button type="button" onClick={() => setForm({})} className="self-start sm:self-auto">
          <Plus aria-hidden />
          Nouvelle tâche
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
        <label htmlFor={`${uid}-late`} className="inline-flex items-center gap-2 text-sm pointer-coarse:min-h-10">
          <input
            id={`${uid}-late`}
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setFilter((f) => ({ ...f, overdueOnly: e.target.checked }))}
            className="size-4 accent-primary"
          />
          En retard seulement
        </label>
        <p role="status" className="text-sm text-muted-foreground">
          {loaded ? countsLabel(shown.length, overdue) : "Chargement…"}
        </p>
      </div>

      {actionError ? (
        <p role="alert" className="text-sm text-urgent">
          {actionError}
        </p>
      ) : null}
      <p role="status" aria-live="polite" className={notice ? "text-sm text-ok" : "sr-only"}>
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
          <div role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-4 text-sm">
            <p className="text-urgent">{error}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setRetry((n) => n + 1)}>
              Réessayer
            </Button>
          </div>
        ) : tasks.length === 0 ? (
          filtersActive ? (
            <div role="status" className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              <p>Aucune tâche ne correspond à ces filtres.</p>
              <Button type="button" variant="outline" size="sm" onClick={() => setFilter(DEFAULT_TASKS_FILTER)}>
                Réinitialiser les filtres
              </Button>
            </div>
          ) : (
            <div role="status" className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              <p>Aucune tâche. Créez-en une ou transformez une idée.</p>
              <Button type="button" size="sm" onClick={() => setForm({})}>
                <Plus aria-hidden />
                Nouvelle tâche
              </Button>
            </div>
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
      <DeleteTaskDialog task={toDelete} onConfirm={confirmDelete} onClose={() => setToDelete(null)} />
    </div>
  );
}
