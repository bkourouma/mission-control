"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet } from "@/components/use-element-actions";
import { Globe, Package, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { ProductFormDialog } from "@/components/crm/product-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api-client";
import type { ProductDto } from "@/lib/crm/dto";
import { useInvalidateCrm, useProducts } from "@/lib/crm-hooks";
import { cn } from "@/lib/utils";

export function ProductsListView() {
  const [includeArchived, setIncludeArchived] = useState(false);
  const { data, isPending, isError, isFetching, error, refetch } = useProducts(includeArchived);
  const invalidate = useInvalidateCrm();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductDto | undefined>();
  // La cible reste en mémoire pendant la fermeture, pour que le titre du dialogue ne change pas sous les yeux.
  const [deleting, setDeleting] = useState<ProductDto | undefined>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const deleteKey = deleting && `product:${deleting.id}`;
  const deletePending = useElementBusy(deleteKey);
  // Seule la boîte ouverte de ce produit est fermée par une réussite, même tardive.
  useElementSheet(deleteOpen ? deleteKey : undefined, () => setDeleteOpen(false));
  const [archiving, setArchiving] = useState<string | null>(null);

  const handleToggleArchive = async (p: ProductDto) => {
    setArchiving(p.id);
    try {
      await api(`/api/products/${p.id}`, {
        method: "PATCH",
        body: { archived: !p.archived },
      });
      toast.success(p.archived ? "Produit réactivé" : "Produit archivé");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setArchiving(null);
    }
  };

  // L'erreur remonte au dialogue de confirmation, qui reste ouvert et l'affiche.
  const handleDelete = async () => {
    if (!deleting) return;
    const key = `product:${deleting.id}`;
    await elementActions.run(key, () => api(`/api/products/${deleting.id}`, { method: "DELETE" }));
    toast.success("Produit supprimé");
    invalidate();
    elementActions.leave(key);
  };

  const openNew = () => {
    setEditing(undefined);
    setFormOpen(true);
  };
  const products = data?.products ?? [];
  const grid = "grid gap-4 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <Page wide>
      <PageHeader
        title="Produits & Services"
        description="Les offres présentées lors de vos événements et rattachées à vos sites."
        actions={
          <Button onClick={openNew}>
            <Plus data-icon="inline-start" /> Nouveau produit / service
          </Button>
        }
      />

      <SectionTabs label="Navigation CRM" />

      <div className="type-caption flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
        <span role="status" aria-live="polite">
          {data && `${products.length} produit${products.length > 1 ? "s" : ""} ou service${products.length > 1 ? "s" : ""}`}
        </span>
        <Label className="cursor-pointer gap-2 font-normal pointer-coarse:min-h-11">
          <Switch checked={includeArchived} onCheckedChange={setIncludeArchived} />
          Afficher les éléments archivés
        </Label>
      </div>

      {isError && data && (
        <Alert variant="warning" action={<Button size="sm" variant="outline" onClick={() => void refetch()}>Réessayer</Button>}>
          La mise à jour a échoué : la liste affichée peut dater.
        </Alert>
      )}

      {isPending ? (
        <div className={grid} role="status" aria-busy="true" aria-label="Chargement du catalogue">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      ) : isError && !data ? (
        <ErrorState
          title="Impossible de charger le catalogue"
          description={error instanceof Error ? error.message : "Vérifiez votre connexion, puis réessayez."}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      ) : products.length === 0 ? (
        <EmptyState
          bordered
          icon={<Package />}
          title="Aucun produit ou service"
          description="Décrivez ici vos offres : vous pourrez les associer à vos événements et noter quels prospects s'y intéressent."
          action={
            <Button variant="outline" onClick={openNew}>
              Créer mon premier produit
            </Button>
          }
        />
      ) : (
        <ul className={grid}>
          {products.map((p) => (
            <li key={p.id} className="flex">
              <Card className={cn("w-full justify-between", p.archived && "bg-muted/40")}>
                <CardContent className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline">{p.kind === "PRODUCT" ? "Produit" : "Service"}</Badge>
                    {p.archived && <Badge variant="secondary">Archivé</Badge>}
                  </div>
                  <h2 className="type-card-title break-words">{p.name}</h2>
                  {p.tagline && <p className="type-body break-words text-muted-foreground">{p.tagline}</p>}
                  {p.priceNote && <p className="type-body font-semibold break-words">{p.priceNote}</p>}
                  {p.siteName && (
                    <p className="type-caption flex items-start gap-1.5 text-muted-foreground">
                      <Globe aria-hidden className="mt-0.5 size-3 shrink-0" />
                      <span className="min-w-0 break-words">
                        Site lié : <span className="font-medium text-foreground">{p.siteName}</span>
                        {p.siteDomain && ` (${p.siteDomain})`}
                      </span>
                    </p>
                  )}
                  <p className="type-caption flex gap-3 text-muted-foreground">
                    <span>{p.interestedCount} prospect{p.interestedCount > 1 ? "s" : ""}</span>
                    <span>{p.eventCount} événement{p.eventCount > 1 ? "s" : ""}</span>
                  </p>
                </CardContent>

                <CardContent className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Modifier ${p.name}`}
                    onClick={() => {
                      setEditing(p);
                      setFormOpen(true);
                    }}
                  >
                    Modifier
                  </Button>
                  <Button size="sm" variant="ghost" loading={archiving === p.id} aria-label={`${p.archived ? "Désarchiver" : "Archiver"} ${p.name}`} onClick={() => void handleToggleArchive(p)}>
                    {p.archived ? "Désarchiver" : "Archiver"}
                  </Button>
                  {p.eventCount === 0 && (
                    <Button size="icon-sm" variant="ghost" className="ml-auto" onClick={() => { setDeleting(p); setDeleteOpen(true); }} title="Supprimer" aria-label={`Supprimer ${p.name}`}>
                      <Trash2 className="text-destructive" aria-hidden />
                    </Button>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <ProductFormDialog open={formOpen} onOpenChange={setFormOpen} product={editing} sites={data?.sites ?? []} />

      <ConfirmDialog
        key={deleting?.id ?? "aucun"}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={`Supprimer « ${deleting?.name ?? ""} » ?`}
        description="Ce produit n'est lié à aucun événement et sera supprimé définitivement. Cette action est irréversible (vous pouvez l'archiver à la place pour le conserver)."
        confirmLabel="Supprimer"
        destructive
        errorMessage={failureMessage("La suppression du produit a échoué.")}
        onConfirm={handleDelete}
        confirmDisabled={deletePending}
      >
        {deletePending && (
          <p role="status" className="type-caption text-muted-foreground">
            La suppression de ce produit est en cours.
          </p>
        )}
      </ConfirmDialog>
    </Page>
  );
}
