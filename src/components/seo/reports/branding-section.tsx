"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { DEFAULT_BRANDING } from "@/lib/seo/reports/types";
import type { BrandingApi, BrandingState } from "./api-types";
import { createBrandingApi } from "./api-source";
import {
  buildUpdate,
  colorError,
  fileMime,
  formFromState,
  hasChanged,
  LOGO_ACCEPT,
  logoFromDataUrl,
  NAME_MAX_LENGTH,
  normalizeColorInput,
  previewColor,
  shownLogoSrc,
  validateForm,
  validateLogoFile,
  type BrandingFormValue,
} from "./branding-logic";

/** Lit un fichier en data URL (le contrôle de taille et de type a déjà eu lieu). */
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Le fichier n'a pas pu être lu."));
    reader.readAsDataURL(file);
  });
}

/** Section « Structure » des paramètres : charge le réglage puis affiche le formulaire. */
export function BrandingSection({ api }: { api?: BrandingApi }) {
  const access = useMemo(() => api ?? createBrandingApi(), [api]);
  const [state, setState] = useState<BrandingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    access
      .getBranding()
      .then((s) => {
        if (active) {
          setState(s);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (active && !isAbortError(e)) setError(messageEchec(e, "Le réglage n'a pas pu être chargé."));
      });
    return () => {
      active = false;
    };
  }, [access, attempt]);

  if (error)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
        <p className="min-w-0 break-words text-destructive">{error}</p>
        <Button
          variant="outline"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Réessayer
        </Button>
      </div>
    );
  if (!state)
    return (
      <div role="status" aria-busy="true" aria-label="Chargement du réglage de la structure" className="space-y-4">
        <Skeleton className="h-9 w-full sm:w-64" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-9 w-full sm:w-64" />
      </div>
    );
  return (
    <div className="space-y-4">
      {access.demo && <DemoBanner what="Le logo et les couleurs ne sont pas enregistrés : ils disparaissent au rechargement de la page." />}
      <BrandingForm api={access} initial={state} />
    </div>
  );
}

/** Pastille de couleur (la couleur n'est jamais seule : la valeur est écrite dans le champ voisin). */
function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="size-8 shrink-0 rounded-md border border-border pointer-coarse:size-11" style={{ backgroundColor: color }} />;
}

function ColorField({ label, value, onChange, fallback }: { label: string; value: string; onChange: (v: string) => void; fallback: string }) {
  const id = useId();
  const error = colorError(value);
  const shown = previewColor(value, fallback);
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Swatch color={shown} />
        <Input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => onChange(normalizeColorInput(value))}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          className="min-w-0 flex-1 font-mono sm:max-w-40"
        />
        <input
          type="color"
          aria-label={`${label} : sélecteur de couleur`}
          value={shown}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-border bg-transparent p-0.5 pointer-coarse:h-11 pointer-coarse:w-11"
        />
      </div>
      {error && (
        <p id={`${id}-err`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Formulaire du réglage : nom, logo (aperçu immédiat), couleurs, aperçu composé et enregistrement. */
export function BrandingForm({ api, initial }: { api: BrandingApi; initial: BrandingState }) {
  const nameId = useId();
  const logoId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const lock = useActionLock();
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState<BrandingFormValue>(() => formFromState(initial));
  const [logoError, setLogoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const patch = useCallback((p: Partial<BrandingFormValue>) => {
    setForm((f) => ({ ...f, ...p }));
    setNotice(null);
  }, []);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setLogoError(null);
    // Taille et type sont contrôlés avant toute lecture du fichier.
    const refusal = validateLogoFile(file);
    if (refusal) return setLogoError(refusal);
    try {
      const { change, error } = logoFromDataUrl(await readAsDataUrl(file), fileMime(file));
      if (error) return setLogoError(error);
      patch({ logo: change });
    } catch (e) {
      setLogoError(messageEchec(e, "Le fichier n'a pas pu être lu."));
    }
  }

  const logoSrc = shownLogoSrc(form, saved);
  const invalid = validateForm(form) !== null;
  const changed = hasChanged(form, saved);
  const primary = previewColor(form.primaryColor, DEFAULT_BRANDING.primaryColor);
  const accent = previewColor(form.accentColor, DEFAULT_BRANDING.accentColor);

  async function save() {
    if (!lock.acquire()) return;
    setSaving(true);
    setNotice(null);
    try {
      const next = await api.saveBranding(buildUpdate(form));
      setSaved(next);
      setForm(formFromState(next));
      setNotice({ kind: "ok", text: "Réglages enregistrés." });
    } catch (e) {
      if (!isAbortError(e)) setNotice({ kind: "error", text: messageEchec(e, "Le réglage n'a pas pu être enregistré.") });
    } finally {
      lock.release();
      setSaving(false);
    }
  }

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid && changed && !saving) void save();
      }}
    >
      <div className="max-w-md space-y-1.5">
        <Label htmlFor={nameId}>Nom de la structure (facultatif)</Label>
        <Input id={nameId} value={form.name} onChange={(e) => patch({ name: e.target.value })} maxLength={NAME_MAX_LENGTH} autoComplete="organization" />
      </div>

      <div className="space-y-2">
        <Label htmlFor={logoId}>Logo</Label>
        <div className="flex flex-wrap items-center gap-3">
          {/* Fond blanc volontaire : un logo sombre ou transparent reste lisible dans le thème sombre. */}
          <div className="flex h-24 w-40 max-w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-white p-2">
            {logoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- data URL ou route d'image ; un SVG n'est jamais inséré dans le DOM
              <img src={logoSrc} alt="Aperçu du logo" className="max-h-20 max-w-full object-contain" />
            ) : (
              <span className="px-1 text-center text-xs text-neutral-500">Aucun logo</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileRef}
              id={logoId}
              type="file"
              accept={LOGO_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
              <ImagePlus aria-hidden /> Téléverser un logo
            </Button>
            {logoSrc && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setLogoError(null);
                  patch({ logo: { kind: "remove" } });
                }}
              >
                <Trash2 aria-hidden /> Retirer le logo
              </Button>
            )}
          </div>
        </div>
        <p className="text-sm text-muted-foreground">PNG, JPEG ou SVG, 300 Ko au plus</p>
        {logoError && (
          <p role="alert" className="text-sm text-destructive">
            {logoError}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <ColorField label="Couleur principale" value={form.primaryColor} onChange={(v) => patch({ primaryColor: v })} fallback={DEFAULT_BRANDING.primaryColor} />
        <ColorField label="Couleur d'accent" value={form.accentColor} onChange={(v) => patch({ accentColor: v })} fallback={DEFAULT_BRANDING.accentColor} />
      </div>

      <div className="max-w-md space-y-1.5">
        <p className="text-sm font-medium">Aperçu</p>
        <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-4">
          <div className="flex items-center gap-3">
            {logoSrc && (
              // eslint-disable-next-line @next/next/no-img-element -- même raison que ci-dessus
              <img src={logoSrc} alt="" className="max-h-10 max-w-24 rounded-sm bg-white object-contain p-0.5" />
            )}
            <p className="min-w-0 break-words text-sm text-muted-foreground">{form.name.trim() || "Votre structure"}</p>
          </div>
          <p className="break-words text-lg font-semibold" style={{ color: primary }}>
            Rapport mensuel
          </p>
          <div className="h-1 w-full rounded-full" style={{ backgroundColor: accent }} aria-hidden />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!changed || invalid || saving}>
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        {notice?.kind === "ok" && (
          <p role="status" className="text-sm text-success">
            {notice.text}
          </p>
        )}
        {notice?.kind === "error" && (
          <p role="alert" className="min-w-0 break-words text-sm text-destructive">
            {notice.text}
          </p>
        )}
      </div>
    </form>
  );
}
