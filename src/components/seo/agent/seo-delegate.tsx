"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { useInvalidateRuns } from "@/lib/run-hooks";
import { useInvalidateSeo, useSiteRepo } from "@/lib/seo-hooks";
import type { RunDto, SiteRepoDto } from "@/lib/types";

/** Choix du dépôt qui contient le code du site (enregistré pour la prochaine fois). */
export function SiteRepoSelect({ siteId, id = "site-repo", onLinked }: { siteId: string; id?: string; onLinked?: (repo: SiteRepoDto) => void }) {
  const { data, isPending } = useSiteRepo(siteId);
  const invalidate = useInvalidateSeo();
  const [saving, setSaving] = useState(false);

  const change = async (repoId: string) => {
    setSaving(true);
    try {
      const updated = await api<SiteRepoDto>(`/api/analytics/${siteId}/repo`, { method: "PUT", body: { repoId: repoId || null } });
      invalidate(siteId);
      onLinked?.(updated);
      toast.success(updated.linked ? `Code du site : ${updated.linked.fullName}` : "Dépôt délié");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (isPending) return <NativeSelect id={id} disabled><option>Chargement…</option></NativeSelect>;
  const options = data?.options ?? [];
  if (options.length === 0) return <p className="text-xs text-muted-foreground">Aucun dépôt GitHub n&apos;est relié à un projet : ajoutez celui du site dans Projets → Modifier.</p>;
  return (
    <NativeSelect id={id} value={data?.linked?.id ?? ""} onChange={(e) => void change(e.target.value)} disabled={saving}>
      <option value="">— Aucun dépôt —</option>
      {options.map((o) => (
        <option key={o.id} value={o.id} disabled={!!o.siteId && o.siteId !== siteId}>
          {o.fullName} ({o.projectName}){o.siteId && o.siteId !== siteId ? " · déjà relié à un autre site" : ""}
        </option>
      ))}
    </NativeSelect>
  );
}

/**
 * Confier une recommandation à Claude : une issue est créée sur le dépôt du site, Claude la traite sur une branche à part
 * et ouvre une pull request. Le texte est modifiable avant l'envoi (il vient d'une analyse qui a lu des pages web).
 */
export function DelegateForm({ siteId, initial, onClose }: { siteId: string; initial: { title: string; body: string }; onClose: () => void }) {
  const router = useRouter();
  const { data: repo } = useSiteRepo(siteId);
  const invalidateRuns = useInvalidateRuns();
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = repo?.linked ?? null;

  const submit = async () => {
    if (!linked) return setError("Choisissez d'abord le dépôt qui contient le code du site.");
    if (!title.trim()) return setError("Donnez un titre à l'issue.");
    setError(null);
    setBusy(true);
    try {
      const run = await api<RunDto>(`/api/projects/${linked.projectId}/runs`, { method: "POST", body: { repo: linked.fullName, title, body } });
      invalidateRuns(linked.projectId);
      toast.success("Confié à Claude : il ouvrira une pull request à relire");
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
        <DialogDescription>Claude modifie le code du site sur une branche à part et ouvre une pull request. Rien n&apos;est mis en ligne sans votre relecture.</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="delegate-repo">Dépôt du code du site</Label>
          <SiteRepoSelect siteId={siteId} id="delegate-repo" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="delegate-title">Titre de l&apos;issue</Label>
          <Input id="delegate-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="delegate-body">Consigne</Label>
          <Textarea id="delegate-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={10_000} rows={9} className="max-h-[45vh]" />
          <p className="text-xs text-muted-foreground">Relisez-la : elle vient d&apos;une analyse qui a lu des pages web, dont celles de concurrents.</p>
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={busy || !linked}>
            {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} Confier à Claude
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
