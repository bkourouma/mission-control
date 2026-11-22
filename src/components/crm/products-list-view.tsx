"use client";

import { Globe, Package, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/crm/confirm-dialog";
import { Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { ProductFormDialog } from "@/components/crm/product-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import type { ProductDto } from "@/lib/crm/dto";
import { useInvalidateCrm, useProducts } from "@/lib/crm-hooks";

export function ProductsListView() {
  const [includeArchived, setIncludeArchived] = useState(false);
  const { data, isPending, isError, error, refetch } = useProducts(includeArchived);
  const invalidate = useInvalidateCrm();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductDto | undefined>();
  const [deleting, setDeleting] = useState<ProductDto | undefined>();
  const [busy, setBusy] = useState(false);

  const tabs = [
    { href: "/crm", label: "Vue d'ensemble", exact: true },
    { href: "/crm/contacts", label: "Prospects" },
    { href: "/crm/products", label: "Produits & Services" },
    { href: "/events", label: "Événements" },
    { href: "/events/campaigns", label: "Campagnes" },
  ];

  const handleToggleArchive = async (p: ProductDto) => {
    try {
      await api(`/api/products/${p.id}`, {
        method: "PATCH",
        body: { archived: !p.archived },
      });
      toast.success(p.archived ? "Produit réactivé" : "Produit archivé");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/api/products/${deleting.id}`, { method: "DELETE" });
      toast.success("Produit supprimé");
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
        icon={<Package className="size-6 text-primary" />}
        title="Catalogue Produits & Services"
        subtitle="Définit les offres promues lors de tes événements et associées à tes sites internet SEO."
        actions={
          <Button onClick={() => { setEditing(undefined); setFormOpen(true); }}>
            <Plus data-icon="inline-start" /> Nouveau produit / service
          </Button>
        }
      />

      <SectionTabs items={tabs} label="Navigation CRM" />

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span role="status" aria-live="polite">
          {(() => {
            const n = data?.products.length ?? 0;
            return `${n} produit${n > 1 ? "s" : ""} ou service${n > 1 ? "s" : ""}`;
          })()}
        </span>
        <label className="flex min-h-6 cursor-pointer items-center gap-1.5 pointer-coarse:min-h-10">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
            className="size-4 accent-primary pointer-coarse:size-5"
          />
          <span>Afficher les éléments archivés</span>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {isPending ? (
          [1, 2, 3].map((i) => <Skeleton key={i} className="h-44 w-full rounded-xl" />)
        ) : isError ? (
          <div role="alert" className="space-y-3 rounded-xl border border-urgent/30 bg-urgent/10 p-4 text-sm text-urgent sm:col-span-2 lg:col-span-3">
            <p>{error instanceof Error ? error.message : "Le catalogue n'a pas pu être chargé."}</p>
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              Réessayer
            </Button>
          </div>
        ) : !data?.products || data.products.length === 0 ? (
          <div className="sm:col-span-2 lg:col-span-3 py-12 text-center text-sm text-muted-foreground space-y-3">
            <Package className="mx-auto size-8 text-muted-foreground/60" />
            <p>Aucun produit ou service créé pour le moment.</p>
            <Button variant="outline" size="sm" onClick={() => { setEditing(undefined); setFormOpen(true); }}>
              Créer mon premier produit
            </Button>
          </div>
        ) : (
          data.products.map((p) => (
            <div
              key={p.id}
              className={`rounded-xl border p-4 flex flex-col justify-between transition-colors ${
                p.archived ? "border-border/40 bg-muted/20 opacity-70" : "border-border bg-card"
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold tracking-wider uppercase text-muted-foreground">
                      {p.kind === "PRODUCT" ? "Produit" : "Service"}
                    </span>
                    <h3 className="break-words text-base font-semibold text-foreground">{p.name}</h3>
                  </div>
                  {p.archived && (
                    <span className="shrink-0 rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      Archivé
                    </span>
                  )}
                </div>

                {p.tagline && <p className="text-xs text-muted-foreground font-medium">{p.tagline}</p>}
                {p.priceNote && <p className="text-xs text-primary font-semibold">{p.priceNote}</p>}

                {p.siteName && (
                  <div className="flex items-center gap-1 text-xs text-muted-foreground pt-1">
                    <Globe className="size-3 text-muted-foreground shrink-0" />
                    <span>Site lié : </span>
                    <span className="font-medium text-foreground">{p.siteName}</span>
                    {p.siteDomain && <span className="text-[11px]">({p.siteDomain})</span>}
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-4 text-xs text-muted-foreground">
                <div className="flex gap-3">
                  <span>{p.interestedCount} prospect{p.interestedCount > 1 ? "s" : ""}</span>
                  <span>{p.eventCount} événement{p.eventCount > 1 ? "s" : ""}</span>
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={`Modifier ${p.name}`}
                    onClick={() => {
                      setEditing(p);
                      setFormOpen(true);
                    }}
                  >
                    Modifier
                  </Button>
                  <Button size="xs" variant="ghost" aria-label={`${p.archived ? "Désarchiver" : "Archiver"} ${p.name}`} onClick={() => handleToggleArchive(p)}>
                    {p.archived ? "Désarchiver" : "Archiver"}
                  </Button>
                  {p.eventCount === 0 && (
                    <Button size="icon-xs" variant="ghost" onClick={() => setDeleting(p)} title="Supprimer" aria-label={`Supprimer ${p.name}`}>
                      <Trash2 className="size-3 text-destructive" aria-hidden="true" />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <ProductFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        product={editing}
        sites={data?.sites ?? []}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(op) => !op && setDeleting(undefined)}
        title={`Supprimer « ${deleting?.name} » ?`}
        confirmLabel="Supprimer"
        destructive
        busy={busy}
        onConfirm={handleDelete}
      >
        Ce produit n&apos;est lié à aucun événement et sera supprimé définitivement. Cette action est irréversible (vous pouvez l&apos;archiver à la place pour le conserver).
      </ConfirmDialog>
    </Page>
  );
}
