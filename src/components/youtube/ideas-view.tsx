"use client";

import { ExternalLink, FolderKanban, Lightbulb, Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { useProjects } from "@/lib/kanban-hooks";
import { IDEA_SOURCE_LABEL, type IdeaDto } from "@/lib/youtube/dto";
import { useIdeas, useInvalidateYoutube } from "@/lib/youtube-hooks";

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
      toast.success(idea.status === "DISMISSED" ? "Idée remise dans « À trier »." : "Idée écartée (retrouvez-la dans « Écartées »).");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const toKanban = async () => {
    const target = projectId || projects.data?.[0]?.id;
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

  const active = (projects.data ?? []).filter((p) => p.status === "ACTIVE");

  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
      <span className="flex w-12 shrink-0 flex-col items-center rounded-lg bg-surface-sunken py-1" title="Intérêt estimé sur 100">
        <span className="text-base leading-tight font-semibold tabular-nums">{Math.round(idea.score)}</span>
        <span aria-hidden className="text-[11px] leading-tight text-muted-foreground">/100</span>
        <span className="sr-only">intérêt sur 100</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium break-words">{idea.title}</p>
        {idea.detail && <p className={compact ? "mt-0.5 line-clamp-2 text-xs break-words text-muted-foreground" : "mt-0.5 text-sm break-words text-muted-foreground"}>{idea.detail}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary">{IDEA_SOURCE_LABEL[idea.source]}</Badge>
          {idea.cardId && <Badge variant="success">dans le Kanban</Badge>}
          {idea.url && (
            <a href={idea.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-sm underline-offset-2 hover:text-foreground hover:underline pointer-coarse:min-h-11 pointer-coarse:min-w-11 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              Voir <ExternalLink className="size-3" aria-hidden />
              <span className="sr-only">(nouvel onglet)</span>
            </a>
          )}
        </p>
        {picking && (
          <div className="mt-2 flex flex-wrap items-center gap-2" onKeyDown={(e) => e.key === "Escape" && setPicking(false)}>
            <Label htmlFor={`proj-${idea.id}`} className="sr-only">
              Projet
            </Label>
            <NativeSelect id={`proj-${idea.id}`} value={projectId || active[0]?.id || ""} onChange={(e) => setProjectId(e.target.value)} className="w-full sm:w-56">
              {active.length === 0 && <option value="">Aucun projet actif</option>}
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
            <Button size="sm" variant="outline" onClick={toKanban} loading={busy} disabled={active.length === 0}>
              {busy ? "Ajout…" : "Ajouter"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>
              Annuler
            </Button>
          </div>
        )}
      </div>
      {idea.status !== "PLANNED" && !picking && (
        <div className="flex shrink-0 gap-1 max-sm:w-full max-sm:justify-end">
          {idea.status === "NEW" && (
            <Button size="sm" variant="outline" onClick={() => setPicking(true)}>
              <FolderKanban aria-hidden /> Au Kanban
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" onClick={dismiss} aria-label={idea.status === "DISMISSED" ? "Remettre l'idée" : "Écarter l'idée"} title={idea.status === "DISMISSED" ? "Remettre" : "Écarter"}>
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

const EMPTY: Record<IdeaDto["status"], { title: string; description: string }> = {
  NEW: { title: "Rien à trier pour l'instant", description: "De nouvelles idées arrivent à chaque synchronisation. Vous pouvez aussi noter la vôtre." },
  PLANNED: { title: "Aucune idée planifiée", description: "Envoyez une idée au Kanban pour la retrouver ici." },
  DISMISSED: { title: "Aucune idée écartée", description: "Les idées que vous écartez restent consultables ici." },
};

export function IdeasView() {
  const [status, setStatus] = useState<IdeaDto["status"]>("NEW");
  const [source, setSource] = useState<IdeaDto["source"] | "">("");
  const [adding, setAdding] = useState(false);
  const { data, isPending, error, refetch, isFetching } = useIdeas(status);
  const ideas = (data?.ideas ?? []).filter((i) => !source || i.source === source);

  return (
    <PageShell size="narrow">
      <PageHeader
        title="Idées de vidéos"
        icon={<Lightbulb />}
        breadcrumbs={[{ label: "YouTube", href: "/youtube" }, { label: "Idées de vidéos" }]}
        description="Rassemblées automatiquement : vidéos de concurrents qui font ×3 leur normale, recherches YouTube qui vous amènent déjà des vues, questions populaires de vos commentaires. L'intérêt (sur 100) mêle la force du signal et sa fraîcheur."
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Ajouter une idée
          </Button>
        }
      />

      <Tabs value={status} onValueChange={(v) => setStatus(v as IdeaDto["status"])} className="gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList aria-label="Statut des idées">
            {TABS.map((t) => (
              <TabsTrigger key={t.status} value={t.status} className="px-3">
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="flex items-center gap-2 max-sm:w-full">
            <Label htmlFor="idea-source" className="text-muted-foreground">
              Source
            </Label>
            <NativeSelect id="idea-source" value={source} onChange={(e) => setSource(e.target.value as IdeaDto["source"] | "")} className="w-48 max-sm:flex-1">
              <option value="">Toutes</option>
              {(Object.keys(IDEA_SOURCE_LABEL) as IdeaDto["source"][]).map((s) => (
                <option key={s} value={s}>
                  {IDEA_SOURCE_LABEL[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        <TabsContent value={status}>
          <section aria-label="Liste des idées" aria-busy={isPending}>
            {isPending ? (
              <div className="space-y-2" role="status" aria-label="Chargement des idées">
                <Skeleton className="h-20 rounded-xl" />
                <Skeleton className="h-20 rounded-xl" />
                <Skeleton className="h-20 rounded-xl" />
              </div>
            ) : error ? (
              <ErrorState description={error.message} onRetry={() => refetch()} retrying={isFetching} />
            ) : ideas.length === 0 ? (
              source ? (
                <EmptyState
                  bordered
                  icon={<Lightbulb />}
                  title="Aucune idée de cette source dans cet onglet"
                  action={
                    <Button variant="outline" onClick={() => setSource("")}>
                      Voir toutes les sources
                    </Button>
                  }
                />
              ) : (
                <EmptyState bordered icon={<Lightbulb />} title={EMPTY[status].title} description={EMPTY[status].description} />
              )
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border bg-card px-4 shadow-xs">
                {ideas.map((i) => (
                  <IdeaRow key={i.id} idea={i} />
                ))}
              </ul>
            )}
          </section>
        </TabsContent>
      </Tabs>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ajouter une idée</DialogTitle>
            <DialogDescription>Elle rejoint la liste « À trier ».</DialogDescription>
          </DialogHeader>
          <NewIdea onAdded={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}

function NewIdea({ onAdded }: { onAdded: () => void }) {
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
      onAdded();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="idea-title">Sujet</Label>
        <Input id="idea-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} aria-describedby="idea-title-hint" placeholder="Ex. : Je teste 5 agents IA pour répondre à mes clients" />
        <p id="idea-title-hint" className="type-caption text-muted-foreground">
          Au moins 3 caractères.
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="idea-detail">Notes (facultatif)</Label>
        <Textarea id="idea-detail" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={2000} rows={3} />
      </div>
      <Button type="submit" loading={busy} disabled={title.trim().length < 3}>
        {!busy && <Plus aria-hidden />} {busy ? "Ajout…" : "Ajouter"}
      </Button>
    </form>
  );
}
