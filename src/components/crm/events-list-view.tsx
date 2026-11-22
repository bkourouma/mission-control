"use client";

import { Calendar, CheckCircle2, ChevronRight, FileDown, Layers, Mail, MapPin, Plus, Send, Users } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { EventFormDialog } from "@/components/crm/event-form";
import { FunnelBar, Page, PageHeader, SectionTabs } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { EVENT_STATUS_LABEL, type EventStatusKey } from "@/lib/crm/core";
import { useCampaigns, useEvents, useProducts } from "@/lib/crm-hooks";
import { shortDate } from "@/lib/format";

export function EventsListView() {
  const [when, setWhen] = useState<"upcoming" | "past" | "all">("all");
  // « Voir les événements » d'une campagne arrive avec ?campaignId=… : le filtre doit en tenir compte.
  const searchParams = useSearchParams();
  const [requestedCampaignId, setCampaignId] = useState(searchParams.get("campaignId") ?? "");
  const campaigns = useCampaigns();
  // Identifiant absent des campagnes chargées (campagne supprimée, lien périmé) : le filtre retombe sur « Toutes les
  // campagnes » au lieu de vider la liste derrière un sélecteur qui afficherait le contraire.
  const unknownCampaign = isUnknownCampaign(requestedCampaignId, campaigns.data?.campaigns);
  const campaignId = unknownCampaign ? "" : requestedCampaignId;
  const { data, isPending } = useEvents(when, campaignId || undefined);
  const [formOpen, setFormOpen] = useState(false);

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
        icon={<Calendar className="size-6 text-primary" />}
        title="Événements & Présentations"
        subtitle="Organise tes événements dans les hôtels, gère le ciblage de prospects, l'envoi des invitations et le pointage le jour J."
        actions={
          <Button onClick={() => setFormOpen(true)}>
            <Plus data-icon="inline-start" /> Nouvel événement
          </Button>
        }
      />

      <SectionTabs items={tabs} label="Navigation Événements" />

      {/* Filtres */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect aria-label="Période" value={when} onChange={(e) => setWhen(e.target.value as "upcoming" | "past" | "all")} className="w-auto">
            <option value="all">Tous les événements</option>
            <option value="upcoming">À venir uniquement</option>
            <option value="past">Passés uniquement</option>
          </NativeSelect>

          <NativeSelect aria-label="Campagne" value={campaignId} onChange={(e) => setCampaignId(e.target.value)} className="w-auto">
            <option value="">Toutes les campagnes</option>
            {(campaigns.data?.campaigns ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </div>

        <span className="text-muted-foreground" role="status" aria-live="polite">{data?.events.length ?? 0} événement(s)</span>
      </div>

      {unknownCampaign && (
        <p role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          La campagne demandée est introuvable (elle a peut-être été supprimée) : tous les événements sont affichés.
        </p>
      )}

      {/* Liste des événements */}
      <div className="space-y-3">
        {isPending ? (
          [1, 2, 3].map((i) => <Skeleton key={i} className="h-32 w-full rounded-xl" />)
        ) : !data?.events || data.events.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground space-y-3 rounded-xl border border-border bg-card">
            <Calendar className="mx-auto size-8 text-muted-foreground/60" />
            <p>{when === "all" && !campaignId ? "Aucun événement pour l'instant." : "Aucun événement ne correspond à ces filtres. Essayez « Tous les événements »."}</p>
            <Button variant="outline" size="sm" onClick={() => setFormOpen(true)}>
              Créer un événement
            </Button>
          </div>
        ) : (
          data.events.map((ev) => (
            <Link
              key={ev.id}
              href={`/events/${ev.id}`}
              className="block rounded-xl border border-border bg-card p-4 hover:border-primary/50 transition-colors space-y-3 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-primary">
                      {ev.productName}
                    </span>
                    {ev.campaignName && (
                      <span className="text-xs text-muted-foreground">· Campagne : {ev.campaignName}</span>
                    )}
                  </div>
                  <h3 className="text-base font-semibold text-foreground mt-0.5">{ev.title}</h3>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground mt-1">
                    <span className="flex items-center gap-1">
                      <MapPin className="size-3.5 text-muted-foreground" />
                      {ev.venueName} {ev.city ? `(${ev.city})` : ""}
                    </span>
                    <span>·</span>
                    <span className="font-medium text-foreground">{shortDate(ev.startsAt)}</span>
                    {ev.targetNote && (
                      <>
                        <span>·</span>
                        <span className="italic">Cible : {ev.targetNote}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                    {EVENT_STATUS_LABEL[ev.status]}
                  </span>
                  <ChevronRight className="size-4 text-muted-foreground" />
                </div>
              </div>

              {/* Barre de stats et funnel */}
              <div className="space-y-1.5 pt-2 border-t border-border/50">
                <div className="flex flex-wrap justify-between text-xs text-muted-foreground">
                  <div className="flex gap-4">
                    <span>
                      <strong className="text-foreground">{ev.counts.total}</strong> invités
                    </span>
                    <span>
                      <strong className="text-ok">{ev.counts.accepted}</strong> confirmés
                    </span>
                    <span>
                      <strong className="text-primary">{ev.counts.attended}</strong> présents
                    </span>
                    {ev.capacity && (
                      <span>
                        Capacité : <strong className="text-foreground">{ev.capacity}</strong>
                      </span>
                    )}
                  </div>
                  <div className="text-xs">
                    Taux d&apos;acceptation : <strong className="text-foreground">{Math.round(ev.counts.acceptanceRate * 100)} %</strong>
                  </div>
                </div>

                <FunnelBar counts={ev.counts} />
              </div>
            </Link>
          ))
        )}
      </div>

      <EventFormDialog open={formOpen} onOpenChange={setFormOpen} />
    </Page>
  );
}

/** Plafond de `listCampaigns` : au-delà, une campagne absente de la liste peut simplement ne pas avoir été chargée. */
const CAMPAIGNS_LIST_LIMIT = 200;

/**
 * Vrai quand le filtre demandé (adresse ?campaignId=…) ne désigne aucune campagne chargée. Faux tant que la liste n'est
 * pas arrivée, quand aucun filtre n'est demandé, ou quand la liste est tronquée (on ne peut pas conclure).
 */
export function isUnknownCampaign(campaignId: string, campaigns: ReadonlyArray<{ id: string }> | undefined): boolean {
  if (!campaignId || !campaigns || campaigns.length >= CAMPAIGNS_LIST_LIMIT) return false;
  return !campaigns.some((c) => c.id === campaignId);
}
