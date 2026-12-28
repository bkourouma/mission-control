"use client";

import { Activity, ArrowRight, Calendar, Clock, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { compte } from "@/components/crm/crm-format";
import { ContactFormDialog } from "@/components/crm/contact-form";
import { EventFormDialog } from "@/components/crm/event-form";
import { EventStatusBadge } from "@/components/crm/event-ui";
import { CONTACT_STATUS_DOT, FunnelBar, Page, PageHeader, SectionTabs, Stat, plannedDate } from "@/components/crm/parts";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { CONTACT_STATUSES, STATUS_LABEL } from "@/lib/crm/core";
import { useCrmOverview } from "@/lib/crm-hooks";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

const headerLink = cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-primary pointer-coarse:min-h-11");

/** Lignes grises à la forme d'une liste, le temps du chargement. */
function ListSkeleton({ rows, label }: { rows: number; label: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

export function CrmOverviewView() {
  const { data, isPending, isError, isFetching, error, refetch } = useCrmOverview();
  const [newContactOpen, setNewContactOpen] = useState(false);
  const [newEventOpen, setNewEventOpen] = useState(false);

  const overdue = data?.followUps.some((f) => f.overdue) ?? false;
  const maxStage = Math.max(1, ...CONTACT_STATUSES.map((s) => data?.byStatus[s] ?? 0));

  return (
    <Page wide>
      <PageHeader
        title="CRM"
        description="Vos prospects, relances et événements en un coup d'œil."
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

      <SectionTabs label="Navigation CRM" />

      {isError && !data ? (
        <ErrorState
          title="Impossible de charger la vue d'ensemble"
          description={error instanceof Error ? error.message : "Vérifiez votre connexion, puis réessayez."}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      ) : (
        <>
          {isError && (
            <Alert variant="warning" action={<Button size="sm" variant="outline" onClick={() => void refetch()}>Réessayer</Button>}>
              La mise à jour a échoué : les chiffres affichés peuvent dater.
            </Alert>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1">
            <Stat loading={isPending} label="Total prospects" value={data?.totals.contacts} hint={`${data?.totals.newThisWeek ?? 0} cette semaine`} href="/crm/contacts" />
            <Stat loading={isPending} label="En cours de qualification" value={data?.totals.open} tone="warn" hint="Prospects encore en cours" />
            <Stat loading={isPending} label="Clients gagnés" value={data?.totals.won} tone="ok" href="/crm/contacts?status=WON" />
            <Stat loading={isPending} label="Relances à faire" value={data?.followUps.length} tone={overdue ? "bad" : undefined} hint={overdue ? "En retard" : "À jour"} href="/crm/contacts?due=1" />
            <Stat loading={isPending} label="Désinscrits" value={data?.totals.optedOut} hint="Ne reçoivent plus de messages d'événement" />
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Entonnoir des prospects</h2>
              </CardTitle>
              <CardAction>
                <Link href="/crm/contacts" className={headerLink}>
                  Voir tous les prospects <ArrowRight aria-hidden />
                </Link>
              </CardAction>
            </CardHeader>
            <CardContent>
              {isPending ? (
                <ListSkeleton rows={7} label="Chargement de l'entonnoir" />
              ) : (
                <ol className="space-y-0.5">
                  {CONTACT_STATUSES.map((st) => {
                    const count = data?.byStatus[st] ?? 0;
                    return (
                      <li key={st} className={cn(st === "LOST" && "mt-2 border-t border-border pt-2")}>
                        <Link
                          href={`/crm/contacts?status=${st}`}
                          aria-label={`${STATUS_LABEL[st]} : ${compte(count, "prospect")}`}
                          className="grid min-h-9 grid-cols-[7.5rem_1fr_2.5rem] items-center gap-3 rounded-lg px-2 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11"
                        >
                          <span className="flex items-center gap-2">
                            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", CONTACT_STATUS_DOT[st])} />
                            {STATUS_LABEL[st]}
                          </span>
                          <span aria-hidden className="h-2 overflow-hidden rounded-full bg-muted">
                            {count > 0 && <span className={cn("block h-full rounded-full", CONTACT_STATUS_DOT[st])} style={{ width: `${(count / maxStage) * 100}%` }} />}
                          </span>
                          <span className="text-right font-semibold tabular-nums">{count}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 className="flex items-center gap-2">
                    <Clock aria-hidden className="size-4 text-warning" /> Prochaines relances
                  </h2>
                </CardTitle>
                <CardAction>
                  <Link href="/crm/contacts?due=1" className={headerLink}>
                    Toutes les relances
                  </Link>
                </CardAction>
              </CardHeader>
              <CardContent>
                {isPending ? (
                  <ListSkeleton rows={3} label="Chargement des relances" />
                ) : !data?.followUps.length ? (
                  <EmptyState
                    className="py-6"
                    title="Aucune relance en attente"
                    description="Programmez une prochaine relance sur la fiche d'un prospect : elle apparaîtra ici."
                    action={
                      <Link href="/crm/contacts" className={buttonVariants({ variant: "outline" })}>
                        Voir les prospects
                      </Link>
                    }
                  />
                ) : (
                  <ul className="divide-y divide-border">
                    {data.followUps.map((fu) => (
                      <li key={fu.id}>
                        <Link href={`/crm/contacts/${fu.id}`} className="-mx-2 flex min-h-11 items-start justify-between gap-3 rounded-lg px-2 py-2.5 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50">
                          <span className="min-w-0 break-words">
                            <span className="font-medium">{fu.name}</span>
                            {fu.company && <span className="type-caption ml-2 text-muted-foreground">{fu.company}</span>}
                            <span className="type-caption block text-muted-foreground">{fu.nextAction || "Relance planifiée"}</span>
                          </span>
                          {fu.overdue ? (
                            <Badge variant="urgent">En retard : {plannedDate(fu.nextActionAt)}</Badge>
                          ) : (
                            <span className="type-caption shrink-0 text-muted-foreground">{plannedDate(fu.nextActionAt)}</span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 className="flex items-center gap-2">
                    <Calendar aria-hidden className="size-4 text-muted-foreground" /> Prochains événements
                  </h2>
                </CardTitle>
                <CardAction>
                  <Link href="/events" className={headerLink}>
                    Gérer les événements
                  </Link>
                </CardAction>
              </CardHeader>
              <CardContent>
                {isPending ? (
                  <ListSkeleton rows={3} label="Chargement des événements" />
                ) : !data?.upcomingEvents.length ? (
                  <EmptyState
                    className="py-6"
                    title="Aucun événement planifié"
                    description="Créez un événement pour inviter vos prospects à une présentation."
                    action={
                      <Button variant="outline" onClick={() => setNewEventOpen(true)}>
                        Créer un événement
                      </Button>
                    }
                  />
                ) : (
                  <ul className="divide-y divide-border">
                    {data.upcomingEvents.map((ev) => (
                      <li key={ev.id}>
                        <Link href={`/events/${ev.id}`} className="-mx-2 block space-y-2 rounded-lg px-2 py-3 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50">
                          <span className="flex items-start justify-between gap-2">
                            <span className="min-w-0 break-words">
                              <span className="block font-semibold">{ev.title}</span>
                              <span className="type-caption block text-muted-foreground">
                                {ev.venueName} {ev.city ? `· ${ev.city}` : ""} · Produit : <span className="text-foreground">{ev.productName}</span>
                              </span>
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-1">
                              <Badge variant="secondary">{plannedDate(ev.startsAt)}</Badge>
                              {ev.status !== "OPEN" && <EventStatusBadge status={ev.status} />}
                            </span>
                          </span>
                          <span className="type-caption flex justify-between gap-2 text-muted-foreground">
                            <span>{compte(ev.counts.accepted, "confirmé")} / {compte(ev.counts.total, "invité")}</span>
                            {ev.capacity && <span>Capacité : {ev.capacity}</span>}
                          </span>
                          <FunnelBar counts={ev.counts} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>
                <h2 className="flex items-center gap-2">
                  <Activity aria-hidden className="size-4 text-muted-foreground" /> Journal d&apos;activité
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isPending ? (
                <ListSkeleton rows={4} label="Chargement du journal" />
              ) : !data?.recentActivity.length ? (
                <EmptyState className="py-6" title="Aucune activité enregistrée" description="Les notes, appels et changements d'étape de vos prospects s'afficheront ici." />
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {data.recentActivity.map((act) => (
                    <li key={act.id} className="grid grid-cols-[1fr_auto] gap-x-3 py-2.5 md:grid-cols-[14rem_1fr_auto] md:items-baseline">
                      <Link href={`/crm/contacts/${act.contactId}`} className="min-w-0 truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-1">
                        {act.contactName}
                      </Link>
                      <span className="order-3 col-span-2 line-clamp-2 break-words text-muted-foreground md:order-none md:col-span-1">{act.summary}</span>
                      <span className="type-caption text-muted-foreground">{ago(act.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <ContactFormDialog open={newContactOpen} onOpenChange={setNewContactOpen} />
      <EventFormDialog open={newEventOpen} onOpenChange={setNewEventOpen} />
    </Page>
  );
}
