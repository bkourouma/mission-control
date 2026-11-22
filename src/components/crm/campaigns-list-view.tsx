"use client";

import { ChevronRight, Edit2, Plus, Target, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { CampaignFormDialog } from "@/components/crm/campaign-form";
import { ConfirmDialog } from "@/components/crm/confirm-dialog";
import { FunnelBar, Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { CAMPAIGN_STATUS_LABEL } from "@/lib/crm/core";
import type { CampaignDto } from "@/lib/crm/dto";
import { useCampaigns, useInvalidateCrm } from "@/lib/crm-hooks";

export function CampaignsListView() {
  const { data, isPending, isError, error, refetch } = useCampaigns();
  const invalidate = useInvalidateCrm();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CampaignDto | undefined>();
  const [deleting, setDeleting] = useState<CampaignDto | undefined>();
  const [busy, setBusy] = useState(false);

  const tabs = [
    { href: "/crm", label: "Vue d'ensemble", exact: true },
    { href: "/crm/contacts", label: "Prospects" },
    { href: "/crm/products", label: "Produits & Services" },
    { href: "/events", label: "Événements" },
    { href: "/events/campaigns", label: "Campagnes" },
  ];

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/api/campaigns/${deleting.id}`, { method: "DELETE" });
      toast.success("Campagne supprimée");
      invalidate();
      setDeleting(undefined);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page wide>
      <PageHeader
        icon={<Target className="size-6 text-primary" />}
        title="Campagnes d'Événements"
        subtitle="Regroupe des séries d'événements (tournées régionales, roadshows, cycles de présentations) autour d'un produit ou d'un objectif précis."
        actions={
          <Button onClick={() => { setEditing(undefined); setFormOpen(true); }}>
            <Plus data-icon="inline-start" /> Nouvelle campagne
          </Button>
        }
      />

      <SectionTabs items={tabs} label="Navigation Campagnes" />

      <div className="space-y-4">
        {isPending ? (
          [1, 2, 3].map((i) => <Skeleton key={i} className="h-36 w-full rounded-xl" />)
        ) : isError ? (
          <div role="alert" className="space-y-3 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-urgent">
            <p>{error instanceof Error ? error.message : "Les campagnes n'ont pas pu être chargées."}</p>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Réessayer
            </Button>
          </div>
        ) : !data?.campaigns || data.campaigns.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground space-y-3 rounded-xl border border-border bg-card">
            <Target className="mx-auto size-8 text-muted-foreground/60" />
            <p>Aucune campagne créée pour le moment.</p>
            <Button variant="outline" size="sm" onClick={() => { setEditing(undefined); setFormOpen(true); }}>
              Créer une première campagne
            </Button>
          </div>
        ) : (
          data.campaigns.map((c) => (
            <div
              key={c.id}
              className="rounded-xl border border-border bg-card p-4 space-y-3 hover:border-primary/50 transition-colors"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                      {c.productName || "Multi-produits"}
                    </span>
                    <span className="text-xs text-muted-foreground">· {CAMPAIGN_STATUS_LABEL[c.status]}</span>
                  </div>
                  <h3 className="mt-0.5 break-words text-base font-semibold text-foreground">{c.name}</h3>
                  {c.objective && <p className="text-xs text-muted-foreground mt-1">{c.objective}</p>}
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Modifier la campagne ${c.name}`}
                    onClick={() => {
                      setEditing(c);
                      setFormOpen(true);
                    }}
                  >
                    <Edit2 className="size-3" /> Modifier
                  </Button>
                  <Button size="icon-xs" variant="ghost" onClick={() => setDeleting(c)} title="Supprimer" aria-label={`Supprimer la campagne ${c.name}`}>
                    <Trash2 className="size-3 text-destructive" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              {/* Stats globales de la campagne */}
              <div className="pt-2 border-t border-border/50 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      <strong className="text-foreground">{c.eventCount}</strong> événement(s)
                    </span>
                    <span>
                      <strong className="text-foreground">{c.counts.total}</strong> invités cumulés
                    </span>
                    <span>
                      <strong className="text-ok">{c.counts.accepted}</strong> confirmés
                    </span>
                    <span>
                      <strong className="text-primary">{c.counts.attended}</strong> présents réels
                    </span>
                  </div>
                  <Link href={`/events?campaignId=${c.id}`} className="flex items-center gap-1 text-primary hover:underline pointer-coarse:py-2">
                    Voir les événements <ChevronRight className="size-3" />
                  </Link>
                </div>

                <FunnelBar counts={c.counts} />
              </div>
            </div>
          ))
        )}
      </div>

      <CampaignFormDialog open={formOpen} onOpenChange={setFormOpen} campaign={editing} />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(op) => !op && setDeleting(undefined)}
        title={`Supprimer la campagne « ${deleting?.name} » ?`}
        confirmLabel="Supprimer"
        destructive
        busy={busy}
        onConfirm={handleDelete}
      >
        La campagne sera supprimée. Les événements qui lui étaient rattachés seront conservés comme événements individuels. Cette action est irréversible.
      </ConfirmDialog>
    </Page>
  );
}
