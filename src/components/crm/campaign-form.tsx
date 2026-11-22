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
import { CAMPAIGN_STATUS_LABEL, CAMPAIGN_STATUSES, type CampaignStatusKey } from "@/lib/crm/core";
import type { CampaignDto } from "@/lib/crm/dto";
import { useInvalidateCrm, useProducts } from "@/lib/crm-hooks";

interface FormState {
  name: string;
  objective: string;
  productId: string;
  status: CampaignStatusKey;
  startsAt: string;
  endsAt: string;
}

const fromCampaign = (c: CampaignDto): FormState => ({
  name: c.name,
  objective: c.objective ?? "",
  productId: c.productId ?? "",
  status: c.status,
  startsAt: toLocalInput(c.startsAt).slice(0, 10),
  endsAt: toLocalInput(c.endsAt).slice(0, 10),
});

export function CampaignFormDialog({
  open,
  onOpenChange,
  campaign,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaign?: CampaignDto;
  onSaved?: (c: CampaignDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        {open && <CampaignForm key={campaign?.id ?? "new"} campaign={campaign} onClose={() => onOpenChange(false)} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function CampaignForm({ campaign, onClose, onSaved }: { campaign?: CampaignDto; onClose: () => void; onSaved?: (c: CampaignDto) => void }) {
  const products = useProducts();
  const invalidate = useInvalidateCrm();
  const [busy, setBusy] = useState(false);
  const activeProducts = (products.data?.products ?? []).filter((p) => !p.archived || p.id === campaign?.productId);
  const [f, setF] = useState<FormState>(() =>
    campaign ? fromCampaign(campaign) : { name: "", objective: "", productId: "", status: "DRAFT", startsAt: "", endsAt: "" },
  );
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const text = (k: keyof FormState) => ({ id: `cp-${k}`, value: f[k], onChange: (e: { target: { value: string } }) => set(k, e.target.value as never) });

  const [errors, setErrors] = useState<{ name?: string; endsAt?: string }>({});
  const validate = () => {
    const next: { name?: string; endsAt?: string } = {};
    if (!f.name.trim()) next.name = "Le nom de la campagne est obligatoire.";
    if (f.startsAt && f.endsAt && f.endsAt < f.startsAt) next.endsAt = "La date de fin doit être postérieure à la date de début.";
    return next;
  };
  const aria = (k: "name" | "endsAt") => (errors[k] ? { "aria-invalid": true as const, "aria-describedby": `cp-${k}-error` } : {});
  const fieldError = (k: "name" | "endsAt") => (errors[k] ? <p id={`cp-${k}-error`} role="alert" className="text-xs text-destructive">{errors[k]}</p> : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      document.getElementById(found.name ? "cp-name" : "cp-endsAt")?.focus();
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: f.name,
        objective: f.objective || null,
        productId: f.productId || null,
        status: f.status,
        startsAt: f.startsAt ? fromLocalInput(`${f.startsAt}T00:00`) : null,
        endsAt: f.endsAt ? fromLocalInput(`${f.endsAt}T23:59`) : null,
      };
      const saved = campaign ? await api<CampaignDto>(`/api/campaigns/${campaign.id}`, { method: "PATCH", body }) : await api<CampaignDto>("/api/campaigns", { method: "POST", body });
      toast.success(campaign ? "Campagne mise à jour" : "Campagne créée");
      invalidate();
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast.error((err as Error).message || "Enregistrement impossible. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <DialogHeader>
        <DialogTitle>{campaign ? "Modifier la campagne" : "Nouvelle campagne"}</DialogTitle>
        <DialogDescription>Une campagne regroupe plusieurs événements ou étapes pour promouvoir un produit ou service.</DialogDescription>
      </DialogHeader>

      <Field label="Nom de la campagne *" htmlFor="cp-name">
        <Input {...text("name")} {...aria("name")} required aria-required="true" autoFocus maxLength={120} placeholder="Tournée de présentation Abidjan 2026" />
        {fieldError("name")}
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Produit ou service associé" htmlFor="cp-productId">
          <NativeSelect id="cp-productId" value={f.productId} onChange={(e) => set("productId", e.target.value)}>
            <option value="">Aucun (ou multi-produits)</option>
            {activeProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Statut" htmlFor="cp-status">
          <NativeSelect id="cp-status" value={f.status} onChange={(e) => set("status", e.target.value as CampaignStatusKey)}>
            {CAMPAIGN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {CAMPAIGN_STATUS_LABEL[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Date de début" htmlFor="cp-startsAt">
          <Input {...text("startsAt")} type="date" />
        </Field>
        <Field label="Date de fin" htmlFor="cp-endsAt">
          <Input {...text("endsAt")} {...aria("endsAt")} type="date" />
          {fieldError("endsAt")}
        </Field>
      </div>

      <Field label="Objectif" htmlFor="cp-objective" hint="Ex. « 50 prospects qualifiés, 10 démos signées »">
        <Textarea {...text("objective")} rows={3} maxLength={500} />
      </Field>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {campaign ? "Enregistrer" : "Créer la campagne"}
        </Button>
      </DialogFooter>
    </form>
  );
}
