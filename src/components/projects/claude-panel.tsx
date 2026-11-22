"use client";

import { Bot, ChevronRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { shortRepoName } from "@/lib/repos";
import { useInvalidateRuns, useRuns } from "@/lib/run-hooks";
import type { ProjectDetailDto, RunDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const SHOWN = 5;

/** Ce qui a été confié à Claude sur les dépôts du projet, et le moyen d'en confier davantage. */
export function ClaudePanel({ project }: { project: ProjectDetailDto }) {
  const { data: runs, isLoading } = useRuns(project.id);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const list = runs ?? [];
  const shown = all ? list : list.slice(0, SHOWN);

  return (
    <section aria-label="Claude" className="space-y-2 rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Bot className="size-4 text-primary" aria-hidden />
        <h2 className="text-sm font-medium">Claude</h2>
        <span className="hidden text-xs text-muted-foreground sm:inline">issues confiées, suivies pas à pas</span>
        <Button size="sm" className="ml-auto pointer-coarse:h-10" onClick={() => setOpen(true)} disabled={project.repos.length === 0} title={project.repos.length === 0 ? "Relie d'abord un dépôt GitHub au projet" : undefined}>
          Confier à Claude
        </Button>
      </div>

      {isLoading ? (
        <p role="status" className="text-xs text-muted-foreground">
          Chargement des demandes…
        </p>
      ) : list.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {project.repos.length === 0 ? "Relie un dépôt GitHub au projet (bouton « Modifier ») pour pouvoir lui confier des issues." : "Rien confié à Claude pour l'instant."}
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
                      {r.issueNumber ? ` · issue n°${r.issueNumber}` : ""}
                      {r.prUrl ? " · PR ouverte" : ""} · {ago(r.createdAt)}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          {list.length > SHOWN && (
            <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="rounded text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10">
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

  const submit = async () => {
    setError(null);
    const issueNumber = Number(issue.replace(/^#/, ""));
    if (mode === "new" && !title.trim()) return setError("Donne un titre à l'issue.");
    if (mode === "existing" && !(Number.isInteger(issueNumber) && issueNumber > 0)) return setError("Indique le numéro de l'issue (ex. 12).");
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
      setBusy(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Confier à Claude</DialogTitle>
        <DialogDescription>Claude travaille sur une branche à part et ouvre une pull request. Rien n&apos;est fusionné sans vous.</DialogDescription>
      </DialogHeader>
      <form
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

        <div className="space-y-1.5">
          <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Type de demande">
            {(
              [
                ["new", "Nouvelle issue"],
                ["existing", "Issue existante"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={cn("rounded-md px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2.5", mode === value ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {mode === "new" ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="run-title">Titre de l&apos;issue</Label>
              <Input id="run-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Le bouton « Enregistrer » ne répond plus" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="run-body">Description (facultatif)</Label>
              <Textarea id="run-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={10_000} rows={5} placeholder="Ce qui ne va pas, comment le reproduire, le résultat attendu…" />
              <p className="text-xs text-muted-foreground">L&apos;issue est créée sur GitHub au démarrage, puis Claude la traite.</p>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="run-issue">Numéro de l&apos;issue</Label>
              <Input id="run-issue" value={issue} onChange={(e) => setIssue(e.target.value)} inputMode="numeric" placeholder="12" className="w-32" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="run-extra">Consigne en plus (facultatif)</Label>
              <Textarea id="run-extra" value={body} onChange={(e) => setBody(e.target.value)} maxLength={10_000} rows={3} placeholder="Une précision que l'issue ne donne pas…" />
            </div>
          </>
        )}

        {error && (
          <p role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} className="pointer-coarse:h-10">
            Annuler
          </Button>
          <Button type="submit" disabled={busy || !repo} className="pointer-coarse:h-10">
            {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} Lancer
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
