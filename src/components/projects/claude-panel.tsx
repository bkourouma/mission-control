"use client";

import { Bot, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { shortRepoName } from "@/lib/repos";
import { useInvalidateRuns, useRuns } from "@/lib/run-hooks";
import type { ProjectDetailDto, RunDto } from "@/lib/types";

const SHOWN = 5;

/** Ce qui a été confié à Claude sur les dépôts du projet, et le moyen d'en confier davantage. */
export function ClaudePanel({ project }: { project: ProjectDetailDto }) {
  const { data: runs, isLoading, error, refetch } = useRuns(project.id);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const list = runs ?? [];
  const shown = all ? list : list.slice(0, SHOWN);

  return (
    <section aria-label="Claude" className="space-y-2 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Bot className="size-4 text-primary" aria-hidden />
        <h2 className="type-card-title">Claude</h2>
        <span className="hidden text-xs text-muted-foreground sm:inline">demandes confiées sur le code, suivies pas à pas</span>
        <Button variant="outline" className="ml-auto" onClick={() => setOpen(true)} disabled={project.repos.length === 0} title={project.repos.length === 0 ? "Reliez d'abord un dépôt GitHub au projet" : undefined}>
          Confier à Claude
        </Button>
      </div>

      {isLoading ? (
        <div role="status" aria-busy="true" aria-label="Chargement des demandes" className="space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : error && !runs ? (
        <ErrorState className="py-4" title="Impossible de charger les demandes" description={error.message} onRetry={() => void refetch()} />
      ) : list.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {project.repos.length === 0 ? "Reliez un dépôt GitHub (le dossier du code) avec « Modifier le projet » pour pouvoir confier une demande à Claude." : "Rien confié à Claude pour l'instant. Décrivez un bug ou une amélioration avec « Confier à Claude »."}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border/60">
            {shown.map((r) => (
              <li key={r.id}>
                <Link href={`/runs/${r.id}`} className="group flex items-center gap-2.5 rounded py-2 text-sm outline-none pointer-coarse:min-h-11 focus-visible:ring-2 focus-visible:ring-ring">
                  <RunStatusBadge status={r.status} stopRequested={r.stopRequested} className="w-28 justify-center whitespace-nowrap" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium group-hover:underline">{r.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {shortRepoName(r.repo ?? "")}
                      {r.issueNumber ? ` · demande GitHub n°${r.issueNumber}` : ""}
                      {r.prUrl ? " · PR ouverte" : ""} · {ago(r.createdAt)}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {list.length > SHOWN && (
            <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="rounded text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
              {all ? "Réduire" : `Afficher les ${list.length} derniers`}
            </button>
          )}
        </>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          {/* Démonté à la fermeture : le formulaire repart d'un état propre. */}
          <RunForm project={project} onClose={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </section>
  );
}

type Mode = "new" | "existing";

function RunForm({ project, onClose }: { project: ProjectDetailDto; onClose: () => void }) {
  const router = useRouter();
  const invalidate = useInvalidateRuns();
  const [repo, setRepo] = useState(project.repos[0]?.fullName ?? "");
  const [mode, setMode] = useState<Mode>("new");
  const [title, setTitle] = useState("");
  const [issue, setIssue] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    setFieldError(null);
    const issueNumber = Number(issue.replace(/^#/, ""));
    if (mode === "new" && !title.trim()) return setFieldError("Donnez un titre à la demande.");
    if (mode === "existing" && !(Number.isInteger(issueNumber) && issueNumber > 0)) return setFieldError("Indiquez le numéro de la demande GitHub (ex. 12).");
    setBusy(true);
    try {
      const run = await api<RunDto>(`/api/projects/${project.id}/runs`, {
        method: "POST",
        body: { repo, ...(mode === "new" ? { title } : { issueNumber }), ...(body.trim() ? { body } : {}) },
      });
      invalidate(project.id);
      toast.success("Demande déposée : Claude la prendra dès que le relais est libre");
      onClose();
      router.push(`/runs/${run.id}`);
    } catch (err) {
      setError((err as Error).message);
      toast.error("La demande n'a pas été déposée");
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Confier à Claude</DialogTitle>
        <DialogDescription>Décrivez un bug ou une amélioration (une « demande GitHub »). Claude travaille sur une copie à part et vous propose ses changements à relire (pull request). Rien n&apos;est intégré sans vous.</DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {project.repos.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor="run-repo">Dépôt</Label>
            <NativeSelect id="run-repo" value={repo} onChange={(e) => setRepo(e.target.value)}>
              {project.repos.map((r) => (
                <option key={r.id} value={r.fullName}>
                  {r.fullName}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}

        <SegmentedControl
          label="Type de demande"
          fullWidth
          value={mode}
          onValueChange={(v) => {
            setMode(v);
            setFieldError(null);
          }}
          options={[
            { value: "new", label: "Nouvelle demande" },
            { value: "existing", label: "Demande existante" },
          ]}
        />

        {mode === "new" ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="run-title">Titre de la demande</Label>
              <Input id="run-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Le bouton « Enregistrer » ne répond plus" autoFocus aria-invalid={!!fieldError} aria-describedby={fieldError ? "run-title-error" : undefined} />
              <FieldError id="run-title-error">{fieldError}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="run-body">Description (facultatif)</Label>
              <Textarea id="run-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={10_000} rows={5} placeholder="Ce qui ne va pas, comment le reproduire, le résultat attendu…" />
              <p className="text-xs text-muted-foreground">La demande est créée sur GitHub au démarrage, puis Claude la traite.</p>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="run-issue">Numéro de la demande GitHub</Label>
              <Input id="run-issue" value={issue} onChange={(e) => setIssue(e.target.value)} inputMode="numeric" placeholder="12" className="w-32" autoFocus aria-invalid={!!fieldError} aria-describedby={fieldError ? "run-issue-error" : undefined} />
              <FieldError id="run-issue-error">{fieldError}</FieldError>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="run-extra">Consigne en plus (facultatif)</Label>
              <Textarea id="run-extra" value={body} onChange={(e) => setBody(e.target.value)} maxLength={10_000} rows={3} placeholder="Une précision que la demande ne donne pas…" />
            </div>
          </>
        )}

        {error && (
          <Alert variant="error" title="Envoi impossible">
            {error}
          </Alert>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" loading={busy} disabled={!repo}>
            Lancer
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
