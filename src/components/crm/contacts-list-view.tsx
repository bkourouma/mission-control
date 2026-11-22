"use client";

import { Building, Calendar, FileUp, Filter, Mail, Phone, Plus, Search, Tag, Trash2, Users } from "lucide-react";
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
import { CONTACT_SOURCES, CONTACT_STATUSES, SOURCE_LABEL, STATUS_LABEL, type ContactSourceKey, type ContactStatusKey } from "@/lib/crm/core";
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
            <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="Rechercher un prospect"
              placeholder="Rechercher par nom, e-mail, entreprise, ville, où vous l'avez vu..."
              value={searchVal}
              onChange={(e) => setSearchVal(e.target.value)}
              className="pl-8"
            />
          </div>
          <Button type="submit" variant="secondary">
            Filtrer
          </Button>
        </form>

        <div className="flex flex-wrap gap-2 text-xs">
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
            onClick={() => updateParam("due", due ? null : "1")}
          >
            Relances dues
          </Button>

          {(q || status || source || tag || productId || due || archived) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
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

      {/* Liste des contacts */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        {isPending ? (
          <div className="p-4 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-14 w-full rounded-lg" />
            ))}
          </div>
        ) : !data?.contacts || data.contacts.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground space-y-3">
            <Users className="mx-auto size-8 text-muted-foreground/60" />
            <p>Aucun prospect ne correspond à ces critères.</p>
            <Button variant="outline" size="sm" onClick={() => setNewContactOpen(true)}>
              Ajouter un prospect
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground font-medium">
                  <th className="py-3 px-4">Prospect</th>
                  <th className="py-3 px-4">Entreprise & Fonction</th>
                  <th className="py-3 px-4">Score & Statut</th>
                  <th className="py-3 px-4">Origine / Où vu</th>
                  <th className="py-3 px-4">Prochaine action</th>
                  <th className="py-3 px-4 text-center">Événements</th>
                  <th className="py-3 px-4 text-right">Dernière maj</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data.contacts.map((c) => (
                  <tr key={c.id} className="hover:bg-muted/30 transition-colors">
                    <td className="py-3 px-4">
                      <Link href={`/crm/contacts/${c.id}`} className="font-semibold text-foreground hover:underline block">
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
        )}
      </div>

      <ContactFormDialog open={newContactOpen} onOpenChange={setNewContactOpen} />
      <ImportContactsDialog open={importOpen} onOpenChange={setImportOpen} />
    </Page>
  );
}
