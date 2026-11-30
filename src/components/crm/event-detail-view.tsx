"use client";

import {
  ArrowLeft,
  Building,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Edit2,
  ExternalLink,
  FileSpreadsheet,
  Mail,
  MapPin,
  Plus,
  Send,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/crm/confirm-dialog";
import { EventFormDialog } from "@/components/crm/event-form";
import { FunnelBar, GuestBadge, Page, PageHeader, Stat } from "@/components/crm/parts";
import { SendDialog } from "@/components/crm/send-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import {
  CONTACT_STATUSES,
  EVENT_STATUS_LABEL,
  GUEST_STATUSES,
  GUEST_STATUS_LABEL,
  STATUS_LABEL,
  type ContactStatusKey,
  type GuestStatusKey,
} from "@/lib/crm/core";
import type { AudiencePreviewDto, GuestDto } from "@/lib/crm/dto";
import { useContacts, useEventDetail, useInvalidateCrm } from "@/lib/crm-hooks";
import { shortDate } from "@/lib/format";

export function EventDetailView({ id }: { id: string }) {
  const router = useRouter();
  const { data, isPending } = useEventDetail(id);
  const invalidate = useInvalidateCrm();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [addGuestOpen, setAddGuestOpen] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const [filterStatus, setFilterStatus] = useState<string>("");
  const [searchGuest, setSearchGuest] = useState("");
  const [busy, setBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<GuestDto | null>(null);

  if (isPending) {
    return (
      <Page wide>
        <div className="space-y-4">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </Page>
    );
  }

  if (!data?.event) {
    return (
      <Page wide>
        <div className="py-12 text-center text-sm text-muted-foreground space-y-3">
          <h1 className="text-base font-semibold text-foreground">Événement introuvable</h1>
          <p>Cet événement est introuvable ou a été supprimé.</p>
          <Link href="/events" className="inline-flex items-center justify-center rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted pointer-coarse:min-h-10">
            Retour aux événements
          </Link>
        </div>
      </Page>
    );
  }

  const { event, guests } = data;

  const handleCopyRsvpLink = async (url: string, guestId: string) => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      toast.error("Impossible de copier le lien. Ouvrez-le avec l'icône à côté et copiez l'adresse.");
      return;
    }
    setCopiedToken(guestId);
    toast.success("Lien de réponse copié dans le presse-papier !");
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const handleUpdateGuestStatus = async (guestId: string, newStatus: GuestStatusKey) => {
    try {
      await api(`/api/events/${event.id}/guests/${guestId}`, {
        method: "PATCH",
        body: { status: newStatus },
      });
      toast.success(`Statut mis à jour : ${GUEST_STATUS_LABEL[newStatus]}`);
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleRemoveGuest = async (guestId: string) => {
    setBusy(true);
    try {
      await api(`/api/events/${event.id}/guests/${guestId}`, { method: "DELETE" });
      toast.success("Invité retiré de la liste");
      invalidate();
      setRemoveTarget(null);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCloseEvent = async () => {
    setBusy(true);
    try {
      const res = await api<{ noShow: number }>(`/api/events/${event.id}/close`, { method: "POST" });
      toast.success(`Événement clôturé. ${res.noShow} confirmé(s) non pointé(s) marqué(s) absents.`);
      invalidate();
      setCloseOpen(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      await api(`/api/events/${event.id}`, { method: "DELETE" });
      toast.success("Événement supprimé");
      invalidate();
      router.push("/events");
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  };

  const filteredGuests = guests.filter((g) => {
    if (filterStatus && g.status !== filterStatus) return false;
    if (searchGuest) {
      const s = searchGuest.toLowerCase();
      return (
        g.name.toLowerCase().includes(s) ||
        (g.email && g.email.toLowerCase().includes(s)) ||
        (g.company && g.company.toLowerCase().includes(s))
      );
    }
    return true;
  });

  return (
    <Page wide>
      <div className="flex items-center gap-2">
        <Link href="/events" className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10">
          <ArrowLeft className="size-4" aria-hidden="true" /> Tous les événements
        </Link>
      </div>

      <PageHeader
        title={event.title}
        subtitle={
          <div className="flex flex-wrap items-center gap-2 mt-1">
            <span className="font-semibold text-primary">{event.productName}</span>
            {event.campaignName && (
              <>
                <span className="text-muted-foreground">·</span>
                <span className="text-muted-foreground">Campagne : {event.campaignName}</span>
              </>
            )}
            <span className="text-muted-foreground">·</span>
            <span className="font-medium text-foreground">{shortDate(event.startsAt)}</span>
            <span className="text-muted-foreground">·</span>
            <span className="flex items-center gap-1">
              <MapPin className="size-3.5 text-muted-foreground" />
              {event.venueName} {event.city ? `(${event.city})` : ""}
            </span>
          </div>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setAddGuestOpen(true)}>
              <UserPlus data-icon="inline-start" /> Ajouter des cibles
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSendOpen(true)}>
              <Send data-icon="inline-start" /> Envoyer invitations / messages
            </Button>
            <Button variant="outline" size="sm" onClick={() => {
              const a = document.createElement("a");
              a.href = `/api/events/${event.id}/export`;
              a.download = "";
              a.click();
            }}>
              <Download data-icon="inline-start" /> Exporter CSV
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
              <Edit2 data-icon="inline-start" /> Modifier
            </Button>
            {event.status !== "DONE" && (
              <Button size="sm" onClick={() => setCloseOpen(true)}>
                <UserCheck data-icon="inline-start" /> Clôturer
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" onClick={() => setDeleteOpen(true)} title="Supprimer l'événement" aria-label="Supprimer l'événement" className="pointer-coarse:size-10">
              <Trash2 className="size-4 text-destructive" aria-hidden="true" />
            </Button>
          </>
        }
      />

      {/* Barre statistiques */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Total sur la liste" value={event.counts.total} />
        <Stat label="Invitations envoyées" value={event.invitationsSent} />
        <Stat
          label="Confirmés"
          value={event.counts.accepted}
          hint={event.counts.headcount > event.counts.accepted ? `${event.counts.headcount} personnes avec accompagnants` : undefined}
          tone="ok"
        />
        <Stat
          label="Présents le jour J"
          value={event.counts.attended}
          hint={event.counts.present > event.counts.attended ? `${event.counts.present} personnes réelles` : undefined}
          tone="ok"
        />
        <Stat
          label="Capacité restante"
          value={event.capacity ? Math.max(0, event.capacity - event.counts.headcount) : "Illimitée"}
          hint={event.capacity ? `Sur ${event.capacity} places` : undefined}
        />
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-2">
        <div className="flex justify-between text-xs text-muted-foreground font-medium">
          <span>Progression des réponses (RSVP)</span>
          <span>Taux d&apos;acceptation : {Math.round(event.counts.acceptanceRate * 100)} %</span>
        </div>
        <FunnelBar counts={event.counts} />
      </div>

      {/* Tableau des invités */}
      <div className="rounded-xl border border-border bg-card overflow-hidden space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold tracking-tight">Liste des invités ({guests.length})</h2>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Input
              placeholder="Chercher un invité..."
              aria-label="Chercher un invité par nom, e-mail ou entreprise"
              value={searchGuest}
              onChange={(e) => setSearchGuest(e.target.value)}
              className="w-full sm:w-48 h-8 pointer-coarse:h-10"
            />
            <NativeSelect
              aria-label="Filtrer les invités par état"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-auto h-8"
            >
              <option value="">Tous les états</option>
              {GUEST_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {GUEST_STATUS_LABEL[st]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>

        {guests.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted-foreground space-y-3">
            <Users className="mx-auto size-8 text-muted-foreground/60" />
            <p>Aucun invité sur la liste pour cet événement.</p>
            <Button variant="outline" size="sm" onClick={() => setAddGuestOpen(true)}>
              Cibler des prospects
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            {filteredGuests.length === 0 && (
              <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                Aucun invité ne correspond à votre recherche ou à ce filtre.
              </p>
            )}
            <table className="w-full min-w-[56rem] text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs text-muted-foreground font-medium">
                  <th className="py-2.5 px-3">Invité</th>
                  <th className="py-2.5 px-3">Entreprise</th>
                  <th className="py-2.5 px-3">Statut RSVP</th>
                  <th className="py-2.5 px-3 text-center">Accompagnants</th>
                  <th className="py-2.5 px-3">Lien individuel RSVP</th>
                  <th className="py-2.5 px-3 text-right">Actions rapides</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filteredGuests.map((g) => (
                  <tr key={g.id} className="hover:bg-muted/20 transition-colors">
                    <td className="py-2.5 px-3">
                      <Link href={`/crm/contacts/${g.contactId}`} className="font-semibold text-foreground hover:underline block">
                        {g.name}
                      </Link>
                      <div className="text-xs text-muted-foreground">{g.email || g.phone || "Sans contact"}</div>
                      {g.lastError && <div className="text-[11px] text-destructive">{g.lastError}</div>}
                    </td>

                    <td className="py-2.5 px-3 text-xs">
                      {g.company ? <span className="font-medium text-foreground">{g.company}</span> : "—"}
                    </td>

                    <td className="py-2.5 px-3">
                      <GuestBadge status={g.status} />
                      {g.respondedAt && (
                        <div className="text-[10px] text-muted-foreground mt-0.5">Rép. {shortDate(g.respondedAt)}</div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 text-center text-xs font-semibold tabular-nums">
                      {g.companions > 0 ? `+${g.companions}` : "—"}
                    </td>

                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => handleCopyRsvpLink(g.rsvpUrl, g.id)}
                          title="Copier le lien d'invitation à envoyer par WhatsApp ou SMS"
                          aria-label={`Copier le lien de réponse de ${g.name}`}
                          className="pointer-coarse:h-10"
                        >
                          {copiedToken === g.id ? <Check className="size-3 text-ok" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
                          {copiedToken === g.id ? "Copié" : "Copier lien"}
                        </Button>
                        <a
                          href={g.rsvpUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:p-3"
                          title="Ouvrir la page de réponse publique"
                          aria-label={`Ouvrir la page de réponse de ${g.name} (nouvel onglet)`}
                        >
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </td>

                    <td className="py-2.5 px-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {g.status !== "ATTENDED" && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => handleUpdateGuestStatus(g.id, "ATTENDED")}
                            title="Pointer présent le jour J"
                          >
                            Pointer présent
                          </Button>
                        )}
                        {g.status !== "ACCEPTED" && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => handleUpdateGuestStatus(g.id, "ACCEPTED")}
                            title="Marquer confirmé (accord reçu par téléphone/WhatsApp)"
                          >
                            Confirmer
                          </Button>
                        )}
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          onClick={() => setRemoveTarget(g)}
                          title="Retirer de la liste"
                          aria-label={`Retirer ${g.name} de la liste`}
                          className="pointer-coarse:size-10"
                        >
                          <Trash2 className="size-3 text-destructive" aria-hidden="true" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <EventFormDialog open={editOpen} onOpenChange={setEditOpen} event={event} />
      <SendDialog open={sendOpen} onOpenChange={setSendOpen} event={event} guests={guests} />
      <AddGuestsDialog open={addGuestOpen} onOpenChange={setAddGuestOpen} eventId={event.id} />

      <ConfirmDialog
        open={closeOpen}
        onOpenChange={setCloseOpen}
        title="Clôturer cet événement ?"
        confirmLabel="Clôturer définitivement"
        busy={busy}
        onConfirm={handleCloseEvent}
      >
        L&apos;événement passera en &quot;Terminé&quot;. Les invités confirmés qui n&apos;ont pas été pointés présents seront automatiquement marqués comme absents (no-show).
      </ConfirmDialog>

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(o) => !o && setRemoveTarget(null)}
        title="Retirer cet invité ?"
        confirmLabel="Retirer"
        destructive
        busy={busy}
        onConfirm={() => removeTarget && handleRemoveGuest(removeTarget.id)}
      >
        {removeTarget?.name} sera retiré(e) de la liste de cet événement. Le prospect reste dans votre CRM.
      </ConfirmDialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Supprimer cet événement ?"
        confirmLabel="Supprimer"
        destructive
        busy={busy}
        onConfirm={handleDelete}
      >
        L&apos;événement et toute sa liste d&apos;invités seront effacés. Les prospects restent dans votre CRM.
      </ConfirmDialog>
    </Page>
  );
}

/** Modal pour cibler et ajouter des prospects à l'événement */
function AddGuestsDialog({
  open,
  onOpenChange,
  eventId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventId: string;
}) {
  const invalidate = useInvalidateCrm();
  const allContacts = useContacts({ take: 500 });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetCity, setTargetCity] = useState("");
  const [targetTag, setTargetTag] = useState("");
  const [targetStatus, setTargetStatus] = useState<string>("");
  const [preview, setPreview] = useState<AudiencePreviewDto | null>(null);
  const [busy, setBusy] = useState(false);

  const handlePreviewTarget = async () => {
    try {
      const res = await api<AudiencePreviewDto>(`/api/events/${eventId}/audience`, {
        method: "POST",
        body: {
          target: {
            cities: targetCity ? [targetCity] : undefined,
            tags: targetTag ? [targetTag] : undefined,
            statuses: targetStatus ? [targetStatus as ContactStatusKey] : undefined,
          },
        },
      });
      setPreview(res);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleAdd = async () => {
    setBusy(true);
    try {
      const payload: { contactIds?: string[]; target?: Record<string, unknown> } = {};
      if (selectedIds.length > 0) payload.contactIds = selectedIds;
      if (targetCity || targetTag || targetStatus) {
        payload.target = {
          cities: targetCity ? [targetCity] : undefined,
          tags: targetTag ? [targetTag] : undefined,
          statuses: targetStatus ? [targetStatus] : undefined,
        };
      }

      const res = await api<{ added: number; skipped: number }>(`/api/events/${eventId}/guests`, {
        method: "POST",
        body: payload,
      });

      toast.success(`${res.added} invité(s) ajouté(s), ${res.skipped} déjà présent(s)`);
      invalidate();
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Ajouter des invités ciblés</DialogTitle>
          <DialogDescription>
            Sélectionne des prospects un par un ou définis des filtres (ville, étiquette, statut) pour cibler automatiquement.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border border-border p-3 space-y-2 bg-muted/20">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Ciblage par critères
            </h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <Input
                placeholder="Ville (ex. Abidjan)"
                aria-label="Ville"
                value={targetCity}
                onChange={(e) => setTargetCity(e.target.value)}
                className="h-8 text-xs pointer-coarse:h-10"
              />
              <Input
                placeholder="Étiquette (#vip)"
                aria-label="Étiquette"
                value={targetTag}
                onChange={(e) => setTargetTag(e.target.value)}
                className="h-8 text-xs pointer-coarse:h-10"
              />
              <NativeSelect
                aria-label="Statut du prospect"
                value={targetStatus}
                onChange={(e) => setTargetStatus(e.target.value)}
                className="h-8 text-xs"
              >
                <option value="">Tous statuts</option>
                {CONTACT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABEL[st]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button size="xs" variant="secondary" onClick={handlePreviewTarget}>
              Tester le ciblage
            </Button>

            {preview && (
              <div className="text-xs text-muted-foreground pt-1">
                Résultat : <strong className="text-foreground">{preview.matching}</strong> prospect(s) correspondent ({preview.withEmail} avec e-mail, {preview.alreadyGuests} déjà invités).
              </div>
            )}
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
              Ou choisir individuellement parmi vos prospects
            </h3>
            <div className="max-h-48 overflow-y-auto border border-border rounded-lg p-2 space-y-1">
              {(allContacts.data?.contacts ?? []).map((c) => {
                const checked = selectedIds.includes(c.id);
                return (
                  <label key={c.id} className="flex items-center gap-2 p-1.5 hover:bg-muted/40 rounded cursor-pointer text-xs pointer-coarse:min-h-10 pointer-coarse:text-sm">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                        )
                      }
                      className="accent-primary"
                    />
                    <span className="font-medium text-foreground">{c.firstName} {c.lastName ?? ""}</span>
                    {c.company && <span className="text-muted-foreground">({c.company})</span>}
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Annuler
          </Button>
          <Button
            onClick={handleAdd}
            disabled={busy || (selectedIds.length === 0 && !targetCity && !targetTag && !targetStatus)}
          >
            Ajouter à l&apos;événement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
