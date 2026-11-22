"use client";

import { Activity, ArrowLeft, Building, Calendar, Clock, Edit2, Flame, Loader2, Mail, Phone, Plus, Tag, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/crm/confirm-dialog";
import { ContactFormDialog } from "@/components/crm/contact-form";
import { GuestBadge, Page, PageHeader, StatusBadge } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import {
  ACTIVITY_LABEL,
  MANUAL_ACTIVITY_KINDS,
  SOURCE_LABEL,
  type ActivityKindKey,
} from "@/lib/crm/core";
import { useContactDetail, useInvalidateCrm, useProducts } from "@/lib/crm-hooks";
import { ago, shortDate } from "@/lib/format";

export function ContactDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data, isPending } = useContactDetail(id);
  const products = useProducts();
  const invalidate = useInvalidateCrm();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [actKind, setActKind] = useState<ActivityKindKey>("NOTE");
  const [actSummary, setActSummary] = useState("");
  const [busy, setBusy] = useState(false);

  if (isPending) {
    return (
      <Page wide>
        <div className="space-y-4" role="status" aria-busy="true" aria-label="Chargement du prospect">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </Page>
    );
  }

  if (!data?.contact) {
    return (
      <Page wide>
        <div className="py-12 text-center text-sm text-muted-foreground space-y-3">
          <h1 className="text-base font-semibold text-foreground">Prospect introuvable</h1>
          <p>Ce prospect est introuvable ou a été supprimé.</p>
          <Link href="/crm/contacts" className="inline-flex items-center justify-center rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-10 pointer-coarse:items-center">
            Retour aux prospects
          </Link>
        </div>
      </Page>
    );
  }

  const { contact, activities, participations, messages } = data;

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

  const handleDelete = async () => {
    setBusy(true);
    try {
      await api(`/api/crm/contacts/${contact.id}`, { method: "DELETE" });
      toast.success("Prospect supprimé définitivement");
      invalidate();
      router.push("/crm/contacts");
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };

  const handleToggleOptOut = async () => {
    try {
      await api(`/api/crm/contacts/${contact.id}`, {
        method: "PATCH",
        body: { optOut: !contact.optOutAt },
      });
      toast.info(contact.optOutAt ? "Prospect réabonné aux communications" : "Prospect désinscrit des invitations");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const interestedProductNames = (products.data?.products ?? [])
    .filter((p) => contact.productIds.includes(p.id))
    .map((p) => p.name);

  return (
    <Page wide>
      <div className="flex items-center gap-2">
        <Link href="/crm/contacts" className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-10">
          <ArrowLeft className="size-4" /> Tous les prospects
        </Link>
      </div>

      <PageHeader
        title={`${contact.firstName} ${contact.lastName ?? ""}`.trim()}
        subtitle={
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <StatusBadge status={contact.status} />
            <span className="text-muted-foreground">·</span>
            <span>Origine : {SOURCE_LABEL[contact.source]}</span>
            {contact.sourceDetail && <span className="text-muted-foreground">({contact.sourceDetail})</span>}
            {contact.optOutAt && <span className="text-urgent font-medium">· Désinscrit</span>}
          </div>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setActivityOpen(true)} className="pointer-coarse:h-10">
              <Plus data-icon="inline-start" /> Noter une interaction
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)} className="pointer-coarse:h-10">
              <Edit2 data-icon="inline-start" /> Modifier
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={() => setDeleteOpen(true)} title="Supprimer définitivement" aria-label="Supprimer ce prospect définitivement" className="pointer-coarse:size-10">
              <Trash2 aria-hidden className="size-4 text-destructive" />
            </Button>
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Colonne gauche : coordonnées, infos & relances */}
        <div className="space-y-6">
          <div className="rounded-xl border border-border bg-card p-4 space-y-4">
            <h2 className="text-sm font-semibold tracking-tight border-b border-border/60 pb-2">Coordonnées</h2>
            <div className="space-y-2.5 text-sm">
              <div className="flex items-center gap-2.5 text-muted-foreground">
                <Mail aria-hidden className="size-4 shrink-0 text-foreground" />
                <span className="truncate">{contact.email ? <a href={`mailto:${contact.email}`} className="hover:underline focus-visible:outline-2 focus-visible:outline-ring">{contact.email}</a> : "Non renseigné"}</span>
              </div>
              <div className="flex items-center gap-2.5 text-muted-foreground">
                <Phone aria-hidden className="size-4 shrink-0 text-foreground" />
                <span>{contact.phone ? <a href={`tel:${contact.phone}`} className="hover:underline focus-visible:outline-2 focus-visible:outline-ring">{contact.phone}</a> : "Non renseigné"}</span>
              </div>
              <div className="flex items-center gap-2.5 text-muted-foreground">
                <Building aria-hidden className="size-4 shrink-0 text-foreground" />
                <span>
                  {contact.company ? (
                    <>
                      <strong className="text-foreground">{contact.company}</strong>
                      {contact.jobTitle ? ` · ${contact.jobTitle}` : ""}
                    </>
                  ) : (
                    "Entreprise non renseignée"
                  )}
                </span>
              </div>
              {contact.city && (
                <div className="text-xs text-muted-foreground pl-6.5">
                  Localisation : {contact.city} {contact.country ? `, ${contact.country}` : ""}
                </div>
              )}
            </div>

            {contact.tags.length > 0 && (
              <div className="pt-2 border-t border-border/60">
                <p className="text-xs text-muted-foreground mb-1.5 flex items-center gap-1">
                  <Tag className="size-3" /> Étiquettes :
                </p>
                <div className="flex flex-wrap gap-1">
                  {contact.tags.map((t) => (
                    <span key={t} className="rounded-md bg-muted px-2 py-0.5 text-xs text-foreground">
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Score d'engagement */}
            {contact.score && (
              <div className="pt-3 border-t border-border/60 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground flex items-center gap-1">
                    <Flame className={`size-3.5 ${contact.score.tier === "HOT" ? "text-urgent" : "text-high"}`} />
                    Score d&apos;engagement :
                  </span>
                  <strong className="text-sm font-bold tabular-nums text-foreground">{contact.score.score}/100</strong>
                </div>
                <div className="space-y-0.5">
                  {contact.score.factors.map((f, i) => (
                    <div key={i} className="flex justify-between text-[11px] text-muted-foreground">
                      <span>{f.label}</span>
                      <span className={f.points > 0 ? "text-ok font-medium" : "text-urgent font-medium"}>
                        {f.points > 0 ? `+${f.points}` : f.points}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {interestedProductNames.length > 0 && (
              <div className="pt-2 border-t border-border/60">
                <p className="text-xs text-muted-foreground mb-1.5">Intéressé par :</p>
                <div className="flex flex-wrap gap-1">
                  {interestedProductNames.map((pn) => (
                    <span key={pn} className="rounded-md bg-primary/10 text-primary px-2 py-0.5 text-xs font-medium">
                      {pn}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Prochaine relance */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <Clock className="size-4 text-primary" /> Prochaine relance
            </h2>
            {contact.nextAction ? (
              <div className="text-sm space-y-1">
                <p className="font-medium text-foreground">{contact.nextAction}</p>
                {contact.nextActionAt && (
                  <p className="text-xs text-muted-foreground">Échéance : {shortDate(contact.nextActionAt)}</p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Aucune relance programmée.</p>
            )}
            <Button size="sm" variant="outline" className="w-full text-xs pointer-coarse:h-10" onClick={() => setEditOpen(true)}>
              {contact.nextAction ? "Modifier la relance" : "Définir une relance"}
            </Button>
          </div>

          {/* Notes internes */}
          {contact.notes && (
            <div className="rounded-xl border border-border bg-card p-4 space-y-2">
              <h2 className="text-sm font-semibold tracking-tight">Notes & Contexte</h2>
              <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">{contact.notes}</p>
            </div>
          )}

          {/* RGPD / Opt-out */}
          <div className="rounded-xl border border-border/60 p-3 text-xs text-muted-foreground flex items-center justify-between">
            <span>Statut communication : {contact.optOutAt ? "Désinscrit" : "Autorisé"}</span>
            <Button size="xs" variant="ghost" onClick={handleToggleOptOut} className="pointer-coarse:h-10" aria-label={contact.optOutAt ? "Réabonner ce prospect aux invitations" : "Désinscrire ce prospect des invitations"}>
              {contact.optOutAt ? "Réabonner" : "Désinscrire"}
            </Button>
          </div>
        </div>

        {/* Colonne droite : historique des participations aux événements & interactions */}
        <div className="lg:col-span-2 space-y-6">
          {/* Événements & Invitations */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
              <Calendar className="size-4 text-primary" /> Participations aux événements ({participations.length})
            </h2>

            {participations.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                Ce prospect n&apos;a encore été invité à aucun événement.
              </p>
            ) : (
              <div className="divide-y divide-border/60">
                {participations.map((p) => (
                  <div key={p.guestId} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div>
                      <Link href={`/events/${p.eventId}`} className="font-semibold text-foreground hover:underline">
                        {p.eventTitle}
                      </Link>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {shortDate(p.startsAt)} {p.companions > 0 ? `· avec +${p.companions} accompagnant(s)` : ""}
                      </div>
                    </div>
                    <GuestBadge status={p.status} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Journal des messages / outreach */}
          {messages.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
                <Mail className="size-4 text-primary" /> E-mails envoyés ({messages.length})
              </h2>
              <div className="divide-y divide-border/60 text-xs">
                {messages.map((m) => (
                  <div key={m.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-medium text-foreground">{m.subject}</span>
                      <div className="text-muted-foreground mt-0.5">
                        {m.eventTitle ? `Événement : ${m.eventTitle}` : "Message direct"}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className={m.status === "FAILED" ? "text-urgent font-medium" : "text-muted-foreground"}>
                        {m.status === "SENT" ? "Envoyé" : m.status === "SIMULATED" ? "Simulé" : "Échec"}
                      </span>
                      <div className="text-[11px] text-muted-foreground">{shortDate(m.sentAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Historique des interactions & activités */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-tight flex items-center gap-2">
                <Activity className="size-4 text-primary" /> Journal d&apos;activité
              </h2>
              <Button size="xs" variant="outline" onClick={() => setActivityOpen(true)} className="pointer-coarse:h-10" aria-label="Ajouter une interaction au journal">
                + Ajouter
              </Button>
            </div>

            {activities.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">Aucune interaction consignée.</p>
            ) : (
              <div className="space-y-3 text-xs">
                {activities.map((a) => (
                  <div key={a.id} className="border-l-2 border-primary/40 pl-3 py-1 space-y-0.5">
                    <div className="flex items-center justify-between text-muted-foreground">
                      <span className="font-semibold text-foreground uppercase tracking-wider text-[10px]">
                        {ACTIVITY_LABEL[a.kind]}
                      </span>
                      <span>{ago(a.createdAt)}</span>
                    </div>
                    <p className="text-foreground leading-normal">{a.summary}</p>
                    {a.eventTitle && <p className="text-muted-foreground italic">Événement : {a.eventTitle}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ContactFormDialog open={editOpen} onOpenChange={setEditOpen} contact={contact} />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Supprimer ce prospect ?"
        confirmLabel="Supprimer définitivement"
        destructive
        busy={busy}
        onConfirm={handleDelete}
      >
        Toutes les données associées (interactions, participations, historique) seront effacées de Mission Control.
      </ConfirmDialog>

      {/* Modal d'ajout d'activité */}
      <Dialog open={activityOpen} onOpenChange={setActivityOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleAddActivity} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Consigner une interaction</DialogTitle>
              <DialogDescription>Note, appel téléphonique, e-mail envoyé ou rendez-vous en face-à-face.</DialogDescription>
            </DialogHeader>

            <label htmlFor="act-kind" className="sr-only">Type d&apos;interaction</label>
            <NativeSelect id="act-kind" value={actKind} onChange={(e) => setActKind(e.target.value as ActivityKindKey)}>
              {MANUAL_ACTIVITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {ACTIVITY_LABEL[k]}
                </option>
              ))}
            </NativeSelect>

            <label htmlFor="act-summary" className="sr-only">Résumé de l&apos;échange</label>
            <Textarea
              id="act-summary"
              autoFocus
              maxLength={2000}
              placeholder="Résumé de l'échange ou de la décision..."
              value={actSummary}
              onChange={(e) => setActSummary(e.target.value)}
              rows={4}
              required
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setActivityOpen(false)} disabled={busy} className="pointer-coarse:h-10">
                Annuler
              </Button>
              <Button type="submit" disabled={busy || !actSummary.trim()} className="pointer-coarse:h-10">
                {busy && <Loader2 className="animate-spin" data-icon="inline-start" />}
                Enregistrer
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Page>
  );
}
