"use client";

import { elementActions } from "@/components/element-actions";
import { failureMessage } from "@/components/ui/failure-message";
import { useElementBusy, useElementSheet } from "@/components/use-element-actions";
import { Check, Copy, Ellipsis, ExternalLink, Trash2, UserCheck, Users } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { GuestBadge } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterBar } from "@/components/ui/toolbar";
import { api } from "@/lib/api-client";
import { GUEST_STATUSES, GUEST_STATUS_LABEL, type GuestStatusKey } from "@/lib/crm/core";
import type { GuestDto } from "@/lib/crm/dto";
import { useInvalidateCrm } from "@/lib/crm-hooks";
import { shortDate } from "@/lib/format";

/** Liste des invités d'un événement : recherche, réponse, pointage, lien personnel. */
export function EventGuestList({ eventId, guests, onAdd }: { eventId: string; guests: GuestDto[]; onAdd: () => void }) {
  const invalidate = useInvalidateCrm();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<GuestDto | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const removeKey = removeTarget ? `guest:${removeTarget.id}` : undefined;
  const removePending = useElementBusy(removeKey);
  // Seule la boîte ouverte de cet invité est fermée par une réussite, même tardive.
  useElementSheet(removeOpen ? removeKey : undefined, () => setRemoveOpen(false));

  const copyLink = async (g: GuestDto) => {
    try {
      await navigator.clipboard.writeText(g.rsvpUrl);
    } catch {
      toast.error("Impossible de copier le lien. Ouvrez la page de réponse depuis le menu de l'invité et copiez son adresse.");
      return;
    }
    setCopied(g.id);
    toast.success("Lien de réponse copié dans le presse-papier !");
    setTimeout(() => setCopied(null), 2000);
  };

  const setGuestStatus = async (guestId: string, next: GuestStatusKey) => {
    setUpdating(`${guestId}:${next}`);
    try {
      await api(`/api/events/${eventId}/guests/${guestId}`, { method: "PATCH", body: { status: next } });
      toast.success(`Statut mis à jour : ${GUEST_STATUS_LABEL[next]}`);
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setUpdating(null);
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    const key = `guest:${removeTarget.id}`;
    await elementActions.run(key, () => api(`/api/events/${eventId}/guests/${removeTarget.id}`, { method: "DELETE" }));
    toast.success("Invité retiré de la liste");
    invalidate();
    elementActions.leave(key);
  };

  const needle = search.toLowerCase();
  const shown = guests.filter((g) => {
    if (status && g.status !== status) return false;
    if (!needle) return true;
    return [g.name, g.email, g.company].some((v) => v?.toLowerCase().includes(needle));
  });

  return (
    <section aria-labelledby="guests-title" className="space-y-3">
      <h2 id="guests-title" className="type-section-title">
        Liste des invités ({guests.length})
      </h2>

      {guests.length === 0 ? (
        <EmptyState
          bordered
          icon={<Users />}
          title="Aucun invité pour cet événement"
          description="Choisissez des prospects du CRM : un par un, ou par ville, étiquette et statut."
          action={
            <Button variant="outline" onClick={onAdd}>
              Ajouter des invités
            </Button>
          }
        />
      ) : (
        <>
          <FilterBar
            search={<Input type="search" placeholder="Chercher un invité…" aria-label="Chercher un invité par nom, e-mail ou entreprise" value={search} onChange={(e) => setSearch(e.target.value)} />}
            filters={
              <NativeSelect aria-label="Filtrer les invités par état" value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto">
                <option value="">Tous les états</option>
                {GUEST_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {GUEST_STATUS_LABEL[st]}
                  </option>
                ))}
              </NativeSelect>
            }
          />

          {shown.length === 0 ? (
            <EmptyState
              bordered
              title="Aucun invité ne correspond à votre recherche ou à ce filtre"
              action={
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch("");
                    setStatus("");
                  }}
                >
                  Effacer les filtres
                </Button>
              }
            />
          ) : (
            <Table mobileCards>
              <TableHeader>
                <TableRow>
                  <TableHead>Invité</TableHead>
                  <TableHead>Réponse</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell className="max-md:pt-2">
                      <div className="min-w-0 break-words">
                        <Link href={`/crm/contacts/${g.contactId}`} className="font-semibold hover:underline pointer-coarse:inline-block pointer-coarse:py-1">
                          {g.name}
                        </Link>
                        {g.company && <div className="type-caption">{g.company}</div>}
                        <div className="type-caption text-muted-foreground">{g.email || g.phone || "Sans contact"}</div>
                        {g.lastError && <div className="type-caption text-destructive">Dernier envoi en échec : {g.lastError}</div>}
                      </div>
                    </TableCell>

                    <TableCell label="Réponse">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 md:flex-col md:items-start">
                        <GuestBadge status={g.status} />
                        {g.companions > 0 && (
                          <span className="type-caption whitespace-nowrap tabular-nums">
                            +{g.companions} accompagnant{g.companions > 1 ? "s" : ""}
                          </span>
                        )}
                        {g.respondedAt && <span className="type-caption text-muted-foreground">Rép. {shortDate(g.respondedAt)}</span>}
                      </div>
                    </TableCell>

                    <TableCell className="max-md:pb-2">
                      <div className="flex w-full flex-wrap items-center gap-2 md:justify-end">
                        {g.status !== "ATTENDED" && (
                          <Button size="sm" variant="outline" loading={updating === `${g.id}:ATTENDED`} onClick={() => void setGuestStatus(g.id, "ATTENDED")} title="Pointer présent le jour J">
                            <UserCheck data-icon="inline-start" /> Pointer présent
                          </Button>
                        )}
                        {g.status !== "ACCEPTED" && (
                          <Button size="sm" variant="ghost" loading={updating === `${g.id}:ACCEPTED`} onClick={() => void setGuestStatus(g.id, "ACCEPTED")} title="Marquer confirmé (accord reçu par téléphone ou WhatsApp)">
                            <Check data-icon="inline-start" /> Confirmer
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={() => void copyLink(g)} title="Copier le lien d'invitation à envoyer par WhatsApp ou SMS" aria-label={`Copier le lien de réponse de ${g.name}`}>
                          {copied === g.id ? <Check data-icon="inline-start" className="text-success" /> : <Copy data-icon="inline-start" />}
                          <span className="md:max-xl:sr-only">{copied === g.id ? "Copié" : "Copier lien"}</span>
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" className="max-md:ml-auto" aria-label={`Plus d'actions pour ${g.name}`} />}>
                            <Ellipsis />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-60">
                            <DropdownMenuItem render={<a href={g.rsvpUrl} target="_blank" rel="noreferrer" />}>
                              <ExternalLink /> Ouvrir la page de réponse
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() => {
                                setRemoveTarget(g);
                                setRemoveOpen(true);
                              }}
                            >
                              <Trash2 /> Retirer de la liste
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}

      <ConfirmDialog
        key={removeTarget?.id ?? "aucun"}
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title="Retirer cet invité ?"
        description={`${removeTarget?.name} sera retiré(e) de la liste de cet événement. Le prospect reste dans votre CRM.`}
        confirmLabel="Retirer"
        destructive
        onConfirm={remove}
        errorMessage={failureMessage("Le retrait de l'invité a échoué.")}
        confirmDisabled={removePending}
      >
        {removePending && (
          <p role="status" className="type-caption text-muted-foreground">
            Le retrait de cet invité est en cours.
          </p>
        )}
      </ConfirmDialog>
    </section>
  );
}
