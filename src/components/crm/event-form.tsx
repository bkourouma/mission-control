"use client";

import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { DIALOG_BODY, DIALOG_FORM, DIALOG_SHELL } from "@/components/crm/event-ui";
import { eventFormErrors, validateControls } from "@/components/crm/form-validity";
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

const invalidProps = (k: string, message: string | undefined) => ({
  "aria-invalid": message ? (true as const) : undefined,
  "aria-describedby": message ? `ev-${k}-error` : undefined,
});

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
      <DialogContent className={`${DIALOG_SHELL} sm:max-w-2xl`}>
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
    ...invalidProps(k, errors[k]),
  });
  const productId = f.productId || activeProducts[0]?.id || "";

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // La validité se lit sur les éléments : une saisie à moitié faite a une valeur vide et ne passe pas par onChange.
    const controls = Array.from(e.currentTarget.elements) as HTMLInputElement[];
    const { errors: found, firstId } = validateControls(controls, "ev-", eventFormErrors(f, productId));
    setErrors(found);
    if (firstId) {
      document.getElementById(firstId)?.focus();
      return;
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
    <form onSubmit={submit} noValidate className={DIALOG_FORM}>
      <DialogHeader>
        <DialogTitle>{event ? "Modifier l'événement" : "Nouvel événement"}</DialogTitle>
        <DialogDescription>Un événement présente un produit ou un service, dans un lieu, à une date. Les invités se choisissent ensuite dans le CRM.</DialogDescription>
      </DialogHeader>

      <div className={DIALOG_BODY}>
        <Section title="Quoi">
          <Field label="Titre *" htmlFor="ev-title" error={errors.title} className="sm:col-span-2">
            <Input {...text("title")} required autoFocus maxLength={160} placeholder="Présentation ImmoTopia — Abidjan Plateau" />
          </Field>
          <Field
            label="Produit ou service présenté *"
            htmlFor="ev-productId"
            error={errors.productId}
            hint={
              activeProducts.length === 0 && !products.isPending ? (
                <>
                  Aucun produit pour l&apos;instant : <Link href="/crm/products" className="underline">créez-en un d&apos;abord</Link>.
                </>
              ) : undefined
            }
          >
            <NativeSelect
              id="ev-productId"
              value={productId}
              onChange={(e) => set("productId", e.target.value)}
              required
              {...invalidProps("productId", errors.productId)}
            >
              {activeProducts.length === 0 && <option value="">—</option>}
              {activeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Campagne" htmlFor="ev-campaignId" error={errors.campaignId}>
            <NativeSelect id="ev-campaignId" {...invalidProps("campaignId", errors.campaignId)} value={f.campaignId} onChange={(e) => set("campaignId", e.target.value)}>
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
        </Section>

        <Section title="Quand">
          <Field label="Début *" htmlFor="ev-startsAt" error={errors.startsAt}>
            <Input {...text("startsAt")} type="datetime-local" max="9999-12-31T23:59" required />
          </Field>
          <Field label="Fin" htmlFor="ev-endsAt" error={errors.endsAt}>
            <Input {...text("endsAt")} type="datetime-local" max="9999-12-31T23:59" />
          </Field>
        </Section>

        <Section title="Où">
          <Field label="Lieu *" htmlFor="ev-venueName" error={errors.venueName} hint="Nom de l'hôtel et de la salle">
            <Input {...text("venueName")} required maxLength={160} placeholder="Hôtel Ivoire — salle Akwaba" />
          </Field>
          <Field label="Ville" htmlFor="ev-city" error={errors.city}>
            <Input {...text("city")} maxLength={80} placeholder="Abidjan" />
          </Field>
          <Field label="Adresse" htmlFor="ev-venueAddress" error={errors.venueAddress} className="sm:col-span-2">
            <Input {...text("venueAddress")} maxLength={300} />
          </Field>
        </Section>

        <Section title="Invités et informations">
          <Field label="Places" htmlFor="ev-capacity" error={errors.capacity} hint="Accompagnants compris. Vide = illimité.">
            <Input {...text("capacity")} type="number" min={1} max={100000} inputMode="numeric" />
          </Field>
          <Field label="État" htmlFor="ev-status" error={errors.status}>
            <NativeSelect id="ev-status" {...invalidProps("status", errors.status)} value={f.status} onChange={(e) => set("status", e.target.value as EventStatusKey)}>
              {EVENT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {EVENT_STATUS_LABEL[s]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="À qui s'adresse l'événement ?" htmlFor="ev-targetNote" error={errors.targetNote} hint="Une phrase : « Promoteurs et agences immobilières d'Abidjan »" className="sm:col-span-2">
            <Input {...text("targetNote")} maxLength={500} />
          </Field>
          <Field label="Description" htmlFor="ev-description" error={errors.description} hint="Programme, intervenants. Visible par l'invité sur la page de réponse." className="sm:col-span-2">
            <Textarea {...text("description")} rows={3} maxLength={5000} />
          </Field>
        </Section>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" loading={busy}>
          {event ? "Enregistrer" : "Créer l'événement"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <legend className="type-card-title float-left mb-3 w-full">{title}</legend>
      <div className="clear-both grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}
