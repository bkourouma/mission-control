"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Field, fromLocalInput, toLocalInput } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { EVENT_STATUS_LABEL, EVENT_STATUSES, type EventStatusKey } from "@/lib/crm/core";
import type { EventDto } from "@/lib/crm/dto";
import { useCampaigns, useInvalidateCrm, useProducts } from "@/lib/crm-hooks";

interface FormState {
  title: string;
  productId: string;
  campaignId: string;
  status: EventStatusKey;
  venueName: string;
  venueAddress: string;
  city: string;
  startsAt: string;
  endsAt: string;
  capacity: string;
  description: string;
  targetNote: string;
}

const fromEvent = (e: EventDto): FormState => ({
  title: e.title,
  productId: e.productId,
  campaignId: e.campaignId ?? "",
  status: e.status,
  venueName: e.venueName,
  venueAddress: e.venueAddress ?? "",
  city: e.city ?? "",
  startsAt: toLocalInput(e.startsAt),
  endsAt: toLocalInput(e.endsAt),
  capacity: e.capacity ? String(e.capacity) : "",
  description: e.description ?? "",
  targetNote: e.targetNote ?? "",
});

/** Création et modification d'un événement (présentation dans un hôtel, petit-déjeuner d'affaires, webinaire…). */
export function EventFormDialog({
  open,
  onOpenChange,
  event,
  campaignId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event?: EventDto;
  /** Campagne choisie d'avance (création depuis la page d'une campagne). */
  campaignId?: string;
  onSaved?: (e: EventDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {open && <EventForm key={event?.id ?? "new"} event={event} campaignId={campaignId} onClose={() => onOpenChange(false)} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function EventForm({ event, campaignId, onClose, onSaved }: { event?: EventDto; campaignId?: string; onClose: () => void; onSaved?: (e: EventDto) => void }) {
  const products = useProducts();
  const campaigns = useCampaigns();
  const invalidate = useInvalidateCrm();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const activeProducts = (products.data?.products ?? []).filter((p) => !p.archived || p.id === event?.productId);
  const [f, setF] = useState<FormState>(() =>
    event
      ? fromEvent(event)
      : { title: "", productId: "", campaignId: campaignId ?? "", status: "DRAFT", venueName: "", venueAddress: "", city: "", startsAt: "", endsAt: "", capacity: "", description: "", targetNote: "" },
  );
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((er) => (er[k] ? { ...er, [k]: undefined } : er));
  };
  const text = (k: keyof FormState) => ({
    id: `ev-${k}`,
    value: f[k],
    onChange: (e: { target: { value: string } }) => set(k, e.target.value as never),
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `ev-${k}-error` : undefined,
  });
  const productId = f.productId || activeProducts[0]?.id || "";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.startsAt) {
      setErrors({ startsAt: "Indiquez la date et l'heure de début." });
      document.getElementById("ev-startsAt")?.focus();
      return toast.error("Indique la date et l'heure de début.");
    }
    setBusy(true);
    try {
      const body = {
        title: f.title,
        productId,
        campaignId: f.campaignId || null,
        status: f.status,
        venueName: f.venueName,
        venueAddress: f.venueAddress,
        city: f.city,
        startsAt: fromLocalInput(f.startsAt),
        endsAt: fromLocalInput(f.endsAt),
        capacity: f.capacity ? Number(f.capacity) : null,
        description: f.description,
        targetNote: f.targetNote,
      };
      const saved = event ? await api<EventDto>(`/api/events/${event.id}`, { method: "PATCH", body }) : await api<EventDto>("/api/events", { method: "POST", body });
      toast.success(event ? "Événement mis à jour" : "Événement créé");
      invalidate();
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle>{event ? "Modifier l'événement" : "Nouvel événement"}</DialogTitle>
        <DialogDescription>Un événement présente un produit ou un service, dans un lieu, à une date. Les invités se choisissent ensuite dans le CRM.</DialogDescription>
      </DialogHeader>

      <Field label="Titre *" htmlFor="ev-title">
        <Input {...text("title")} required autoFocus maxLength={160} placeholder="Présentation ImmoTopia — Abidjan Plateau" />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Produit ou service présenté *"
          htmlFor="ev-productId"
          hint={
            activeProducts.length === 0 && !products.isPending ? (
              <>
                Aucun produit pour l&apos;instant : <Link href="/crm/products" className="underline">crée-en un d&apos;abord</Link>.
              </>
            ) : undefined
          }
        >
          <NativeSelect id="ev-productId" value={productId} onChange={(e) => set("productId", e.target.value)} required>
            {activeProducts.length === 0 && <option value="">—</option>}
            {activeProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Campagne" htmlFor="ev-campaignId">
          <NativeSelect id="ev-campaignId" value={f.campaignId} onChange={(e) => set("campaignId", e.target.value)}>
            <option value="">Aucune</option>
            {(campaigns.data?.campaigns ?? [])
              .filter((c) => c.status !== "ARCHIVED" || c.id === f.campaignId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </NativeSelect>
        </Field>
        <Field label="Lieu *" htmlFor="ev-venueName" hint="Nom de l'hôtel et de la salle">
          <Input {...text("venueName")} required maxLength={160} placeholder="Hôtel Ivoire — salle Akwaba" />
        </Field>
        <Field label="Ville" htmlFor="ev-city">
          <Input {...text("city")} maxLength={80} placeholder="Abidjan" />
        </Field>
        <Field label="Adresse" htmlFor="ev-venueAddress" className="sm:col-span-2">
          <Input {...text("venueAddress")} maxLength={300} />
        </Field>
        <Field label="Début *" htmlFor="ev-startsAt" error={errors.startsAt}>
          <Input {...text("startsAt")} type="datetime-local" required />
        </Field>
        <Field label="Fin" htmlFor="ev-endsAt">
          <Input {...text("endsAt")} type="datetime-local" />
        </Field>
        <Field label="Places" htmlFor="ev-capacity" hint="Accompagnants compris. Vide = illimité.">
          <Input {...text("capacity")} type="number" min={1} inputMode="numeric" />
        </Field>
        <Field label="État" htmlFor="ev-status">
          <NativeSelect id="ev-status" value={f.status} onChange={(e) => set("status", e.target.value as EventStatusKey)}>
            {EVENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {EVENT_STATUS_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      <Field label="À qui s'adresse l'événement ?" htmlFor="ev-targetNote" hint="Une phrase : « Promoteurs et agences immobilières d'Abidjan »">
        <Input {...text("targetNote")} maxLength={500} />
      </Field>
      <Field label="Description" htmlFor="ev-description" hint="Programme, intervenants. Visible par l'invité sur la page de réponse.">
        <Textarea {...text("description")} rows={3} maxLength={5000} />
      </Field>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" disabled={busy || !f.title.trim() || !f.venueName.trim() || !productId}>
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {event ? "Enregistrer" : "Créer l'événement"}
        </Button>
      </DialogFooter>
    </form>
  );
}
