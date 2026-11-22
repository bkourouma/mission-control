"use client";

import { ArrowLeft, ExternalLink, FolderKanban, Lightbulb, Plus, X } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Notice, Section } from "@/components/youtube/parts";
import { api } from "@/lib/api-client";
import { useProjects } from "@/lib/kanban-hooks";
import { IDEA_SOURCE_LABEL, type IdeaDto } from "@/lib/youtube/dto";
import { useIdeas, useInvalidateYoutube } from "@/lib/youtube-hooks";
import { cn } from "@/lib/utils";

const SOURCE_STYLE: Record<IdeaDto["source"], string> = {
  COMPETITOR: "bg-chart-1/15 text-foreground",
  SEARCH: "bg-chart-2/15 text-foreground",
  COMMENT: "bg-chart-3/15 text-foreground",
  MANUAL: "bg-muted text-muted-foreground",
};

/** Une idée : sa source, son intérêt (0-100), et les deux décisions possibles — la planifier dans le Kanban ou l'écarter. */
export function IdeaRow({ idea, compact }: { idea: IdeaDto; compact?: boolean }) {
  const invalidate = useInvalidateYoutube();
  const [picking, setPicking] = useState(false);
  const projects = useProjects();
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);

  const dismiss = async () => {
    try {
      await api(`/api/youtube/ideas/${idea.id}`, { method: "PATCH", body: { status: idea.status === "DISMISSED" ? "NEW" : "DISMISSED" } });
      toast.success(idea.status === "DISMISSED" ? "Idée remise dans « À trier »." : "Idée écartée (retrouve-la dans « Écartées »).");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const active = (projects.data ?? []).filter((p) => p.status === "ACTIVE");

  const toKanban = async () => {
    // Même valeur par défaut que la liste affichée (premier projet ACTIF) : sinon, sans choix explicite, la carte partait
    // dans le premier projet de la liste complète, éventuellement en pause ou terminé, qui n'est même pas proposé.
    const target = projectId || active[0]?.id;
    if (!target) return;
    setBusy(true);
    try {
      await api(`/api/youtube/ideas/${idea.id}/kanban`, { method: "POST", body: { projectId: target } });
      toast.success("Idée ajoutée au Kanban (« À faire »).");
      setPicking(false);
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-wrap items-start gap-3 py-3">
      <span className="mt-0.5 w-9 shrink-0 text-right text-sm font-semibold tabular-nums" title="Intérêt estimé sur 100">
        {Math.round(idea.score)}<span className="sr-only"> sur 100</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{idea.title}</p>
        {!compact && idea.detail && <p className="mt-0.5 text-sm text-muted-foreground">{idea.detail}</p>}
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className={cn("rounded px-1.5 py-px", SOURCE_STYLE[idea.source])}>{IDEA_SOURCE_LABEL[idea.source]}</span>
          {compact && idea.detail && <span className="max-w-xl truncate">{idea.detail}</span>}
          {idea.url && (
            <a href={idea.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 rounded-sm underline-offset-2 hover:text-foreground hover:underline pointer-coarse:min-h-10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              Voir <ExternalLink className="size-3" aria-hidden />
              <span className="sr-only">(nouvel onglet)</span>
            </a>
          )}
          {idea.cardId && <span className="text-ok">dans le Kanban</span>}
        </p>
        {picking && (
          <div className="mt-2 flex flex-wrap items-center gap-2" onKeyDown={(e) => e.key === "Escape" && setPicking(false)}>
            <Label htmlFor={`proj-${idea.id}`} className="sr-only">
              Projet
            </Label>
            <NativeSelect id={`proj-${idea.id}`} value={projectId || active[0]?.id || ""} onChange={(e) => setProjectId(e.target.value)} className="w-56">
              {active.length === 0 && <option value="">Aucun projet actif</option>}
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
            <Button size="sm" onClick={toKanban} disabled={busy || active.length === 0} aria-busy={busy}>
              {busy ? "Ajout…" : "Ajouter"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>
              Annuler
            </Button>
          </div>
        )}
      </div>
      {idea.status !== "PLANNED" && !picking && (
        <div className="flex shrink-0 gap-1">
          {idea.status === "NEW" && (
            <Button size="sm" variant="outline" onClick={() => setPicking(true)}>
              <FolderKanban aria-hidden /> Au Kanban
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" className="pointer-coarse:size-10" onClick={dismiss} aria-label={idea.status === "DISMISSED" ? "Remettre l'idée" : "Écarter l'idée"} title={idea.status === "DISMISSED" ? "Remettre" : "Écarter"}>
            {idea.status === "DISMISSED" ? <Plus aria-hidden /> : <X aria-hidden />}
          </Button>
        </div>
      )}
    </li>
  );
}

const TABS: { status: IdeaDto["status"]; label: string }[] = [
  { status: "NEW", label: "À trier" },
  { status: "PLANNED", label: "Planifiées" },
  { status: "DISMISSED", label: "Écartées" },
];

export function IdeasView() {
  const [status, setStatus] = useState<IdeaDto["status"]>("NEW");
  const [source, setSource] = useState<IdeaDto["source"] | "">("");
  const { data, isPending, error } = useIdeas(status);
  const ideas = (data?.ideas ?? []).filter((i) => !source || i.source === source);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-8">
      <Link href="/youtube" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> YouTube
      </Link>
      <header>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Lightbulb className="size-5" aria-hidden /> Idées de vidéos
        </h1>
        <p className="text-sm text-muted-foreground">
          Rassemblées automatiquement : vidéos de concurrents qui font ×3 leur normale, recherches YouTube qui t&apos;amènent déjà des vues, questions populaires de tes commentaires. L&apos;intérêt (sur 100) mêle la force du signal et sa fraîcheur.
        </p>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Statut des idées" className="flex gap-1 rounded-lg bg-muted/60 p-1">
          {TABS.map((t) => (
            <button
              key={t.status}
              type="button"
              onClick={() => setStatus(t.status)}
              aria-pressed={t.status === status}
              className={cn("rounded-md px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground pointer-coarse:min-h-10 pointer-coarse:py-2.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", t.status === status && "bg-card font-medium text-foreground shadow-sm")}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <Label htmlFor="idea-source" className="text-xs font-normal text-muted-foreground">
            Source
          </Label>
          <NativeSelect id="idea-source" value={source} onChange={(e) => setSource(e.target.value as IdeaDto["source"] | "")} className="w-48">
            <option value="">Toutes</option>
            {(Object.keys(IDEA_SOURCE_LABEL) as IdeaDto["source"][]).map((s) => (
              <option key={s} value={s}>
                {IDEA_SOURCE_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <section aria-label="Liste des idées" aria-busy={isPending} className="rounded-xl border border-border bg-card px-4">
        {isPending ? (
          <div className="space-y-2 py-4">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : error ? (
          <div className="py-4">
            <Notice tone="error">{error.message}</Notice>
          </div>
        ) : ideas.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {source
              ? "Aucune idée de cette source dans cet onglet. Choisis « Toutes » pour tout voir."
              : status === "NEW"
                ? "Rien à trier pour l'instant : de nouvelles idées arrivent à chaque synchronisation."
                : status === "PLANNED"
                  ? "Aucune idée planifiée : envoie une idée au Kanban pour la retrouver ici."
                  : "Aucune idée écartée."}
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {ideas.map((i) => (
              <IdeaRow key={i.id} idea={i} />
            ))}
          </ul>
        )}
      </section>

      <NewIdea />
    </div>
  );
}

function NewIdea() {
  const invalidate = useInvalidateYoutube();
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/api/youtube/ideas", { method: "POST", body: { title, detail: detail || null } });
      setTitle("");
      setDetail("");
      invalidate();
      toast.success("Idée ajoutée.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Ajouter une idée">
      <form onSubmit={submit} className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="idea-title">Sujet</Label>
          <Input id="idea-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-describedby="idea-title-hint" placeholder="Ex. : Je teste 5 agents IA pour répondre à mes clients" />
          <p id="idea-title-hint" className="text-xs text-muted-foreground">Au moins 3 caractères.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="idea-detail">Notes (facultatif)</Label>
          <Textarea id="idea-detail" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={2000} rows={3} />
        </div>
        <Button type="submit" disabled={busy || title.trim().length < 3}>
          <Plus aria-hidden /> {busy ? "Ajout…" : "Ajouter"}
        </Button>
      </form>
    </Section>
  );
}
