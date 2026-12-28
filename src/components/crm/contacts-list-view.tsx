"use client";

import { Check, FileUp, Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ContactFormDialog } from "@/components/crm/contact-form";
import { ImportContactsDialog } from "@/components/crm/import-contacts-dialog";
import { Page, PageHeader, SectionTabs, StatusBadge, plannedDate } from "@/components/crm/parts";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterBar } from "@/components/ui/toolbar";
import { CONTACT_SOURCES, CONTACT_STATUSES, SOURCE_LABEL, STATUS_LABEL } from "@/lib/crm/core";
import { useContacts, useProducts } from "@/lib/crm-hooks";
import { shortDate } from "@/lib/format";

export function ContactsListView() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? "";
  const source = searchParams.get("source") ?? "";
  const tag = searchParams.get("tag") ?? "";
  const productId = searchParams.get("productId") ?? "";
  const due = searchParams.get("due") === "1";
  const archived = searchParams.get("archived") === "1";

  const { data, isPending, isError, isFetching, error, refetch } = useContacts({ q, status, source, tag, productId, due, archived });
  const products = useProducts();

  const [newContactOpen, setNewContactOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [searchVal, setSearchVal] = useState(q);

  const updateParam = (key: string, value: string | null) => {
    const sp = new URLSearchParams(searchParams.toString());
    if (value) sp.set(key, value);
    else sp.delete(key);
    router.replace(`/crm/contacts?${sp.toString()}`);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    updateParam("q", searchVal.trim() || null);
  };

  const hasFilters = Boolean(q || status || source || tag || productId || due || archived);
  const activeCount = [status, source, tag, productId, due].filter(Boolean).length;
  const clearFilters = () => {
    setSearchVal("");
    router.replace("/crm/contacts");
  };

  const filters = (
    <>
      <NativeSelect aria-label="Filtrer par statut" value={status} onChange={(e) => updateParam("status", e.target.value || null)} className="w-full lg:w-auto">
        <option value="">Tous les statuts</option>
        {CONTACT_STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]} ({data?.byStatus[s] ?? 0})
          </option>
        ))}
      </NativeSelect>

      <NativeSelect aria-label="Filtrer par source" value={source} onChange={(e) => updateParam("source", e.target.value || null)} className="w-full lg:w-auto">
        <option value="">Toutes les sources</option>
        {CONTACT_SOURCES.map((src) => (
          <option key={src} value={src}>
            {SOURCE_LABEL[src]}
          </option>
        ))}
      </NativeSelect>

      <NativeSelect aria-label="Filtrer par produit d'intérêt" value={productId} onChange={(e) => updateParam("productId", e.target.value || null)} className="w-full lg:w-auto lg:max-w-64">
        <option value="">Tous les produits d&apos;intérêt</option>
        {(products.data?.products ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            Intérêt : {p.name}
          </option>
        ))}
      </NativeSelect>

      {data?.tags && data.tags.length > 0 && (
        <NativeSelect aria-label="Filtrer par étiquette" value={tag} onChange={(e) => updateParam("tag", e.target.value || null)} className="w-full lg:w-auto">
          <option value="">Toutes les étiquettes</option>
          {data.tags.map((t) => (
            <option key={t} value={t}>
              #{t}
            </option>
          ))}
        </NativeSelect>
      )}

      <Button type="button" variant={due ? "secondary" : "outline"} aria-pressed={due} onClick={() => updateParam("due", due ? null : "1")}>
        {due && <Check aria-hidden />} Relances dues
      </Button>
    </>
  );

  const contacts = data?.contacts ?? [];

  return (
    <Page wide>
      <PageHeader
        title="Prospects"
        description="Vos contacts, leur étape, leur origine et la prochaine relance."
        actions={
          <>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <FileUp data-icon="inline-start" /> Importer CSV
            </Button>
            <Button onClick={() => setNewContactOpen(true)}>
              <Plus data-icon="inline-start" /> Nouveau prospect
            </Button>
          </>
        }
      />

      <SectionTabs label="Navigation CRM" />

      <FilterBar
        collapsible
        activeCount={activeCount}
        className="lg:[&>[role=search]]:w-full!"
        search={
          <form onSubmit={handleSearchSubmit} className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                aria-label="Rechercher un prospect"
                placeholder="Nom, entreprise, ville…"
                value={searchVal}
                onChange={(e) => setSearchVal(e.target.value)}
                className="pl-8"
              />
            </div>
            <Button type="submit" variant="secondary" aria-label="Rechercher">
              <Search aria-hidden className="sm:hidden" />
              <span className="max-sm:sr-only">Rechercher</span>
            </Button>
          </form>
        }
        filters={filters}
      />

      {isError && data && (
        <Alert variant="warning" action={<Button size="sm" variant="outline" onClick={() => void refetch()}>Réessayer</Button>}>
          La mise à jour a échoué : la liste affichée peut dater.
        </Alert>
      )}

      {data && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="type-caption text-muted-foreground" role="status" aria-live="polite">
            {contacts.length} prospect{contacts.length > 1 ? "s" : ""}
            {hasFilters ? " correspondant aux filtres" : ""}
          </p>
          {hasFilters && contacts.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
              Effacer les filtres
            </Button>
          )}
        </div>
      )}

      {isPending ? (
        <div className="space-y-2" role="status" aria-busy="true" aria-label="Chargement des prospects">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg max-md:h-40" />
          ))}
        </div>
      ) : isError && !data ? (
        <ErrorState
          title="Impossible de charger les prospects"
          description={error instanceof Error ? error.message : "Vérifiez votre connexion, puis réessayez."}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      ) : contacts.length === 0 ? (
        <EmptyState
          bordered
          icon={<Users />}
          title={hasFilters ? "Aucun prospect ne correspond à ces critères" : "Aucun prospect pour le moment"}
          description={
            hasFilters
              ? "Élargissez la recherche ou effacez les filtres."
              : "Cette liste réunit les personnes à qui proposer vos offres. Ajoutez-en une ou importez un fichier CSV."
          }
          action={
            hasFilters ? (
              <Button variant="outline" onClick={clearFilters}>
                Effacer les filtres
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setNewContactOpen(true)}>
                Ajouter un prospect
              </Button>
            )
          }
          secondaryAction={
            hasFilters ? (
              <Button variant="ghost" onClick={() => setNewContactOpen(true)}>
                Ajouter un prospect
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setImportOpen(true)}>
                Importer un fichier CSV
              </Button>
            )
          }
        />
      ) : (
        <Table mobileCards scrollLabel="Liste des prospects">
          <TableCaption className="sr-only">Liste des prospects</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Prospect</TableHead>
              <TableHead>Entreprise et fonction</TableHead>
              <TableHead>Étape et score</TableHead>
              <TableHead>Origine / Où vu</TableHead>
              <TableHead>Prochaine relance</TableHead>
              <TableHead>Activité</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {contacts.map((c) => (
              <TableRow key={c.id}>
                <TableCell>
                  <div className="min-w-0 max-md:w-full md:min-w-44">
                    <Link href={`/crm/contacts/${c.id}`} className="inline-flex items-center rounded-sm font-semibold outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
                      {c.firstName} {c.lastName ?? ""}
                    </Link>
                    {c.email && <div className="type-caption break-all text-muted-foreground">{c.email}</div>}
                    {c.phone && <div className="type-caption text-muted-foreground">{c.phone}</div>}
                    {c.optOutAt && (
                      <Badge variant="urgent" className="mt-1">
                        Désinscrit
                      </Badge>
                    )}
                  </div>
                </TableCell>

                <TableCell label="Entreprise">
                  <div className="type-caption min-w-0 max-md:text-right md:min-w-36">
                    {c.company ? <div className="font-medium">{c.company}</div> : <span className="text-muted-foreground">—</span>}
                    {c.jobTitle && <div className="text-muted-foreground">{c.jobTitle}</div>}
                    {c.city && <div className="text-muted-foreground">{c.city}</div>}
                  </div>
                </TableCell>

                <TableCell label="Étape">
                  <div className="flex flex-wrap items-center gap-2 max-md:justify-end">
                    <StatusBadge status={c.status} />
                    {c.score && (
                      <Badge
                        variant={c.score.tier === "HOT" ? "urgent" : c.score.tier === "WARM" ? "warning" : "secondary"}
                        title={`Score prédictif d'engagement : ${c.score.score}/100`}
                      >
                        {c.score.score} pts
                      </Badge>
                    )}
                  </div>
                </TableCell>

                <TableCell label="Origine">
                  <div className="type-caption min-w-0 max-md:text-right">
                    <div className="font-medium">{SOURCE_LABEL[c.source]}</div>
                    {c.sourceDetail && <div className="line-clamp-2 text-muted-foreground">{c.sourceDetail}</div>}
                  </div>
                </TableCell>

                <TableCell label="Relance">
                  <div className="type-caption min-w-0 max-md:text-right">
                    {c.nextAction ? (
                      <>
                        <div className="font-medium">{c.nextAction}</div>
                        {c.nextActionAt && <div className="text-muted-foreground">{plannedDate(c.nextActionAt)}</div>}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </div>
                </TableCell>

                <TableCell label="Activité">
                  <div className="type-caption whitespace-nowrap max-md:text-right">
                    <div>
                      {c.eventCount} événement{c.eventCount > 1 ? "s" : ""}
                    </div>
                    <div className="text-muted-foreground">Mis à jour : {shortDate(c.updatedAt)}</div>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <ContactFormDialog open={newContactOpen} onOpenChange={setNewContactOpen} />
      <ImportContactsDialog open={importOpen} onOpenChange={setImportOpen} />
    </Page>
  );
}
