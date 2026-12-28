"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { createActionLock, runLocked, useActionLock, useLockHeld, useShownRef } from "@/components/seo/actions/action-lock";
import { SendingNote, exitLabel } from "@/components/seo/actions/sending-note";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field-error";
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
  const lock = useActionLock();

  const change = async (repoId: string) => {
    if (!lock.acquire()) return;
    setSaving(true);
    try {
      const updated = await api<SiteRepoDto>(`/api/analytics/${siteId}/repo`, { method: "PUT", body: { repoId: repoId || null } });
      invalidate(siteId);
      onLinked?.(updated);
      toast.success(updated.linked ? `Code du site : ${updated.linked.fullName}` : "Dépôt délié");
    } catch (err) {
      toast.error(messageEchec(err, "Le dépôt du site n'a pas pu être enregistré. Réessayez dans un instant."));
    } finally {
      lock.release();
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

/** Hors du composant : fermer la fenêtre ou quitter l'écran pendant l'envoi ne permet pas de créer deux fois la même demande. */
const DELEGATIONS = createActionLock();

/**
 * Confier une recommandation à Claude : une issue est créée sur le dépôt du site, Claude la traite sur une branche à part
 * et, s'il y a des changements, ouvre une pull request. Le texte est modifiable avant l'envoi (il vient d'une analyse qui a lu des pages web).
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
  const lock = useActionLock();
  const shown = useShownRef();
  const key = JSON.stringify([linked?.fullName, title, body]);
  /** La même demande est partie d'une ouverture précédente de la fenêtre et attend sa réponse. */
  const alreadySent = useLockHeld(DELEGATIONS, key) && !busy;

  const submit = async () => {
    if (!linked) return setError("Choisissez d'abord le dépôt qui contient le code du site.");
    if (!title.trim()) return setError("Donnez un titre à l'issue.");
    if (!lock.acquire()) return;
    setError(null);
    setBusy(true);
    try {
      const run = await runLocked(DELEGATIONS, key, () =>
        api<RunDto>(`/api/projects/${linked.projectId}/runs`, { method: "POST", body: { repo: linked.fullName, title, body } }),
      );
      invalidateRuns(linked.projectId);
      const done = "Confié à Claude : s'il a des changements à proposer, il ouvrira une proposition de modification (PR)";
      const follow = () => router.push(`/runs/${run.id}`);
      if (shown.current) {
        toast.success(done);
        onClose();
        follow();
      } else {
        // Fenêtre fermée pendant l'envoi : l'utilisateur est passé à autre chose, on ne change pas de page à sa place.
        toast.success(done, { action: { label: "Suivre", onClick: follow } });
      }
    } catch (err) {
      const message = messageEchec(err, "La demande n'a pas pu être confiée à Claude. Réessayez dans un instant.");
      if (shown.current) setError(message);
      else toast.error(`« ${title} » : ${message}`);
      setBusy(false);
      lock.release(); // en cas de succès le verrou reste pris : la fenêtre se ferme
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Confier à Claude</DialogTitle>
        <DialogDescription>Claude travaille sur une branche à part et propose ses changements dans une proposition de modification (PR) quand il y en a ; s&apos;il n&apos;y a rien à modifier, il répond seulement dans la demande. Rien n&apos;est en ligne tant qu&apos;elle n&apos;est pas fusionnée puis déployée. Certains dépôts fusionnent automatiquement les propositions de Claude : vérifiez-le avant de confier.</DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5 rounded-lg bg-surface-sunken p-3">
        <p className="font-medium">Ce qui va se passer</p>
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>Le titre et la consigne ci-dessous sont transmis comme une demande (« issue ») {linked ? <>sur le dépôt <span className="font-medium break-all text-foreground">{linked.fullName}</span></> : "sur le dépôt du code du site"}.</li>
          <li>Claude la traite sur une branche à part.</li>
          <li>S&apos;il y a des changements, il les propose dans une proposition de modification (PR). Vous pouvez suivre son travail en direct.</li>
        </ol>
      </div>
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
        <FieldError className="text-sm">{error}</FieldError>
        <SendingNote active={busy} />
        {alreadySent && (
          <p role="status" className="text-sm text-muted-foreground">
            Demande déjà envoyée, en attente de la réponse…
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {exitLabel(busy || alreadySent)}
          </Button>
          <Button type="submit" loading={busy || alreadySent} disabled={!linked}>
            Confier à Claude
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
