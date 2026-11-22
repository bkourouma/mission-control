"use client";

import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Field, fromLocalInput, toLocalInput } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { CONTACT_SOURCES, CONTACT_STATUSES, SOURCE_LABEL, STATUS_LABEL, type ContactSourceKey, type ContactStatusKey } from "@/lib/crm/core";
import type { ContactDto } from "@/lib/crm/dto";
import { useInvalidateCrm, useProducts } from "@/lib/crm-hooks";

interface FormState {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  jobTitle: string;
  city: string;
  country: string;
  status: ContactStatusKey;
  source: ContactSourceKey;
  sourceDetail: string;
  tags: string;
  notes: string;
  nextAction: string;
  nextActionAt: string;
  lostReason: string;
  productIds: string[];
  consent: boolean;
}

const blank: FormState = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  company: "",
  jobTitle: "",
  city: "",
  country: "",
  status: "NEW",
  source: "EVENT",
  sourceDetail: "",
  tags: "",
  notes: "",
  nextAction: "",
  nextActionAt: "",
  lostReason: "",
  productIds: [],
  consent: false,
};

const fromContact = (c: ContactDto): FormState => ({
  firstName: c.firstName,
  lastName: c.lastName ?? "",
  email: c.email ?? "",
  phone: c.phone ?? "",
  company: c.company ?? "",
  jobTitle: c.jobTitle ?? "",
  city: c.city ?? "",
  country: c.country ?? "",
  status: c.status,
  source: c.source,
  sourceDetail: c.sourceDetail ?? "",
  tags: c.tags.join(", "),
  notes: c.notes ?? "",
  nextAction: c.nextAction ?? "",
  nextActionAt: toLocalInput(c.nextActionAt).slice(0, 10),
  lostReason: c.lostReason ?? "",
  productIds: c.productIds,
  consent: c.consentAt !== null,
});

/**
 * Formulaire de prospect (création et modification). « Où l'avez-vous vu ? » est mis en avant : c'est la source du prospect,
 * et la première question qu'on se pose quand on prépare une invitation.
 * Le formulaire est rendu dans une boîte de dialogue ; il se réinitialise à chaque ouverture (clé = prospect + ouverture).
 */
export function ContactFormDialog({
  open,
  onOpenChange,
  contact,
  defaults,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact?: ContactDto;
  /** Valeurs de départ pour une création (ex. source « Événement » et lieu pré-remplis). */
  defaults?: Partial<FormState>;
  onSaved?: (c: ContactDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {open && <ContactForm key={contact?.id ?? "new"} contact={contact} defaults={defaults} onClose={() => onOpenChange(false)} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function ContactForm({ contact, defaults, onClose, onSaved }: { contact?: ContactDto; defaults?: Partial<FormState>; onClose: () => void; onSaved?: (c: ContactDto) => void }) {
  const [f, setF] = useState<FormState>(() => (contact ? fromContact(contact) : { ...blank, ...defaults }));
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const products = useProducts();
  const invalidate = useInvalidateCrm();
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const text = (k: keyof FormState) => ({ id: `ct-${k}`, value: f[k] as string, onChange: (e: { target: { value: string } }) => set(k, e.target.value as never) });

  const errors: Partial<Record<"firstName" | "email", string>> = {};
  if (!f.firstName.trim()) errors.firstName = "Le prénom est obligatoire.";
  if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) errors.email = "Adresse e-mail invalide (ex. nom@exemple.com).";
  const showErr = (k: "firstName" | "email") => (touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((t) => ({ ...t, [k]: true }));
  const invalidProps = (k: "firstName" | "email") => (showErr(k) ? { "aria-invalid": true as const, "aria-describedby": `ct-${k}-error` } : {});
  const errorMsg = (k: "firstName" | "email") =>
    showErr(k) ? (
      <p id={`ct-${k}-error`} role="alert" className="text-xs text-destructive">
        {errors[k]}
      </p>
    ) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (errors.firstName || errors.email) {
      setTouched({ firstName: true, email: true });
      document.getElementById(errors.firstName ? "ct-firstName" : "ct-email")?.focus();
      return;
    }
    setBusy(true);
    try {
      const body = {
        firstName: f.firstName,
        lastName: f.lastName,
        email: f.email,
        phone: f.phone,
        company: f.company,
        jobTitle: f.jobTitle,
        city: f.city,
        country: f.country,
        status: f.status,
        source: f.source,
        sourceDetail: f.sourceDetail,
        tags: f.tags,
        notes: f.notes,
        nextAction: f.nextAction,
        nextActionAt: f.nextActionAt ? fromLocalInput(`${f.nextActionAt}T09:00`) : null,
        lostReason: f.status === "LOST" ? f.lostReason : "",
        productIds: f.productIds,
        consent: f.consent,
      };
      const saved = contact ? await api<ContactDto>(`/api/crm/contacts/${contact.id}`, { method: "PATCH", body }) : await api<ContactDto>("/api/crm/contacts", { method: "POST", body });
      toast.success(contact ? "Prospect mis à jour" : "Prospect ajouté");
      invalidate();
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const activeProducts = (products.data?.products ?? []).filter((p) => !p.archived);

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <DialogHeader>
        <DialogTitle>{contact ? "Modifier le prospect" : "Nouveau prospect"}</DialogTitle>
        <DialogDescription>Seul le prénom est obligatoire. Une adresse e-mail est nécessaire pour recevoir des invitations.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Prénom *" htmlFor="ct-firstName">
          <Input {...text("firstName")} required autoFocus maxLength={80} autoComplete="given-name" onBlur={() => touch("firstName")} {...invalidProps("firstName")} />
          {errorMsg("firstName")}
        </Field>
        <Field label="Nom" htmlFor="ct-lastName">
          <Input {...text("lastName")} maxLength={80} />
        </Field>
        <Field label="E-mail" htmlFor="ct-email">
          <Input {...text("email")} type="email" inputMode="email" maxLength={200} autoComplete="email" onBlur={() => touch("email")} {...invalidProps("email")} />
          {errorMsg("email")}
        </Field>
        <Field label="Téléphone / WhatsApp" htmlFor="ct-phone">
          <Input {...text("phone")} type="tel" maxLength={40} />
        </Field>
        <Field label="Entreprise" htmlFor="ct-company">
          <Input {...text("company")} maxLength={120} />
        </Field>
        <Field label="Fonction" htmlFor="ct-jobTitle">
          <Input {...text("jobTitle")} maxLength={120} />
        </Field>
        <Field label="Ville" htmlFor="ct-city">
          <Input {...text("city")} maxLength={80} />
        </Field>
        <Field label="Pays" htmlFor="ct-country">
          <Input {...text("country")} maxLength={80} />
        </Field>
      </div>

      <fieldset className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
        <legend className="px-1 text-xs font-medium text-muted-foreground">Origine et suivi</legend>
        <Field label="Source" htmlFor="ct-source">
          <NativeSelect id="ct-source" value={f.source} onChange={(e) => set("source", e.target.value as ContactSourceKey)}>
            {CONTACT_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Où l'avez-vous vu ?" htmlFor="ct-sourceDetail" hint="Ex. « Salon de l'immobilier, hôtel Ivoire, 12 octobre »">
          <Input {...text("sourceDetail")} maxLength={300} />
        </Field>
        <Field label="Étape" htmlFor="ct-status">
          <NativeSelect id="ct-status" value={f.status} onChange={(e) => set("status", e.target.value as ContactStatusKey)}>
            {CONTACT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {f.status === "LOST" ? (
          <Field label="Motif de perte" htmlFor="ct-lostReason">
            <Input {...text("lostReason")} maxLength={300} />
          </Field>
        ) : (
          <Field label="Étiquettes" htmlFor="ct-tags" hint="Séparées par des virgules : vip, promoteur…">
            <Input {...text("tags")} />
          </Field>
        )}
        {f.status !== "WON" && f.status !== "LOST" && (
          <>
            <Field label="Prochaine relance" htmlFor="ct-nextAction">
              <Input {...text("nextAction")} placeholder="Rappeler pour la démo" maxLength={200} />
            </Field>
            <Field label="Le" htmlFor="ct-nextActionAt">
              <Input {...text("nextActionAt")} type="date" />
            </Field>
          </>
        )}
      </fieldset>

      {activeProducts.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Produits et services qui l&apos;intéressent</legend>
          <div className="flex flex-wrap gap-2">
            {activeProducts.map((p) => {
              const on = f.productIds.includes(p.id);
              return (
                <label key={p.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm pointer-coarse:min-h-10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${on ? "border-primary/50 bg-primary/10" : "border-border"}`}>
                  <input type="checkbox" className="accent-primary" checked={on} onChange={() => set("productIds", on ? f.productIds.filter((id) => id !== p.id) : [...f.productIds, p.id])} />
                  {p.name}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      <Field label="Notes" htmlFor="ct-notes">
        <Textarea {...text("notes")} rows={3} maxLength={5000} />
      </Field>

      <label className="flex items-start gap-2 text-sm pointer-coarse:min-h-10">
        <input type="checkbox" className="mt-0.5 accent-primary" checked={f.consent} onChange={(e) => set("consent", e.target.checked)} />
        <span>
          Cette personne a accepté de recevoir nos invitations
          <span className="block text-xs text-muted-foreground">À cocher si elle vous a donné son accord (carte échangée, formulaire, conversation). Chaque invitation contient de toute façon un lien de désinscription.</span>
        </span>
      </label>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="pointer-coarse:h-10">
          Annuler
        </Button>
        <Button type="submit" disabled={busy} className="pointer-coarse:h-10">
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {contact ? "Enregistrer" : "Ajouter"}
        </Button>
      </DialogFooter>
    </form>
  );
}
