"use client";

import { Activity, ArrowRight, Calendar, Clock, Plus, UsersRound } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ContactFormDialog } from "@/components/crm/contact-form";
import { EventFormDialog } from "@/components/crm/event-form";
import { FunnelBar, Page, PageHeader, SectionTabs, Stat, CONTACT_STATUS_DOT } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { STATUS_LABEL, type ContactStatusKey } from "@/lib/crm/core";
import { useCrmOverview } from "@/lib/crm-hooks";
import { ago, shortDate } from "@/lib/format";

export function CrmOverviewView() {
  const { data, isPending, isError, error, refetch } = useCrmOverview();
  const [newContactOpen, setNewContactOpen] = useState(false);
  const [newEventOpen, setNewEventOpen] = useState(false);

  const tabs = [
    { href: "/crm", label: "Vue d'ensemble", exact: true },
    { href: "/crm/demandes", label: "Demandes des sites" },
    { href: "/crm/contacts", label: "Prospects" },
    { href: "/crm/products", label: "Produits & Services" },
    { href: "/events", label: "Événements" },
    { href: "/events/campaigns", label: "Campagnes" },
  ];

  return (
    <Page wide>
      <PageHeader
        icon={<UsersRound className="size-6 text-primary" />}
        title="CRM & Gestion des Événements"
        subtitle="Suivi de vos prospects, qualification, événements dans les hôtels et campagnes de présentation."
        actions={
          <>
            <Button variant="outline" onClick={() => setNewContactOpen(true)}>
              <Plus data-icon="inline-start" /> Nouveau prospect
            </Button>
            <Button onClick={() => setNewEventOpen(true)}>
              <Calendar data-icon="inline-start" /> Nouvel événement
            </Button>
          </>
        }
      />

      <SectionTabs items={tabs} label="Navigation CRM" />

      {isError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-urgent/10 p-3 text-sm text-urgent">
          <span>{error instanceof Error ? error.message : "Le tableau de bord CRM n'a pas pu être chargé."}</span>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            Réessayer
          </Button>
        </div>
      )}
      {isPending && (
        <p role="status" className="sr-only">
          Chargement du tableau de bord…
        </p>
      )}

      {/* Statistiques principales */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Total prospects" value={data?.totals.contacts ?? 0} hint={`${data?.totals.newThisWeek ?? 0} cette semaine`} />
        <Stat label="En cours de qualification" value={data?.totals.open ?? 0} tone="warn" hint="Dans le pipeline actif" />
        <Stat label="Clients gagnés" value={data?.totals.won ?? 0} tone="ok" />
        <Stat label="Relances à faire" value={data?.followUps.length ?? 0} tone={data?.followUps.some((f) => f.overdue) ? "bad" : undefined} hint={data?.followUps.some((f) => f.overdue) ? "En retard" : "À jour"} />
        <Stat label="Désinscrits (opt-out)" value={data?.totals.optedOut ?? 0} hint="Ne reçoivent plus d'invitations" />
      </div>

      {/* Pipeline CRM */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">Entonnoir des prospects</h2>
          <Link href="/crm/contacts" className="flex items-center gap-1 text-xs text-primary hover:underline pointer-coarse:py-2">
            Voir tous les prospects <ArrowRight className="size-3" />
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {(["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"] as ContactStatusKey[]).map((st) => {
            const count = data?.byStatus[st] ?? 0;
            return (
              <Link
                key={st}
                href={`/crm/contacts?status=${st}`}
                aria-label={`${STATUS_LABEL[st]} : ${count} prospect${count > 1 ? "s" : ""}`}
                className="rounded-lg border border-border/60 bg-muted/20 p-2.5 outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={`size-2 rounded-full ${CONTACT_STATUS_DOT[st]}`} />
                  <span>{STATUS_LABEL[st]}</span>
                </div>
                <p className="mt-1 text-xl font-bold tabular-nums">{count}</p>
              </Link>
            );
          })}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Relances urgentes */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <Clock className="size-4 text-high" /> Prochaines relances
            </h2>
            <Link href="/crm/contacts?due=1" className="text-xs text-primary hover:underline pointer-coarse:py-2">
              Toutes les relances
            </Link>
          </div>

          {(!data?.followUps || data.followUps.length === 0) && (
            <p className="text-xs text-muted-foreground py-4 text-center">Aucune relance en attente.</p>
          )}

          <ul className="divide-y divide-border/50 text-sm">
            {data?.followUps.map((fu) => (
              <li key={fu.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/crm/contacts/${fu.id}`} className="font-medium text-foreground hover:underline pointer-coarse:inline-block pointer-coarse:py-1">
                    {fu.name}
                  </Link>
                  {fu.company && <span className="text-xs text-muted-foreground ml-2">({fu.company})</span>}
                  <p className="text-xs text-muted-foreground mt-0.5">{fu.nextAction || "Relance planifiée"}</p>
                </div>
                <div className="shrink-0 text-right">
                  <span className={`text-xs font-semibold ${fu.overdue ? "text-urgent" : "text-muted-foreground"}`}>
                    {fu.overdue && <span className="sr-only">En retard : </span>}
                    {shortDate(fu.nextActionAt)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Prochains événements */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <Calendar className="size-4 text-primary" /> Prochains événements
            </h2>
            <Link href="/events" className="text-xs text-primary hover:underline pointer-coarse:py-2">
              Gérer les événements
            </Link>
          </div>

          {(!data?.upcomingEvents || data.upcomingEvents.length === 0) && (
            <div className="text-center py-6 text-xs text-muted-foreground space-y-2">
              <p>Aucun événement planifié pour le moment.</p>
              <Button size="sm" variant="outline" onClick={() => setNewEventOpen(true)}>
                Créer un événement
              </Button>
            </div>
          )}

          <div className="space-y-3">
            {data?.upcomingEvents.map((ev) => (
              <Link
                key={ev.id}
                href={`/events/${ev.id}`}
                className="block rounded-lg border border-border/70 p-3 outline-none transition-colors hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-sm font-semibold">{ev.title}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {ev.venueName} {ev.city ? `· ${ev.city}` : ""} · Produit : <span className="text-foreground">{ev.productName}</span>
                    </p>
                  </div>
                  <span className="text-xs font-medium bg-primary/10 text-primary px-2 py-0.5 rounded-full whitespace-nowrap">
                    {shortDate(ev.startsAt)}
                  </span>
                </div>

                <div className="mt-2.5 space-y-1">
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>{ev.counts.accepted} confirmés / {ev.counts.total} invités</span>
                    {ev.capacity && <span>Capacité : {ev.capacity}</span>}
                  </div>
                  <FunnelBar counts={ev.counts} />
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Activité récente */}
      <div className="rounded-xl border border-border bg-card p-4 space-y-3">
        <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
          <Activity className="size-4 text-primary" /> Journal d&apos;activité
        </h2>
        {(!data?.recentActivity || data.recentActivity.length === 0) && (
          <p className="text-xs text-muted-foreground py-4 text-center">Aucune activité enregistrée.</p>
        )}
        <ul className="divide-y divide-border/50 text-xs">
          {data?.recentActivity.map((act) => (
            <li key={act.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 font-semibold text-foreground">{act.contactName}</span>
                <span className="text-muted-foreground">·</span>
                <span className="truncate" title={act.summary}>{act.summary}</span>
              </div>
              <span className="shrink-0 text-muted-foreground">{ago(act.createdAt)}</span>
            </li>
          ))}
        </ul>
      </div>

      <ContactFormDialog open={newContactOpen} onOpenChange={setNewContactOpen} />
      <EventFormDialog open={newEventOpen} onOpenChange={setNewEventOpen} />
    </Page>
  );
}
