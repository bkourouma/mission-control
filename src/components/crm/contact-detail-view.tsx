"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet } from "@/components/use-element-actions";
import { Activity, Building, Calendar, Clock, Ellipsis, Flame, Mail, Pencil, Phone, Plus, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { compte } from "@/components/crm/crm-format";
import { ContactFormDialog } from "@/components/crm/contact-form";
import { Field, GuestBadge, Page, PageHeader, StatusBadge, plannedDate } from "@/components/crm/parts";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api-client";
import {
  ACTIVITY_LABEL,
  MANUAL_ACTIVITY_KINDS,
  SOURCE_LABEL,
  type ActivityKindKey,
} from "@/lib/crm/core";
import { useContactDetail, useInvalidateCrm, useProducts } from "@/lib/crm-hooks";
import { ago, shortDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export function ContactDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data, isPending, isFetching, error, refetch } = useContactDetail(id);
  const products = useProducts();
  const invalidate = useInvalidateCrm();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [optOutOpen, setOptOutOpen] = useState(false);
  // Action figée à l'ouverture de la boîte : un rechargement des données ne la fait jamais basculer vers l'inverse.
  const [optOutNext, setOptOutNext] = useState(true);
  const [activityOpen, setActivityOpen] = useState(false);
  const [actKind, setActKind] = useState<ActivityKindKey>("NOTE");
  const [actSummary, setActSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const key = `contact:${id}`;
  const deleting = useElementBusy(key);
  useElementSheet(key, () => router.push("/crm/contacts"));

  if (isPending) {
    return (
      <Page wide>
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Chargement du prospect">
          <Skeleton className="h-4 w-48" />
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <Skeleton className="h-8 w-56" />
          </div>
          <Skeleton className="h-24 w-full rounded-xl" />
          <div className="grid gap-4 lg:grid-cols-3">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl lg:col-span-2" />
          </div>
        </div>
      </Page>
    );
  }

  if (!data?.contact) {
    const gone = !error || (error instanceof ApiError && error.status === 404);
    return (
      <Page wide>
        {gone ? (
          <>
            <h1 className="sr-only">Prospect introuvable</h1>
            <EmptyState
              bordered
              icon={<Users />}
              title="Prospect introuvable"
              description="Il a peut-être été supprimé, ou le lien est incomplet."
              action={
                <Link href="/crm/contacts" className={buttonVariants({ variant: "outline" })}>
                  Retour aux prospects
                </Link>
              }
            />
          </>
        ) : (
          <ErrorState
            title="Impossible de charger ce prospect"
            description={error.message}
            onRetry={() => void refetch()}
            retrying={isFetching}
            action={
              <Link href="/crm/contacts" className={buttonVariants({ variant: "ghost" })}>
                Retour aux prospects
              </Link>
            }
          />
        )}
      </Page>
    );
  }

  const { contact, activities, participations, messages } = data;
  const fullName = `${contact.firstName} ${contact.lastName ?? ""}`.trim();

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actSummary.trim()) return;
    setBusy(true);
    try {
      await api(`/api/crm/contacts/${contact.id}/activities`, {
        method: "POST",
        body: { kind: actKind, summary: actSummary.trim() },
      });
      toast.success("Activité enregistrée");
      setActSummary("");
      setActivityOpen(false);
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Les deux actions ci-dessous laissent remonter l'erreur : le dialogue de confirmation reste ouvert et l'affiche.
  const handleDelete = async () => {
    await elementActions.run(key, () => api(`/api/crm/contacts/${contact.id}`, { method: "DELETE" }));
    toast.success("Prospect supprimé définitivement");
    invalidate();
    elementActions.leave(key); // pas de redirection si l'utilisateur est déjà parti
  };

  const handleToggleOptOut = async () => {
    await api(`/api/crm/contacts/${contact.id}`, {
      method: "PATCH",
      body: { optOut: optOutNext },
    });
    toast.success(optOutNext ? "Prospect désinscrit : il ne recevra plus aucun de vos messages d'événement" : "Prospect réabonné : les messages d'événement sont autorisés");
    invalidate();
    setOptOutOpen(false); // y compris une boîte rouverte pendant la requête
  };

  const interestedProductNames = (products.data?.products ?? [])
    .filter((p) => contact.productIds.includes(p.id))
    .map((p) => p.name);

  const contactLink = "-mx-2 flex min-h-9 items-center gap-2.5 rounded-lg px-2 text-sm outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11";

  return (
    <Page wide>
      <PageHeader
        breadcrumbs={[{ label: "CRM", href: "/crm" }, { label: "Prospects", href: "/crm/contacts" }, { label: fullName }]}
        icon={<Avatar name={fullName} size="md" decorative />}
        title={fullName}
        description={
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusBadge status={contact.status} />
            <span>
              Origine : {SOURCE_LABEL[contact.source]}
              {contact.sourceDetail && ` (${contact.sourceDetail})`}
            </span>
            {contact.optOutAt && <Badge variant="urgent">Désinscrit</Badge>}
          </div>
        }
        actions={
          <>
            <Button onClick={() => setActivityOpen(true)}>
              <Plus data-icon="inline-start" /> Noter une interaction
            </Button>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil data-icon="inline-start" /> Modifier
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Plus d'actions" />}>
                <Ellipsis aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                  <Trash2 aria-hidden /> Supprimer définitivement
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <section aria-labelledby="ct-relance" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
        <Clock aria-hidden className="size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1 basis-56 break-words">
          <h2 id="ct-relance" className="type-caption text-muted-foreground">
            Prochaine relance
          </h2>
          {contact.nextAction ? (
            <p className="type-card-title">
              {contact.nextAction}
              {contact.nextActionAt && <span className="font-normal text-muted-foreground"> · échéance : {plannedDate(contact.nextActionAt)}</span>}
            </p>
          ) : (
            <p className="type-body">Aucune relance programmée.</p>
          )}
        </div>
        <Button variant="outline" onClick={() => setEditOpen(true)}>
          {contact.nextAction ? "Modifier la relance" : "Définir une relance"}
        </Button>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Coordonnées</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                {contact.email ? (
                  <a href={`mailto:${contact.email}`} className={contactLink}>
                    <Mail aria-hidden className="size-4 shrink-0 text-primary" />
                    <span className="min-w-0 break-all">{contact.email}</span>
                  </a>
                ) : (
                  <p className="flex min-h-9 items-center gap-2.5 text-muted-foreground">
                    <Mail aria-hidden className="size-4 shrink-0" /> E-mail non renseigné
                  </p>
                )}
                {contact.phone ? (
                  <a href={`tel:${contact.phone}`} className={contactLink}>
                    <Phone aria-hidden className="size-4 shrink-0 text-primary" /> {contact.phone}
                  </a>
                ) : (
                  <p className="flex min-h-9 items-center gap-2.5 text-muted-foreground">
                    <Phone aria-hidden className="size-4 shrink-0" /> Téléphone non renseigné
                  </p>
                )}
                <p className="flex min-h-9 items-center gap-2.5">
                  <Building aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 break-words">
                    {contact.company ? (
                      <>
                        <strong>{contact.company}</strong>
                        {contact.jobTitle ? ` · ${contact.jobTitle}` : ""}
                      </>
                    ) : (
                      <span className="text-muted-foreground">Entreprise non renseignée</span>
                    )}
                  </span>
                </p>
                {contact.city && (
                  <p className="type-caption pl-6.5 text-muted-foreground">
                    Localisation : {contact.city}
                    {contact.country ? `, ${contact.country}` : ""}
                  </p>
                )}
              </div>

              {contact.tags.length > 0 && (
                <>
                  <Separator />
                  <div>
                    <p className="type-caption mb-1.5 text-muted-foreground">Étiquettes</p>
                    <div className="flex flex-wrap gap-1">
                      {contact.tags.map((t) => (
                        <Badge key={t} variant="secondary">
                          #{t}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {contact.score && (
                <>
                  <Separator />
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-medium">
                        <Flame aria-hidden className={cn("size-4", contact.score.tier === "HOT" ? "text-urgent" : "text-warning")} />
                        Score d&apos;engagement
                      </span>
                      <strong className="tabular-nums">{contact.score.score}/100</strong>
                    </div>
                    <ul>
                      {contact.score.factors.map((f, i) => (
                        <li key={i} className="type-caption flex justify-between gap-2 text-muted-foreground">
                          <span>{f.label}</span>
                          <span className={cn("font-medium tabular-nums", f.points > 0 ? "text-success" : "text-urgent")}>{f.points > 0 ? `+${f.points}` : f.points}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}

              {interestedProductNames.length > 0 && (
                <>
                  <Separator />
                  <div>
                    <p className="type-caption mb-1.5 text-muted-foreground">Intéressé par</p>
                    <div className="flex flex-wrap gap-1">
                      {interestedProductNames.map((pn) => (
                        <Badge key={pn} variant="outline" className="h-auto whitespace-normal">
                          {pn}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {contact.notes && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2>Notes et contexte</h2>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="type-body break-words whitespace-pre-wrap">{contact.notes}</p>
              </CardContent>
            </Card>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
            <span className="type-body text-muted-foreground">Messages d&apos;événement : {contact.optOutAt ? "bloqués" : "autorisés"}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setOptOutNext(!contact.optOutAt);
                setOptOutOpen(true);
              }}
              aria-label={contact.optOutAt ? "Réabonner ce prospect aux messages d'événement" : "Désinscrire ce prospect des messages d'événement"}
            >
              {contact.optOutAt ? "Réabonner" : "Désinscrire"}
            </Button>
          </div>
        </div>

        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2 className="flex items-center gap-2">
                  <Calendar aria-hidden className="size-4 text-muted-foreground" /> Participations aux événements ({participations.length})
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {participations.length === 0 ? (
                <EmptyState
                  className="py-4"
                  title="Aucune invitation pour l'instant"
                  description="Ce prospect n'a encore été invité à aucun événement."
                  action={
                    <Link href="/events" className={buttonVariants({ variant: "outline" })}>
                      Voir les événements
                    </Link>
                  }
                />
              ) : (
                <ul className="divide-y divide-border">
                  {participations.map((p) => (
                    <li key={p.guestId}>
                      <Link href={`/events/${p.eventId}`} className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 py-2.5 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50">
                        <span className="min-w-0 break-words">
                          <span className="block font-semibold">{p.eventTitle}</span>
                          <span className="type-caption block text-muted-foreground">
                            {plannedDate(p.startsAt)} {p.companions > 0 ? `· avec +${compte(p.companions, "accompagnant")}` : ""}
                          </span>
                        </span>
                        <GuestBadge status={p.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {messages.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 className="flex items-center gap-2">
                    <Mail aria-hidden className="size-4 text-muted-foreground" /> E-mails envoyés ({messages.length})
                  </h2>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-border">
                  {messages.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0 break-words">
                        <span className="font-medium">{m.subject}</span>
                        <div className="type-caption text-muted-foreground">{m.eventTitle ? `Événement : ${m.eventTitle}` : "Message direct"}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <Badge variant={m.status === "FAILED" ? "urgent" : "secondary"}>{m.status === "SENT" ? "Envoyé" : m.status === "SIMULATED" ? "Simulé" : "Échec"}</Badge>
                        <div className="type-caption mt-0.5 text-muted-foreground">{shortDate(m.sentAt)}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>
                <h2 className="flex items-center gap-2">
                  <Activity aria-hidden className="size-4 text-muted-foreground" /> Journal d&apos;activité
                </h2>
              </CardTitle>
              <CardAction>
                <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)} aria-label="Ajouter une interaction au journal">
                  <Plus data-icon="inline-start" /> Ajouter
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent>
              {activities.length === 0 ? (
                <EmptyState className="py-4" title="Aucune interaction notée" description="Notez vos appels, e-mails et rendez-vous pour garder le fil de la relation." />
              ) : (
                <ol className="divide-y divide-border">
                  {activities.map((a) => (
                    <li key={a.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between gap-2">
                        <Badge variant="secondary">{ACTIVITY_LABEL[a.kind]}</Badge>
                        <span className="type-caption text-muted-foreground">{ago(a.createdAt)}</span>
                      </div>
                      <p className="type-body break-words whitespace-pre-wrap">{a.summary}</p>
                      {a.eventTitle && <p className="type-caption text-muted-foreground">Événement : {a.eventTitle}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <ContactFormDialog open={editOpen} onOpenChange={setEditOpen} contact={contact} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Supprimer ce prospect ?"
        description="Toutes les données associées (interactions, participations, historique) seront effacées de Mission Control."
        confirmLabel="Supprimer définitivement"
        destructive
        errorMessage={failureMessage("La suppression du prospect a échoué.")}
        confirmDisabled={deleting}
        onConfirm={handleDelete}
      >
        {deleting && (
          <p role="status" className="type-caption text-muted-foreground">
            La suppression de ce prospect est en cours.
          </p>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={optOutOpen}
        onOpenChange={setOptOutOpen}
        title={optOutNext ? "Désinscrire ce prospect ?" : "Réabonner ce prospect ?"}
        description={
          optOutNext
            ? "Ce prospect ne recevra plus aucun de vos messages d'événement."
            : "Ce prospect pourra de nouveau recevoir vos messages d'événement. À faire seulement s'il vous a donné son accord."
        }
        confirmLabel={optOutNext ? "Désinscrire" : "Réabonner"}
        errorMessage={failureMessage(optOutNext ? "La désinscription du prospect a échoué." : "Le réabonnement du prospect a échoué.")}
        onConfirm={handleToggleOptOut}
      />

      <Dialog open={activityOpen} onOpenChange={setActivityOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleAddActivity} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Noter une interaction</DialogTitle>
              <DialogDescription>Note, appel téléphonique, e-mail envoyé ou rendez-vous en face-à-face.</DialogDescription>
            </DialogHeader>

            <Field label="Type d'interaction" htmlFor="act-kind">
              <NativeSelect id="act-kind" value={actKind} onChange={(e) => setActKind(e.target.value as ActivityKindKey)}>
                {MANUAL_ACTIVITY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ACTIVITY_LABEL[k]}
                  </option>
                ))}
              </NativeSelect>
            </Field>

            <Field label="Résumé de l'échange" htmlFor="act-summary" hint="Ce qui a été dit ou décidé.">
              <Textarea id="act-summary" autoFocus maxLength={2000} value={actSummary} onChange={(e) => setActSummary(e.target.value)} rows={4} required />
            </Field>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setActivityOpen(false)} disabled={busy}>
                Annuler
              </Button>
              <Button type="submit" loading={busy} disabled={!actSummary.trim()}>
                Enregistrer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
