"use client";

import { ArrowDown, ArrowUp, Check, ChevronRight, Lightbulb, Minus, RefreshCw, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { DASH, formatCount } from "@/components/seo/ui/format";
import { isAbortError } from "@/components/seo/writing/service-error";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Skeleton } from "@/components/ui/skeleton";
import {
  IDEA_PRIORITIES,
  IDEA_PRIORITY_LABELS,
  IDEA_SOURCE_LABELS,
  IDEA_TYPES,
  IDEA_TYPE_LABELS,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABELS,
  type IdeaPriority,
  type IdeaToTask,
  type IdeaType,
  type SeoIdeaDto,
  type SeoTaskDto,
  type TaskPriority,
} from "@/lib/seo/actions/types";
import { taskHref } from "@/lib/seo/actions/idea-task-link";
import { cn } from "@/lib/utils";
import type { IdeasApi } from "./api-types";
import {
  DEFAULT_IDEAS_FILTER,
  IDEA_PRIORITY_VARIANTS,
  IDEA_STATUS_CHOICES,
  IDEAS_PAGE,
  ideasShownText,
  isLongValue,
  moreIdeasLabel,
  splitRationaleRows,
  buildTaskOptions,
  countByType,
  ideaPriorityText,
  matchesStatus,
  opportunityBreakdownText,
  opportunityScoreText,
  optimizeHref,
  rationaleRows,
  relativeRefreshLabel,
  sortIdeas,
  suggestedTaskPriority,
  toApiFilter,
  type IdeaStatusChoice,
  type IdeasFilterState,
  type RationaleRow,
} from "./ideas-logic";

const GENERIC_ERROR = "Une erreur est survenue. Réessayez dans un instant.";

function messageOf(error: unknown): string {
  return messageEchec(error, GENERIC_ERROR);
}

/** Pastille de type : neutre, le libellé suffit. */
export function IdeaTypeBadge({ type }: { type: IdeaType }) {
  return <Badge variant="outline">{IDEA_TYPE_LABELS[type]}</Badge>;
}

const PRIORITY_ICONS = { high: ArrowUp, medium: Minus, low: ArrowDown } as const;

/** Chiffres d'une idée. Une valeur longue passe sous son libellé, sur toute la largeur, et se coupe au besoin. */
function Figures({ rows, label }: { rows: RationaleRow[]; label: string }) {
  return (
    <dl aria-label={label} className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-1.5 rounded-lg bg-muted/40 p-3 text-sm sm:grid-cols-2">
      {rows.map((r) => {
        const long = isLongValue(r);
        return (
          <div key={r.key} className={cn("flex min-w-0", long ? "flex-col gap-0.5 sm:col-span-2" : "items-baseline justify-between gap-3")}>
            <dt className="min-w-0 break-words text-muted-foreground">{r.label}</dt>
            <dd className={cn("min-w-0 font-medium tabular-nums wrap-anywhere text-foreground", !long && "text-right")}>{r.value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

// ─────────────────────────────────────────────────────────────
// Carte d'une idée
// ─────────────────────────────────────────────────────────────

export interface IdeaCardProps {
  idea: SeoIdeaDto;
  /** La tâche vient d'être créée depuis cette carte. */
  taskCreated?: boolean;
  /** Les actions lèvent une erreur en cas d'échec : la carte l'affiche et reste utilisable. */
  onDismiss?: (idea: SeoIdeaDto) => Promise<void>;
  onRestore?: (idea: SeoIdeaDto) => Promise<void>;
  onCreateTask?: (idea: SeoIdeaDto, options: IdeaToTask) => Promise<void>;
}

export function IdeaCard({ idea, taskCreated = false, onDismiss, onRestore, onCreateTask }: IdeaCardProps) {
  const uid = useId();
  const [formOpen, setFormOpen] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState<TaskPriority>(() => suggestedTaskPriority(idea));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const rows = useMemo(() => rationaleRows(idea.rationale, idea.opportunity), [idea.rationale, idea.opportunity]);
  const scoreText = opportunityScoreText(idea);
  const { main, rest } = splitRationaleRows(rows);
  const breakdown = opportunityBreakdownText(idea);
  const optimizeLink = optimizeHref(idea);
  const PriorityIcon = PRIORITY_ICONS[idea.priority];

  // Un seul envoi à la fois, même en cas de double clic.
  async function run(action: () => Promise<void>): Promise<boolean> {
    if (sending.current) return false;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      if (!isAbortError(e)) setError(messageOf(e));
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function submitTask() {
    const built = buildTaskOptions({ assignee, dueDate, priority });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    if (!onCreateTask) return;
    const ok = await run(() => onCreateTask(idea, built.options));
    if (ok) setFormOpen(false);
  }

  const tasked = idea.status === "TASKED";
  const dismissed = idea.status === "DISMISSED";

  return (
    <li className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4">
      <article aria-labelledby={`${uid}-t`} className="flex min-w-0 flex-col gap-3">
        <header className="flex min-w-0 flex-col gap-2">
          <h3 id={`${uid}-t`} className="type-card-title break-words text-foreground">
            {idea.title}
          </h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <Badge variant={IDEA_PRIORITY_VARIANTS[idea.priority]}>
              <PriorityIcon data-icon="inline-start" aria-hidden />
              {ideaPriorityText(idea.priority)}
            </Badge>
            <IdeaTypeBadge type={idea.type} />
            <span className="text-xs text-muted-foreground">Source : {IDEA_SOURCE_LABELS[idea.source]}</span>
          </div>
          {idea.page || idea.keyword ? (
            <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
              {idea.page ? (
                <span className="min-w-0 break-all">
                  Page : <span className="text-foreground">{idea.page}</span>
                </span>
              ) : null}
              {idea.keyword ? (
                <span className="min-w-0 break-words">
                  Mot-clé : <span className="text-foreground">{idea.keyword}</span>
                </span>
              ) : null}
            </p>
          ) : null}
        </header>

        <p className="min-w-0 text-sm font-medium tabular-nums wrap-anywhere text-foreground">{scoreText}</p>

        {main.length > 0 ? <Figures rows={main} label="Justification chiffrée" /> : null}

        {breakdown || rest.length > 0 ? (
          <details className="group min-w-0 text-xs text-muted-foreground">
            <summary className="flex w-fit cursor-pointer items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
              <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
              Voir le détail du calcul
            </summary>
            <div className="mt-1 flex min-w-0 flex-col gap-2">
              {breakdown ? <p className="wrap-anywhere">{breakdown}</p> : null}
              {rest.length > 0 ? <Figures rows={rest} label="Autres chiffres" /> : null}
            </div>
          </details>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {tasked || taskCreated ? (
            <p role="status" className="inline-flex items-center gap-1.5 text-sm text-success">
              <Check className="size-4" aria-hidden />
              {taskCreated ? "Tâche créée" : "Transformée en tâche"}
              {idea.taskId ? (
                <Link href={taskHref(idea.siteId, idea.taskId)} className="ml-1 font-medium text-foreground underline underline-offset-2">
                  Voir la tâche
                </Link>
              ) : null}
            </p>
          ) : dismissed ? (
            <>
              <span className="text-sm text-muted-foreground">Écartée</span>
              <Button type="button" variant="outline" size="sm" aria-label={`Rétablir l'idée : ${idea.title}`} disabled={busy || !onRestore} onClick={() => onRestore && void run(() => onRestore(idea))}>
                <Undo2 aria-hidden />
                Rétablir
              </Button>
            </>
          ) : (
            <>
              <Button type="button" size="sm" variant="secondary" aria-label={`Créer une tâche : ${idea.title}`} aria-expanded={formOpen} aria-controls={`${uid}-f`} disabled={busy || formOpen} onClick={() => setFormOpen(true)}>
                Créer une tâche
              </Button>
              {optimizeLink ? (
                <Link href={optimizeLink} aria-label={`Optimiser cette page : ${idea.title}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Optimiser cette page
                </Link>
              ) : null}
              <Button type="button" variant="ghost" size="sm" className="ml-auto" aria-label={`Écarter l'idée : ${idea.title}`} disabled={busy || !onDismiss} onClick={() => onDismiss && void run(() => onDismiss(idea))}>
                <X aria-hidden />
                Écarter
              </Button>
            </>
          )}
        </div>

        {formOpen && !tasked && !taskCreated ? (
          <form
            id={`${uid}-f`}
            className="grid grid-cols-1 gap-3 rounded-lg border border-border p-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submitTask();
            }}
          >
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${uid}-a`}>Responsable (facultatif)</Label>
              <Input id={`${uid}-a`} value={assignee} maxLength={80} onChange={(e) => setAssignee(e.target.value)} />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${uid}-d`}>Échéance (facultatif)</Label>
              <Input id={`${uid}-d`} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={`${uid}-p`}>Priorité de la tâche</Label>
              <NativeSelect id={`${uid}-p`} value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {TASK_PRIORITY_LABELS[p]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-wrap gap-2 sm:col-span-3">
              <Button type="submit" size="sm" loading={busy}>
                {busy ? "Création…" : "Créer"}
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setFormOpen(false)}>
                Annuler
              </Button>
            </div>
          </form>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm text-urgent">
            {error}
          </p>
        ) : null}
      </article>
    </li>
  );
}

// ─────────────────────────────────────────────────────────────
// Onglet
// ─────────────────────────────────────────────────────────────

export function IdeasTab({ api, onTaskCreated }: { api: IdeasApi; onTaskCreated?: (task: SeoTaskDto) => void }) {
  const uid = useId();
  const [filter, setFilter] = useState<IdeasFilterState>(DEFAULT_IDEAS_FILTER);
  const [ideas, setIdeas] = useState<SeoIdeaDto[]>([]);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [retry, setRetry] = useState(0);
  // Dernière demande terminée (clé du filtre + essai) et son erreur éventuelle : « chargement » se déduit, sans état à remettre à zéro.
  const [settled, setSettled] = useState<{ key: string; error: string | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [createdIds, setCreatedIds] = useState<ReadonlySet<string>>(new Set());
  const [now, setNow] = useState<Date | null>(null);
  const [limit, setLimit] = useState(IDEAS_PAGE);
  const seq = useRef(0);
  const lock = useActionLock();
  const { priority: priorityFilter, status: statusFilter } = filter;
  const apiFilter = useMemo(() => toApiFilter({ type: "all", priority: priorityFilter, status: statusFilter }), [priorityFilter, statusFilter]);
  const requestKey = `${priorityFilter}|${statusFilter}|${retry}`;
  const loading = settled?.key !== requestKey;
  const error = loading ? null : (settled?.error ?? null);

  useEffect(() => {
    const mine = ++seq.current;
    void (async () => {
      try {
        const res = await api.listIdeas(apiFilter);
        if (mine !== seq.current) return;
        setIdeas(res.ideas);
        setCreatedIds(new Set());
        setRefreshedAt(res.refreshedAt);
        setNow(new Date());
        setLoaded(true);
        setSettled({ key: requestKey, error: null });
      } catch (e) {
        if (mine !== seq.current || isAbortError(e)) return;
        setSettled({ key: requestKey, error: messageOf(e) });
      }
    })();
    return () => {
      seq.current += 1;
    };
  }, [api, apiFilter, requestKey]);

  async function refresh() {
    if (refreshing || !lock.acquire()) return;
    const mine = ++seq.current;
    setRefreshing(true);
    setActionError(null);
    setNotice("");
    try {
      const res = await api.refreshIdeas(apiFilter);
      if (mine !== seq.current) return;
      setIdeas(res.ideas);
      setRefreshedAt(res.refreshedAt);
      setNow(new Date());
      setLoaded(true);
      setSettled({ key: requestKey, error: null });
      setNotice("Idées actualisées.");
    } catch (e) {
      if (!isAbortError(e)) setActionError(messageOf(e));
      if (loading) setRetry((n) => n + 1); // la lecture en cours a été remplacée : on la relance
    } finally {
      lock.release();
      setRefreshing(false);
    }
  }

  /** Mise à jour optimiste d'une idée ; l'état d'avant est rétabli si l'appel échoue. */
  async function changeStatus(idea: SeoIdeaDto, status: "NEW" | "DISMISSED") {
    setIdeas((list) => list.map((i) => (i.id === idea.id ? { ...i, status } : i)));
    try {
      const saved = await api.setIdeaStatus(idea.id, status);
      setIdeas((list) => list.map((i) => (i.id === idea.id ? saved : i)));
    } catch (e) {
      setIdeas((list) => list.map((i) => (i.id === idea.id ? idea : i)));
      throw e;
    }
    setNotice(status === "DISMISSED" ? `Idée écartée : « ${idea.title} ».` : `Idée rétablie : « ${idea.title} ».`);
  }

  async function createTask(idea: SeoIdeaDto, options: IdeaToTask) {
    const { idea: saved, task } = await api.ideaToTask(idea.id, options);
    setIdeas((list) => list.map((i) => (i.id === idea.id ? saved : i)));
    setCreatedIds((s) => new Set(s).add(idea.id));
    onTaskCreated?.(task);
  }

  // La carte d'une tâche tout juste créée reste visible pour afficher « Tâche créée ».
  const shown = useMemo(
    () =>
      sortIdeas(
        ideas.filter(
          (i) =>
            (filter.type === "all" || i.type === filter.type) &&
            (filter.priority === "all" || i.priority === filter.priority) &&
            (matchesStatus(i, filter.status) || createdIds.has(i.id)),
        ),
      ),
    [ideas, filter, createdIds],
  );
  const counts = useMemo(() => countByType(ideas.filter((i) => matchesStatus(i, filter.status) || createdIds.has(i.id))), [ideas, filter.status, createdIds]);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const visible = shown.slice(0, limit);
  const more = moreIdeasLabel(visible.length, shown.length);

  /** Tout changement de filtre repart des premières idées. */
  const changeFilter = (patch: Partial<IdeasFilterState>) => {
    setFilter((f) => ({ ...f, ...patch }));
    setLimit(IDEAS_PAGE);
  };

  const refreshLabel = !loaded || !now ? DASH : relativeRefreshLabel(refreshedAt, now);
  const showSkeleton = loading && !loaded;

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 text-sm">
          <p className="text-muted-foreground">
            Dernière actualisation : <span className="text-foreground">{refreshLabel}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Le calcul se fait sur vos propres données, sans frais. Les idées sont classées par priorité (haute, moyenne, basse), puis par score d&apos;opportunité, de la plus rentable à la moins rentable.
          </p>
        </div>
        <Button type="button" onClick={() => void refresh()} loading={refreshing} className="self-start sm:self-auto">
          <RefreshCw aria-hidden />
          {refreshing ? "Actualisation…" : "Actualiser"}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:max-w-xl">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${uid}-prio`}>Priorité</Label>
          <NativeSelect id={`${uid}-prio`} value={filter.priority} onChange={(e) => changeFilter({ priority: e.target.value as IdeaPriority | "all" })}>
            <option value="all">Toutes les priorités</option>
            {IDEA_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {IDEA_PRIORITY_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={`${uid}-status`}>Statut</Label>
          <NativeSelect id={`${uid}-status`} value={filter.status} onChange={(e) => changeFilter({ status: e.target.value as IdeaStatusChoice })}>
            {IDEA_STATUS_CHOICES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {/* Téléphone : une rangée qui défile ; au-delà, les pastilles passent à la ligne pour être toutes visibles. */}
      <ScrollRow className="w-full" contentClassName="gap-2 items-center sm:w-full">
        <div role="group" aria-label="Filtrer par type d'idée" className="flex gap-2 sm:min-w-0 sm:flex-wrap">
          {(["all", ...IDEA_TYPES] as const).map((t) => (
            <Button
              key={t}
              type="button"
              size="sm"
              variant={filter.type === t ? "secondary" : "outline"}
              aria-pressed={filter.type === t}
              onClick={() => changeFilter({ type: filter.type === t ? "all" : t })}
              className={cn("rounded-full", filter.type === t && "border-border-strong")}
            >
              {filter.type === t ? <Check aria-hidden /> : null}
              {t === "all" ? "Tous les types" : IDEA_TYPE_LABELS[t]}
              <span className="tabular-nums text-muted-foreground">{formatCount(t === "all" ? total : counts[t])}</span>
            </Button>
          ))}
        </div>
      </ScrollRow>

      {actionError ? (
        <p role="alert" className="text-sm text-urgent">
          {actionError}
        </p>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {notice}
      </p>

      <div aria-busy={loading || refreshing} className="min-w-0">
        {showSkeleton ? (
          <div role="status" aria-label="Chargement des idées" className="flex flex-col gap-3">
            <span className="sr-only">Chargement des idées…</span>
            {[0, 1, 2].map((n) => (
              <Skeleton key={n} className="h-36 w-full rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState title="Les idées n'ont pas pu être chargées" description={error} onRetry={() => setRetry((n) => n + 1)} />
        ) : shown.length === 0 ? (
          filter.type === "all" && filter.priority === "all" && filter.status === "NEW" ? (
            <EmptyState
              bordered
              icon={<Lightbulb />}
              title="Aucune idée nouvelle"
              description="Les idées sont des actions proposées à partir de vos données (positions, audit, Search Console). Cliquez sur « Actualiser », en haut, pour les recalculer sans frais ; puis transformez les plus utiles en tâches."
            />
          ) : (
            <EmptyState
              bordered
              title="Aucune idée pour ces filtres."
              action={
                <Button type="button" variant="outline" size="sm" onClick={() => changeFilter(DEFAULT_IDEAS_FILTER)}>
                  Réinitialiser les filtres
                </Button>
              }
            />
          )
        ) : (
          <div className="flex min-w-0 flex-col gap-3">
          <ul aria-label="Idées du plan d'actions" className="flex min-w-0 list-none flex-col gap-3 p-0">
            {visible.map((idea) => (
              <IdeaCard
                key={idea.id}
                idea={idea}
                taskCreated={createdIds.has(idea.id)}
                onDismiss={(i) => changeStatus(i, "DISMISSED")}
                onRestore={(i) => changeStatus(i, "NEW")}
                onCreateTask={createTask}
              />
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-sm text-muted-foreground">
              {ideasShownText(visible.length, shown.length)}
            </p>
            {more ? (
              <Button type="button" variant="outline" onClick={() => setLimit((n) => n + IDEAS_PAGE)}>
                {more}
              </Button>
            ) : null}
          </div>
          </div>
        )}
      </div>
    </div>
  );
}
