"use client";

import { Building, FileUp, Mail, Phone, Plus, Search, Users } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ContactFormDialog } from "@/components/crm/contact-form";
import { ImportContactsDialog } from "@/components/crm/import-contacts-dialog";
import { Page, PageHeader, SectionTabs, StatusBadge } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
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

  const { data, isPending } = useContacts({ q, status, source, tag, productId, due, archived });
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

  const tabs = [
    { href: "/crm", label: "Vue d'ensemble", exact: true },
    { href: "/crm/contacts", label: "Prospects" },
    { href: "/crm/products", label: "Produits & Services" },
    { href: "/events", label: "Événements" },
    { href: "/events/campaigns", label: "Campagnes" },
  ];

  return (
    <Page wide>
      <PageHeader
        icon={<Users className="size-6 text-primary" />}
        title="Prospects & Contacts"
        subtitle="Gère ta base de prospects, qualifie leurs besoins et retrouve l'historique complet de leurs participations aux événements."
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

      <SectionTabs items={tabs} label="Navigation CRM" />

      {/* Barre de filtres */}
      <div className="space-y-3 rounded-xl border border-border bg-card p-3">
        <form onSubmit={handleSearchSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground pointer-coarse:top-3.5" />
            <Input
              type="search"
              aria-label="Rechercher un prospect"
              placeholder="Rechercher par nom, e-mail, entreprise, ville, où vous l'avez vu..."
              value={searchVal}
              onChange={(e) => setSearchVal(e.target.value)}
              className="pl-8 pointer-coarse:h-10"
            />
          </div>
          <Button type="submit" variant="secondary" className="pointer-coarse:h-10">
            Rechercher
          </Button>
        </form>

        <div className="flex flex-wrap gap-2 text-xs" role="group" aria-label="Filtres">
          <NativeSelect
            aria-label="Filtrer par statut"
            value={status}
            onChange={(e) => updateParam("status", e.target.value || null)}
            className="w-auto min-w-32"
          >
            <option value="">Tous les statuts</option>
            {CONTACT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]} ({data?.byStatus[s] ?? 0})
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="Filtrer par source"
            value={source}
            onChange={(e) => updateParam("source", e.target.value || null)}
            className="w-auto min-w-32"
          >
            <option value="">Toutes les sources</option>
            {CONTACT_SOURCES.map((src) => (
              <option key={src} value={src}>
                {SOURCE_LABEL[src]}
              </option>
            ))}
          </NativeSelect>

          <NativeSelect
            aria-label="Filtrer par produit d'intérêt"
            value={productId}
            onChange={(e) => updateParam("productId", e.target.value || null)}
            className="w-auto min-w-36"
          >
            <option value="">Tous les produits d&apos;intérêt</option>
            {(products.data?.products ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                Intérêt : {p.name}
              </option>
            ))}
          </NativeSelect>

          {data?.tags && data.tags.length > 0 && (
            <NativeSelect
              aria-label="Filtrer par étiquette"
              value={tag}
              onChange={(e) => updateParam("tag", e.target.value || null)}
              className="w-auto min-w-28"
            >
              <option value="">Toutes les étiquettes</option>
              {data.tags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </NativeSelect>
          )}

          <Button
            type="button"
            size="sm"
            variant={due ? "default" : "outline"}
            aria-pressed={due}
            className="pointer-coarse:h-10"
            onClick={() => updateParam("due", due ? null : "1")}
          >
            Relances dues
          </Button>

          {hasFilters && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="pointer-coarse:h-10"
              onClick={() => {
                setSearchVal("");
                router.replace("/crm/contacts");
              }}
            >
              Réinitialiser
            </Button>
          )}
        </div>
      </div>

      {!isPending && data?.contacts && (
        <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
          {data.contacts.length} prospect{data.contacts.length > 1 ? "s" : ""}
          {hasFilters ? " correspondant aux filtres" : ""}
        </p>
      )}

      {/* Liste des contacts */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        {isPending ? (
          <div className="p-4 space-y-3" role="status" aria-busy="true" aria-label="Chargement des prospects">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-lg" />
            ))}
          </div>
        ) : !data?.contacts || data.contacts.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground space-y-3">
            <Users className="mx-auto size-8 text-muted-foreground/60" />
            <p>{hasFilters ? "Aucun prospect ne correspond à ces critères." : "Aucun prospect pour le moment. Ajoutez-en un ou importez un fichier CSV."}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {hasFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchVal("");
                    router.replace("/crm/contacts");
                  }}
                >
                  Réinitialiser les filtres
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setNewContactOpen(true)}>
                Ajouter un prospect
              </Button>
            </div>
          </div>
        ) : (
          <>
          <ul className="divide-y divide-border/60 md:hidden">
            {data.contacts.map((c) => (
              <li key={c.id} className="p-3">
                <Link href={`/crm/contacts/${c.id}`} className="block min-h-10 font-semibold text-foreground hover:underline">
                  {c.firstName} {c.lastName ?? ""}
                </Link>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <StatusBadge status={c.status} />
                  {c.score && (
                    <span className="text-[11px] font-bold tabular-nums text-muted-foreground">{c.score.score} pts</span>
                  )}
                  {c.optOutAt && <span className="text-xs font-medium text-urgent">Désinscrit</span>}
                </div>
                <div className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                  {c.company && (
                    <div>
                      <span className="font-medium text-foreground">{c.company}</span>
                      {c.jobTitle ? ` · ${c.jobTitle}` : ""}
                    </div>
                  )}
                  {c.email && <div className="break-all">{c.email}</div>}
                  {c.phone && <div>{c.phone}</div>}
                  <div>
                    {SOURCE_LABEL[c.source]}
                    {c.sourceDetail ? ` · ${c.sourceDetail}` : ""}
                  </div>
                  {c.nextAction && (
                    <div>
                      Relance : {c.nextAction}
                      {c.nextActionAt ? ` (${shortDate(c.nextActionAt)})` : ""}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm border-collapse">
              <caption className="sr-only">Liste des prospects</caption>
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground font-medium">
                  <th scope="col" className="py-3 px-4">Prospect</th>
                  <th scope="col" className="py-3 px-4">Entreprise & Fonction</th>
                  <th scope="col" className="py-3 px-4">Score & Statut</th>
                  <th scope="col" className="py-3 px-4">Origine / Où vu</th>
                  <th scope="col" className="py-3 px-4">Prochaine action</th>
                  <th scope="col" className="py-3 px-4 text-center">Événements</th>
                  <th scope="col" className="py-3 px-4 text-right">Dernière maj</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.contacts.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/30 transition-colors">
                    <td className="py-3 px-4">
                      <Link href={`/crm/contacts/${c.id}`} className="font-semibold text-foreground hover:underline block focus-visible:outline-2 focus-visible:outline-ring rounded-sm">
                        {c.firstName} {c.lastName ?? ""}
                      </Link>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-muted-foreground">
                        {c.email && (
                          <span className="flex items-center gap-1">
                            <Mail className="size-3" /> {c.email}
                          </span>
                        )}
                        {c.phone && (
                          <span className="flex items-center gap-1">
                            <Phone className="size-3" /> {c.phone}
                          </span>
                        )}
                        {c.optOutAt && <span className="text-urgent font-medium">Désinscrit</span>}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-xs">
                      {c.company ? (
                        <div className="font-medium text-foreground flex items-center gap-1">
                          <Building className="size-3 text-muted-foreground" /> {c.company}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                      {c.jobTitle && <div className="text-muted-foreground">{c.jobTitle}</div>}
                      {c.city && <div className="text-muted-foreground/80">{c.city}</div>}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <StatusBadge status={c.status} />
                        {c.score && (
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-bold tabular-nums ${
                              c.score.tier === "HOT"
                                ? "bg-urgent/15 text-urgent"
                                : c.score.tier === "WARM"
                                ? "bg-high/15 text-high"
                                : "bg-muted text-muted-foreground"
                            }`}
                            title={`Score prédictif d'engagement : ${c.score.score}/100`}
                          >
                            {c.score.score} pts
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-xs">
                      <div className="font-medium">{SOURCE_LABEL[c.source]}</div>
                      {c.sourceDetail && <div className="text-muted-foreground line-clamp-1">{c.sourceDetail}</div>}
                    </td>

                    <td className="py-3 px-4 text-xs">
                      {c.nextAction ? (
                        <div>
                          <div className="font-medium text-foreground">{c.nextAction}</div>
                          {c.nextActionAt && (
                            <div className="text-muted-foreground">{shortDate(c.nextActionAt)}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-center">
                      {c.eventCount > 0 ? (
                        <span className="inline-flex items-center justify-center size-6 rounded-full bg-primary/10 text-primary font-bold text-xs">
                          {c.eventCount}
                        </span>
                      ) : (
                        <span className="text-muted-foreground text-xs">0</span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right text-xs text-muted-foreground">
                      {shortDate(c.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      <ContactFormDialog open={newContactOpen} onOpenChange={setNewContactOpen} />
      <ImportContactsDialog open={importOpen} onOpenChange={setImportOpen} />
    </Page>
  );
}
