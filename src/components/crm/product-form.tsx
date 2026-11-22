"use client";

import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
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
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const text = (k: keyof FormState) => ({ id: `prd-${k}`, value: f[k], onChange: (e: { target: { value: string } }) => set(k, e.target.value as never) });

  const [errors, setErrors] = useState<{ name?: string; url?: string }>({});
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
  const aria = (k: "name" | "url") => (errors[k] ? { "aria-invalid": true as const, "aria-describedby": `prd-${k}-error` } : {});
  const fieldError = (k: "name" | "url") => (errors[k] ? <p id={`prd-${k}-error`} role="alert" className="text-xs text-destructive">{errors[k]}</p> : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) {
      document.getElementById(found.name ? "prd-name" : "prd-url")?.focus();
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
        <DialogDescription>Définit l&apos;offre liée aux événements et aux intérêts de tes prospects (avec rattachement possible à un site SEO).</DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nom *" htmlFor="prd-name">
          <Input {...text("name")} {...aria("name")} required aria-required="true" autoFocus maxLength={120} placeholder="ImmoTopia SaaS" />
          {fieldError("name")}
        </Field>
        <Field label="Type" htmlFor="prd-kind">
          <NativeSelect id="prd-kind" value={f.kind} onChange={(e) => set("kind", e.target.value as "PRODUCT" | "SERVICE")}>
            <option value="SERVICE">Service</option>
            <option value="PRODUCT">Produit</option>
          </NativeSelect>
        </Field>
      </div>

      <Field label="Accroche" htmlFor="prd-tagline" hint="Courte phrase reprise dans les modèles d'invitation">
        <Input {...text("tagline")} maxLength={200} placeholder="Solution de gestion immobilière moderne pour l'Afrique de l'Ouest" />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Site internet SEO lié" htmlFor="prd-siteId" hint="Relie ce produit à l'un de tes sites suivis">
          <NativeSelect id="prd-siteId" value={f.siteId} onChange={(e) => set("siteId", e.target.value)}>
            <option value="">Aucun site lié</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.domain})
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Page de présentation / Lien" htmlFor="prd-url">
          <Input {...text("url")} {...aria("url")} type="url" inputMode="url" placeholder="https://..." maxLength={300} />
          {fieldError("url")}
        </Field>
      </div>

      <Field label="Tarification indicative" htmlFor="prd-priceNote" hint="Ex. « À partir de 50 000 FCFA / mois »">
        <Input {...text("priceNote")} maxLength={200} />
      </Field>

      <Field label="Description détaillée" htmlFor="prd-description">
        <Textarea {...text("description")} rows={3} maxLength={5000} />
      </Field>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Annuler
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" data-icon="inline-start" />} {product ? "Enregistrer" : "Créer le produit"}
        </Button>
      </DialogFooter>
    </form>
  );
}
