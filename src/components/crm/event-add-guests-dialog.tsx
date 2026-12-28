"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { accord, compte } from "@/components/crm/crm-format";
import { DIALOG_BODY, DIALOG_FORM, DIALOG_SHELL } from "@/components/crm/event-ui";
import { Field } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { CONTACT_STATUSES, STATUS_LABEL, type ContactStatusKey } from "@/lib/crm/core";
import type { AudiencePreviewDto } from "@/lib/crm/dto";
import { useContacts, useInvalidateCrm } from "@/lib/crm-hooks";

/** Cibler et ajouter des prospects à un événement : par critères, un par un, ou les deux. */
export function AddGuestsDialog({ open, onOpenChange, eventId }: { open: boolean; onOpenChange: (open: boolean) => void; eventId: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${DIALOG_SHELL} sm:max-w-xl`}>
        {open && <AddGuestsForm eventId={eventId} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AddGuestsForm({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const invalidate = useInvalidateCrm();
  const allContacts = useContacts({ take: 500 });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetCity, setTargetCity] = useState("");
  const [targetTag, setTargetTag] = useState("");
  const [targetStatus, setTargetStatus] = useState<string>("");
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<AudiencePreviewDto | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);

  const hasTarget = Boolean(targetCity || targetTag || targetStatus);
  const contacts = allContacts.data?.contacts ?? [];
  const needle = search.trim().toLowerCase();
  const shown = needle ? contacts.filter((c) => [c.firstName, c.lastName, c.company, c.email].filter(Boolean).join(" ").toLowerCase().includes(needle)) : contacts;

  const criteria = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setPreview(null);
  };

  const handlePreviewTarget = async () => {
    setTesting(true);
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
    } finally {
      setTesting(false);
    }
  };

  const handleAdd = async () => {
    setBusy(true);
    try {
      const payload: { contactIds?: string[]; target?: Record<string, unknown> } = {};
      if (selectedIds.length > 0) payload.contactIds = selectedIds;
      if (hasTarget) {
        payload.target = {
          cities: targetCity ? [targetCity] : undefined,
          tags: targetTag ? [targetTag] : undefined,
          statuses: targetStatus ? [targetStatus] : undefined,
        };
      }
      const res = await api<{ added: number; skipped: number }>(`/api/events/${eventId}/guests`, { method: "POST", body: payload });
      toast.success(`${compte(res.added, "invité ajouté", "invités ajoutés")}, ${compte(res.skipped, "déjà présent", "déjà présents")}`);
      invalidate();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={DIALOG_FORM}>
      <DialogHeader>
        <DialogTitle>Ajouter des invités</DialogTitle>
        <DialogDescription>Choisissez des prospects un par un, ou ciblez-les automatiquement par ville, étiquette ou statut.</DialogDescription>
      </DialogHeader>

      <div className={DIALOG_BODY}>
        <div className="space-y-3">
          <h3 className="type-card-title">Ciblage par critères</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Ville" htmlFor="add-city">
              <Input id="add-city" placeholder="Abidjan" value={targetCity} onChange={criteria(setTargetCity)} />
            </Field>
            <Field label="Étiquette" htmlFor="add-tag">
              <Input id="add-tag" placeholder="#vip" value={targetTag} onChange={criteria(setTargetTag)} />
            </Field>
            <Field label="Statut du prospect" htmlFor="add-status">
              <NativeSelect id="add-status" value={targetStatus} onChange={criteria(setTargetStatus)}>
                <option value="">Tous statuts</option>
                {CONTACT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_LABEL[st]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" loading={testing} onClick={() => void handlePreviewTarget()}>
              Tester le ciblage
            </Button>
            <p className="type-caption text-muted-foreground" role="status">
              {preview && (
                <>
                  <strong className="text-foreground">{preview.matching}</strong> {accord(preview.matching, "prospect correspond", "prospects correspondent")} ({preview.withEmail} avec e-mail, {compte(preview.alreadyGuests, "déjà invité", "déjà invités")}).
                </>
              )}
            </p>
          </div>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <h3 className="type-card-title">Ou choisir parmi vos prospects</h3>
          {allContacts.isPending ? (
            <Skeleton className="h-32 w-full rounded-lg" />
          ) : allContacts.isError && !allContacts.data ? (
            <ErrorState title="Impossible de charger les prospects" onRetry={() => void allContacts.refetch()} retrying={allContacts.isFetching} className="py-4" />
          ) : contacts.length === 0 ? (
            <p className="type-body text-muted-foreground">
              Aucun prospect pour l&apos;instant : <Link href="/crm/contacts" className="underline">ajoutez-en dans le CRM</Link>.
            </p>
          ) : (
            <>
              <Input type="search" aria-label="Chercher un prospect" placeholder="Chercher un prospect…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <ul className="max-h-56 overflow-y-auto rounded-lg border border-border p-1">
                {shown.map((c) => {
                  const checked = selectedIds.includes(c.id);
                  return (
                    <li key={c.id}>
                      <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted pointer-coarse:min-h-11">
                        <Checkbox checked={checked} onCheckedChange={() => setSelectedIds((prev) => (checked ? prev.filter((id) => id !== c.id) : [...prev, c.id]))} />
                        <span className="min-w-0 break-words">
                          <span className="font-medium">
                            {c.firstName} {c.lastName ?? ""}
                          </span>
                          {c.company && <span className="text-muted-foreground"> ({c.company})</span>}
                        </span>
                      </label>
                    </li>
                  );
                })}
                {shown.length === 0 && <li className="type-caption p-2 text-muted-foreground">Aucun prospect ne correspond.</li>}
              </ul>
              <p className="type-caption text-muted-foreground" role="status">
                {compte(selectedIds.length, "prospect coché", "prospects cochés")}
              </p>
            </>
          )}
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button onClick={() => void handleAdd()} loading={busy} disabled={selectedIds.length === 0 && !hasTarget}>
          Ajouter à l&apos;événement
        </Button>
      </DialogFooter>
    </div>
  );
}
