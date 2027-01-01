"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet } from "@/components/use-element-actions";
import { CalendarDays, Download, Ellipsis, MapPin, Package, Pencil, Send, Target, Trash2, UserCheck, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { compte } from "@/components/crm/crm-format";
import { AddGuestsDialog } from "@/components/crm/event-add-guests-dialog";
import { EventFormDialog } from "@/components/crm/event-form";
import { EventGuestList } from "@/components/crm/event-guest-list";
import { EventStatusBadge } from "@/components/crm/event-ui";
import { FunnelBar, Page, PageHeader, Stat, pct } from "@/components/crm/parts";
import { SendDialog } from "@/components/crm/send-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api-client";
import { useEventDetail, useInvalidateCrm } from "@/lib/crm-hooks";
import { fullDate } from "@/lib/format";

export function EventDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data, isPending, error, isFetching, refetch } = useEventDetail(id);
  const invalidate = useInvalidateCrm();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const key = `event:${id}`;
  const deleting = useElementBusy(key);
  useElementSheet(key, () => router.push("/events"));

  if (isPending) {
    return (
      <Page wide>
        <div className="space-y-4" role="status" aria-label="Chargement de l'événement">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-20 w-full max-w-2xl" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </Page>
    );
  }

  if (!data?.event) {
    const gone = !error || (error instanceof ApiError && error.status === 404);
    const back = (
      <Link href="/events" className={buttonVariants({ variant: "outline" })}>
        Retour aux événements
      </Link>
    );
    if (gone) {
      return (
        <Page wide>
          <h1 className="sr-only">Événement introuvable</h1>
          <EmptyState bordered icon={<CalendarDays />} title="Événement introuvable" description="Il a peut-être été supprimé, ou le lien est incomplet." action={back} />
        </Page>
      );
    }
    return (
      <Page wide>
        <ErrorState title="Impossible de charger cet événement" onRetry={() => void refetch()} retrying={isFetching} action={back} />
      </Page>
    );
  }

  const { event, guests } = data;

  const closeEvent = async () => {
    const res = await api<{ noShow: number }>(`/api/events/${event.id}/close`, { method: "POST" });
    toast.success(`Événement clôturé. ${compte(res.noShow, "confirmé non pointé marqué absent", "confirmés non pointés marqués absents")}.`);
    invalidate();
  };

  const deleteEvent = async () => {
    await elementActions.run(key, () => api(`/api/events/${event.id}`, { method: "DELETE" }));
    toast.success("Événement supprimé");
    elementActions.leave(key); // pas de redirection si l'utilisateur est déjà parti
    invalidate();
  };

  const exportCsv = () => {
    const a = document.createElement("a");
    a.href = `/api/events/${event.id}/export`;
    a.download = "";
    a.click();
  };

  // Sans invité, la première chose à faire est d'en ajouter ; ensuite, leur écrire.
  const empty = guests.length === 0;

  return (
    <Page wide>
      <PageHeader
        breadcrumbs={[{ label: "Événements", href: "/events" }, { label: "Détail" }]}
        title={event.title}
        description={
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-foreground">
              <EventStatusBadge status={event.status} />
              <Meta icon={CalendarDays}>{fullDate(event.startsAt)}</Meta>
              <Meta icon={MapPin}>
                {event.venueName} {event.city ? `(${event.city})` : ""}
              </Meta>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <Meta icon={Package}>{event.productName}</Meta>
              {event.campaignName && <Meta icon={Target}>Campagne : {event.campaignName}</Meta>}
            </div>
          </div>
        }
        actions={
          <>
            <Button variant={empty ? "default" : "outline"} onClick={() => setAddOpen(true)}>
              <UserPlus data-icon="inline-start" /> Ajouter des invités
            </Button>
            <Button variant={empty ? "outline" : "default"} onClick={() => setSendOpen(true)}>
              <Send data-icon="inline-start" /> Envoyer invitations / messages
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="Plus d'actions sur l'événement" />}>
                <Ellipsis />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem onClick={() => setEditOpen(true)}>
                  <Pencil /> Modifier
                </DropdownMenuItem>
                <DropdownMenuItem onClick={exportCsv}>
                  <Download /> Exporter CSV
                </DropdownMenuItem>
                {event.status !== "DONE" && (
                  <DropdownMenuItem onClick={() => setCloseOpen(true)}>
                    <UserCheck /> Clôturer l&apos;événement
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                  <Trash2 /> Supprimer l&apos;événement
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5 [&>*:last-child]:col-span-2 lg:[&>*:last-child]:col-span-1">
        <Stat label="Total sur la liste" value={event.counts.total} />
        <Stat label="Invitations envoyées" value={event.invitationsSent} />
        <Stat
          label="Confirmés"
          value={event.counts.accepted}
          hint={event.counts.headcount > event.counts.accepted ? `${compte(event.counts.headcount, "personne")} avec accompagnants` : undefined}
          tone="ok"
        />
        <Stat
          label="Présents le jour J"
          value={event.counts.attended}
          hint={event.counts.present > event.counts.attended ? `${compte(event.counts.present, "personne réelle", "personnes réelles")}` : undefined}
          tone="ok"
        />
        <Stat
          label="Capacité restante"
          value={event.capacity ? Math.max(0, event.capacity - event.counts.headcount) : "Illimitée"}
          hint={event.capacity ? `Sur ${compte(event.capacity, "place")}` : undefined}
        />
      </div>

      <Card size="sm">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="type-card-title">Progression des réponses</h2>
            <p className="type-caption text-muted-foreground">Taux d&apos;acceptation : {pct(event.counts.acceptanceRate)}</p>
          </div>
          <FunnelBar counts={event.counts} legend />
        </CardContent>
      </Card>

      <EventGuestList eventId={event.id} guests={guests} onAdd={() => setAddOpen(true)} />

      <EventFormDialog open={editOpen} onOpenChange={setEditOpen} event={event} />
      <SendDialog open={sendOpen} onOpenChange={setSendOpen} event={event} guests={guests} />
      <AddGuestsDialog open={addOpen} onOpenChange={setAddOpen} eventId={event.id} />

      <ConfirmDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title="Clôturer cet événement ?"
        description="L'événement passera en « Terminé ». Les invités confirmés qui n'ont pas été pointés présents seront automatiquement marqués comme absents."
        confirmLabel="Clôturer définitivement"
        onConfirm={closeEvent}
        errorMessage={failureMessage("La clôture de l'événement a échoué.")}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Supprimer cet événement ?"
        description="L'événement et toute sa liste d'invités seront effacés. Les prospects restent dans votre CRM."
        confirmLabel="Supprimer l'événement"
        destructive
        onConfirm={deleteEvent}
        errorMessage={failureMessage("La suppression de l'événement a échoué.")}
        confirmDisabled={deleting}
      >
        {deleting && (
          <p role="status" className="type-caption text-muted-foreground">
            La suppression de cet événement est en cours.
          </p>
        )}
      </ConfirmDialog>
    </Page>
  );
}

function Meta({ icon: Icon, children }: { icon: typeof MapPin; children: React.ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}
