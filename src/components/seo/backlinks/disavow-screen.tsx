"use client";

/**
 * Page « Liste de désaveu » : les domaines et pages à signaler à Google comme liens à ignorer.
 * L'application n'envoie RIEN à Google : elle tient la liste et prépare le fichier à déposer dans la Search Console.
 */
import { ArrowLeft, Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ConfirmDialog } from "@/components/crm/confirm-dialog";
import { SectionHeader } from "@/components/seo/ui";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { DisavowHelp } from "./disavow-help";
import { DisavowList } from "./disavow-list";
import { disavowEntryUrl, disavowFileUrl, disavowListUrl, entryCountLabel, type DisavowEntry, type DisavowList as DisavowListData } from "./disavow-logic";
import { DisavowNoteDialog } from "./disavow-note-dialog";
import { ErrorBlock } from "./parts";
import { apiErrorMessage, fetchJson } from "./table-logic";
import { useFetched } from "./use-fetched";

export function DisavowScreen({ siteId }: { siteId: string }) {
  const { data, loading, error, retry, replace } = useFetched<DisavowListData>(disavowListUrl(siteId));
  const [editing, setEditing] = useState<DisavowEntry | null>(null);
  const [removing, setRemoving] = useState<DisavowEntry | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const items = data?.items ?? [];

  function update(next: DisavowEntry[]) {
    replace({ items: next, total: next.length });
  }

  async function confirmRemove() {
    if (!removing) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await fetchJson<{ ok: true }>(disavowEntryUrl(siteId, removing.id), { method: "DELETE" });
      update(items.filter((e) => e.id !== removing.id));
      setRemoving(null);
    } catch (err) {
      setRemoveError(apiErrorMessage(err));
    } finally {
      setRemoveBusy(false);
    }
  }

  const canDownload = items.length > 0;
  const actions = (
    <>
      <Link href={`/seo/${encodeURIComponent(siteId)}/backlinks`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-10")}>
        <ArrowLeft aria-hidden /> Retour aux backlinks
      </Link>
      {canDownload ? (
        <a href={disavowFileUrl(siteId)} download className={cn(buttonVariants({ size: "sm" }), "pointer-coarse:min-h-10")}>
          <Download aria-hidden /> Télécharger le fichier de désaveu
        </a>
      ) : (
        <Button type="button" size="sm" disabled className="pointer-coarse:min-h-10">
          <Download aria-hidden /> Télécharger le fichier de désaveu
        </Button>
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <SectionHeader
        as="h2"
        title="Liste de désaveu"
        description="Les domaines et les pages dont vous demandez à Google d'ignorer les liens vers votre site."
        actions={actions}
      />
      <DisavowHelp />

      {error ? (
        <ErrorBlock message={error} onRetry={retry} />
      ) : loading || !data ? (
        <div className="space-y-2" aria-busy="true" role="status" aria-label="Chargement de la liste de désaveu">
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title="La liste de désaveu est vide"
          description="Aucun lien n'a été signalé. Dans l'onglet Domaines ou Liens de l'écran Backlinks, utilisez « Ajouter au désaveu » sur un lien manifestement artificiel : il apparaîtra ici, et vous pourrez alors télécharger le fichier."
        />
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            {entryCountLabel(data.total)}
          </p>
          <DisavowList items={items} onEditNote={setEditing} onRemove={(e) => { setRemoveError(null); setRemoving(e); }} />
        </div>
      )}

      <DisavowNoteDialog siteId={siteId} entry={editing} onClose={() => setEditing(null)} onSaved={(saved) => update(items.map((e) => (e.id === saved.id ? saved : e)))} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Retirer de la liste de désaveu ?"
        confirmLabel="Retirer"
        destructive
        busy={removeBusy}
        onConfirm={() => void confirmRemove()}
      >
        <span className="block break-all">{removing?.value}</span>
        <span className="mt-2 block">
          Cette entrée ne figurera plus dans le prochain fichier. Pensez à déposer le nouveau fichier chez Google pour que le changement soit pris en compte.
        </span>
        {removeError ? (
          <span role="alert" className="mt-2 block text-destructive">
            {removeError}
          </span>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
