"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { validateControls } from "@/components/crm/form-validity";
import { Field } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import type { ProductDto, SiteOptionDto } from "@/lib/crm/dto";
import { useInvalidateCrm } from "@/lib/crm-hooks";

interface FormState {
  name: string;
  kind: "PRODUCT" | "SERVICE";
  tagline: string;
  description: string;
  url: string;
  priceNote: string;
  siteId: string;
}

const fromProduct = (p: ProductDto): FormState => ({
  name: p.name,
  kind: p.kind,
  tagline: p.tagline ?? "",
  description: p.description ?? "",
  url: p.url ?? "",
  priceNote: p.priceNote ?? "",
  siteId: p.siteId ?? "",
});

export function ProductFormDialog({
  open,
  onOpenChange,
  product,
  sites = [],
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product?: ProductDto;
  sites?: SiteOptionDto[];
  onSaved?: (p: ProductDto) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        {open && <ProductForm key={product?.id ?? "new"} product={product} sites={sites} onClose={() => onOpenChange(false)} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function ProductForm({ product, sites, onClose, onSaved }: { product?: ProductDto; sites: SiteOptionDto[]; onClose: () => void; onSaved?: (p: ProductDto) => void }) {
  const invalidate = useInvalidateCrm();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<FormState>(() =>
    product ? fromProduct(product) : { name: "", kind: "SERVICE", tagline: "", description: "", url: "", priceNote: "", siteId: "" },
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    setErrors((er) => (er[k] ? { ...er, [k]: undefined } : er));
  };
  const aria = (k: keyof FormState) => (errors[k] ? { "aria-invalid": true as const, "aria-describedby": `prd-${k}-error` } : {});
  const text = (k: keyof FormState) => ({ id: `prd-${k}`, value: f[k], onChange: (e: { target: { value: string } }) => set(k, e.target.value as never), ...aria(k) });

  const validate = () => {
    const next: { name?: string; url?: string } = {};
    if (!f.name.trim()) next.name = "Le nom est obligatoire.";
    const url = f.url.trim();
    if (url) {
      // Bloque uniquement un schéma explicite autre que http(s) (javascript:, ftp:…).
      // « monsite.com » reste accepté (le serveur accepte tout texte).
      const scheme = /^([a-z][a-z0-9+.-]*):(?!\d+(?:[/?#]|$))/i.exec(url);
      if (scheme && scheme[1].toLowerCase() !== "http" && scheme[1].toLowerCase() !== "https") {
        next.url = "Le lien doit commencer par http:// ou https://, ou être une adresse simple comme monsite.com.";
      }
    }
    return next;
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // « monsite.com » est accepté (voir validate) : le contrôle natif d'adresse du champ lien est donc écarté.
    const found = validateControls(Array.from(e.currentTarget.elements) as HTMLInputElement[], "prd-", validate(), { url: ["typeMismatch"] });
    setErrors(found.errors);
    if (found.firstId) {
      document.getElementById(found.firstId)?.focus();
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: f.name,
        kind: f.kind,
        tagline: f.tagline || null,
        description: f.description || null,
        url: f.url || null,
        priceNote: f.priceNote || null,
        siteId: f.siteId || null,
      };
      const saved = product ? await api<ProductDto>(`/api/products/${product.id}`, { method: "PATCH", body }) : await api<ProductDto>("/api/products", { method: "POST", body });
      toast.success(product ? "Produit mis à jour" : "Produit ajouté");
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
        <DialogTitle>{product ? "Modifier le produit ou service" : "Nouveau produit ou service"}</DialogTitle>
        <DialogDescription>L&apos;offre que vous présentez lors des événements. Seul le nom est obligatoire.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nom *" htmlFor="prd-name" error={errors.name}>
          <Input {...text("name")} required aria-required="true" autoFocus maxLength={120} placeholder="ImmoTopia SaaS" />
        </Field>
        <Field label="Type" htmlFor="prd-kind">
          <NativeSelect id="prd-kind" value={f.kind} onChange={(e) => set("kind", e.target.value as "PRODUCT" | "SERVICE")}>
            <option value="SERVICE">Service</option>
            <option value="PRODUCT">Produit</option>
          </NativeSelect>
        </Field>
      </div>

      <Field label="Accroche" htmlFor="prd-tagline" error={errors.tagline} hint="Courte phrase reprise dans les modèles d'invitation">
        <Input {...text("tagline")} maxLength={200} placeholder="Solution de gestion immobilière moderne pour l'Afrique de l'Ouest" />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site internet SEO lié" htmlFor="prd-siteId" hint="Reliez ce produit à l'un de vos sites suivis">
          <NativeSelect id="prd-siteId" value={f.siteId} onChange={(e) => set("siteId", e.target.value)}>
            <option value="">Aucun site lié</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.domain})
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Page de présentation / Lien" htmlFor="prd-url" error={errors.url} hint="Adresse de la page qui présente l'offre">
          <Input {...text("url")} type="url" inputMode="url" placeholder="https://..." maxLength={300} />
        </Field>
      </div>

      <Field label="Tarification indicative" htmlFor="prd-priceNote" error={errors.priceNote} hint="Ex. « À partir de 50 000 FCFA / mois »">
        <Input {...text("priceNote")} maxLength={200} />
      </Field>

      <Field label="Description détaillée" htmlFor="prd-description" error={errors.description}>
        <Textarea {...text("description")} rows={3} maxLength={5000} />
      </Field>

      <DialogFooter className="sticky -bottom-4 z-10 flex-row justify-end bg-popover max-sm:*:flex-1">
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" loading={busy}>
          {product ? "Enregistrer" : "Créer le produit"}
        </Button>
      </DialogFooter>
    </form>
  );
}
