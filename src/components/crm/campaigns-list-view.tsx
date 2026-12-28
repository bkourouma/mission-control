"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet } from "@/components/use-element-actions";
import { CalendarDays, Pencil, Plus, Target, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { accord } from "@/components/crm/crm-format";
import { CampaignFormDialog } from "@/components/crm/campaign-form";
import { CampaignStatusBadge } from "@/components/crm/event-ui";
import { FunnelBar, Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import type { CampaignDto } from "@/lib/crm/dto";
import { useCampaigns, useInvalidateCrm } from "@/lib/crm-hooks";

export function CampaignsListView() {
  const { data, isPending, isError, isFetching, refetch } = useCampaigns();
  const invalidate = useInvalidateCrm();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CampaignDto | undefined>();
  // La cible reste en mémoire pendant la fermeture, pour que le titre du dialogue ne change pas sous les yeux.
  const [deleting, setDeleting] = useState<CampaignDto | undefined>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteKey = deleting && `campaign:${deleting.id}`;
  const deletePending = useElementBusy(deleteKey);
  // Seule la boîte ouverte de cette campagne est fermée par une réussite, même tardive.
  useElementSheet(deleteOpen ? deleteKey : undefined, () => setDeleteOpen(false));

  const openForm = (c?: CampaignDto) => {
    setEditing(c);
    setFormOpen(true);
  };

  const handleDelete = async () => {
    if (!deleting) return;
    const key = `campaign:${deleting.id}`;
    await elementActions.run(key, () => api(`/api/campaigns/${deleting.id}`, { method: "DELETE" }));
    toast.success("Campagne supprimée");
    invalidate();
    elementActions.leave(key);
  };

  return (
    <Page wide>
      <PageHeader
        icon={<Target />}
        title="Campagnes d'événements"
        description="Regroupez une série d'événements (tournée, cycle de présentations) autour d'un produit ou d'un objectif."
        actions={
          <Button onClick={() => openForm()}>
            <Plus data-icon="inline-start" /> Nouvelle campagne
          </Button>
        }
      />

      <SectionTabs label="Navigation Campagnes" />

      {isPending ? (
        <div className="space-y-3" role="status" aria-label="Chargement des campagnes">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : isError && !data ? (
        <ErrorState title="Impossible de charger les campagnes" onRetry={() => void refetch()} retrying={isFetching} />
      ) : !data?.campaigns.length ? (
        <EmptyState
          bordered
          icon={<Target />}
          title="Aucune campagne pour le moment"
          description="Une campagne réunit plusieurs événements et additionne leurs invités, confirmés et présents."
          action={
            <Button variant="outline" onClick={() => openForm()}>
              Créer une première campagne
            </Button>
          }
        />
      ) : (
        <ul className="space-y-3">
          {data.campaigns.map((c) => (
            <li key={c.id} className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-60 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <CampaignStatusBadge status={c.status} />
                    <span className="type-caption text-muted-foreground">{c.productName || "Multi-produits"}</span>
                  </div>
                  <h2 className="type-card-title break-words">{c.name}</h2>
                  {c.objective && <p className="type-body break-words text-muted-foreground">{c.objective}</p>}
                </div>
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="outline" aria-label={`Modifier la campagne ${c.name}`} onClick={() => openForm(c)}>
                    <Pencil data-icon="inline-start" /> Modifier
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Supprimer la campagne ${c.name}`}
                    onClick={() => {
                      setDeleting(c);
                      setDeleteOpen(true);
                    }}
                  >
                    <Trash2 className="text-destructive" aria-hidden />
                  </Button>
                </div>
              </div>

              <div className="space-y-3 border-t border-border pt-3">
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Figure label={c.eventCount > 1 ? "événements" : "événement"} value={c.eventCount} />
                  <Figure label={accord(c.counts.total, "invité cumulé", "invités cumulés")} value={c.counts.total} />
                  <Figure label={accord(c.counts.accepted, "confirmé")} value={c.counts.accepted} />
                  <Figure label={accord(c.counts.attended, "présent réel", "présents réels")} value={c.counts.attended} />
                </dl>
                <FunnelBar counts={c.counts} legend />
                <Link href={`/events?campaignId=${c.id}`} className={buttonVariants({ variant: "outline", size: "sm", className: "pointer-coarse:min-h-11" })}>
                  <CalendarDays data-icon="inline-start" aria-hidden /> Voir les événements
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <CampaignFormDialog open={formOpen} onOpenChange={setFormOpen} campaign={editing} />

      <ConfirmDialog
        key={deleting?.id ?? "aucune"}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Supprimer la campagne « ${deleting?.name} » ?`}
        description="La campagne sera supprimée. Les événements qui lui étaient rattachés seront conservés comme événements individuels. Cette action est irréversible."
        confirmLabel="Supprimer la campagne"
        destructive
        onConfirm={handleDelete}
        errorMessage={failureMessage("La suppression de la campagne a échoué.")}
        confirmDisabled={deletePending}
      >
        {deletePending && (
          <p role="status" className="type-caption text-muted-foreground">
            La suppression de cette campagne est en cours.
          </p>
        )}
      </ConfirmDialog>
    </Page>
  );
}

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex min-w-0 flex-col-reverse">
      <dt className="type-caption text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
